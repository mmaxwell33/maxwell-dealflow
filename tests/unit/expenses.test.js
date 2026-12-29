// tests/unit/expenses.test.js
//
// Step 5: the Expenses tab rules (js/expenses.js) and the Gmail receipt
// rules (supabase/functions/scan-receipts/receiptrules.js). Loads the real
// files. Made-up sample data only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as R from '../../supabase/functions/scan-receipts/receiptrules.js';

const ctx = {};
runInNewContext(readFileSync(new URL('../../js/expenses.js', import.meta.url), 'utf8') + '\n;this.E = Expenses;', ctx);
const E = ctx.E;
const plain = v => JSON.parse(JSON.stringify(v));

describe('categories match everywhere', () => {
  test('screen, Gmail reader and migration 141 use the same list', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/141_client_gatherings.sql', import.meta.url), 'utf8');
    const fromSql = [...sql.match(/category IN \(([\s\S]*?)\)\)/)[1].matchAll(/'([a-z_]+)'/g)].map(m => m[1]);
    expect(plain(E.CATEGORIES)).toEqual(R.CATEGORIES);
    expect(fromSql).toEqual(R.CATEGORIES);
    expect(plain(E.READ_SCHEMA.properties.category.enum)).toEqual(R.CATEGORIES);
    expect(R.READ_SCHEMA.properties.category.enum).toEqual(R.CATEGORIES);
  });
  test('every category has a plain label', () => {
    for (const c of R.CATEGORIES) expect(E.label(c)).toMatch(/^[A-Z][a-z ]+$/);
    expect(E.label('nonsense')).toBe('Other');
  });
});

describe('Gmail receipt rules', () => {
  test('the search only reads: receipt words, 60 days, no sent mail or chats', () => {
    const q = R.searchQuery();
    expect(q.startsWith('newer_than:60d -in:sent -in:chats (')).toBe(true);
    expect(q).toContain('receipt');
    expect(q).toContain('invoice');
  });
  test('parseMoney trusts only plain amounts', () => {
    expect(R.parseMoney('$1,234.50')).toBe(1234.5);
    expect(R.parseMoney('112.99')).toBe(112.99);
    expect(R.parseMoney('CAD 45')).toBe(45);
    expect(R.parseMoney('1.234,50')).toBeNull();
    expect(R.parseMoney('about 40')).toBeNull();
    expect(R.parseMoney('')).toBeNull();
    expect(R.parseMoney(19.999)).toBe(20);
  });
  test('normalizeCategory falls back to other', () => {
    expect(R.normalizeCategory('Phone Internet')).toBe('phone_internet');
    expect(R.normalizeCategory('meals')).toBe('meals');
    expect(R.normalizeCategory('travel')).toBe('other');
  });
  test('a receipt becomes a suggested row', () => {
    const { row, isReceipt } = R.toExpenseRow(
      { is_receipt: true, vendor: 'Sample Print Shop', date: '2026-11-20', total: '112.99', hst: '14.74', category: 'marketing', note: 'Open house signs' },
      { messageId: 'm1', emailDate: '2026-11-21', fromName: 'Sample Print Shop' });
    expect(isReceipt).toBe(true);
    expect(row).toEqual({ source: 'gmail', gmail_message_id: 'm1', status: 'suggested', vendor: 'Sample Print Shop',
      expense_date: '2026-11-20', amount: 112.99, hst_paid: 14.74, category: 'marketing', note: 'Open house signs' });
  });
  test('not a receipt, or no total: stored as dismissed so it is never read twice', () => {
    expect(R.toExpenseRow({ is_receipt: false, total: '20' }, { messageId: 'm2' }).row.status).toBe('dismissed');
    const noTotal = R.toExpenseRow({ is_receipt: true, total: '' }, { messageId: 'm3' });
    expect(noTotal.isReceipt).toBe(false);
    expect(noTotal.row).toMatchObject({ status: 'dismissed', amount: null, gmail_message_id: 'm3' });
  });
  test('HST larger than the total is dropped; missing date uses the email date', () => {
    const { row } = R.toExpenseRow({ is_receipt: true, total: '10', hst: '50', date: '' }, { messageId: 'm4', emailDate: '2026-11-02' });
    expect(row.hst_paid).toBe(0);
    expect(row.expense_date).toBe('2026-11-02');
  });
});

describe('year totals', () => {
  const rows = [
    { status: 'logged', expense_date: '2026-03-01', category: 'marketing', amount: 100, hst_paid: 13.04 },
    { status: 'logged', expense_date: '2026-05-10', category: 'marketing', amount: 50.5, hst_paid: 6.59 },
    { status: 'logged', expense_date: '2026-06-01', category: 'meals', amount: 40, hst_paid: 5.22 },
    { status: 'suggested', expense_date: '2026-06-02', category: 'meals', amount: 999, hst_paid: 0 },
    { status: 'logged', expense_date: '2025-12-31', category: 'meals', amount: 77, hst_paid: 0 },
    { status: 'logged', expense_date: '2026-07-01', category: 'weird', amount: 10, hst_paid: 0 },
  ];
  test('only logged expenses in that calendar year, in category order', () => {
    const t = plain(E.yearTotals(rows, 2026));
    expect(t.rows.map(r => [r.category, r.amount])).toEqual([['marketing', 150.5], ['meals', 40], ['other', 10]]);
    expect(t).toMatchObject({ year: '2026', total: 200.5, hst: 24.85, count: 4 });
  });
  test('empty year', () => {
    expect(plain(E.yearTotals(rows, 2024))).toMatchObject({ rows: [], total: 0, count: 0 });
  });
});

describe('export', () => {
  test('CSV quotes commas, quotes and line breaks', () => {
    const csv = E.toCsv([
      { expense_date: '2026-03-01', vendor: 'Smith, Jones & Co "Print"', category: 'marketing', amount: 100, hst_paid: 13.04, source: 'gmail', note: 'Line one\nline two' },
      { expense_date: '2026-04-01', vendor: 'Gas Bar', category: 'vehicle', amount: 60, hst_paid: 7.83, source: 'manual' },
    ], ['2026-03-01_Smith-Jones-Co-Print_100.00.pdf', '']);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('Date,Vendor,Category,Amount,HST paid,Source,Receipt file,Note');
    expect(lines[1]).toBe('2026-03-01,"Smith, Jones & Co ""Print""",Marketing,100.00,13.04,Gmail,2026-03-01_Smith-Jones-Co-Print_100.00.pdf,"Line one\nline two"');
    expect(lines[2]).toBe('2026-04-01,Gas Bar,Vehicle,60.00,7.83,Cash,,');
  });
  test('zip file names are tidy and never collide', () => {
    const used = new Set();
    const x = { expense_date: '2026-03-01', vendor: 'Café & Co!', amount: 12.5, receipt_path: 'a/b/c.JPG' };
    expect(E.zipName(x, used)).toBe('2026-03-01_Caf-Co_12.50.jpg');
    expect(E.zipName(x, used)).toBe('2026-03-01_Caf-Co_12.50_2.jpg');
    expect(E.zipName({ amount: 0 }, used)).toBe('undated_receipt_0.00.pdf');
  });
  test('amount() for typed values', () => {
    expect(E.amount('$24.99')).toBe(24.99);
    expect(E.amount('24,99')).toBeNull();
    expect(E.amount('')).toBeNull();
  });
});
