// tests/unit/taxsetaside.test.js
//
// "Set aside so far this year" on Commissions (js/taxsetaside.js). Loads the
// real file into a sandbox, the same way dealroom.test.js does, and tests the
// pure parts: the rate and the calendar-year totals. Made-up sample data only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SRC = readFileSync(new URL('../../js/taxsetaside.js', import.meta.url), 'utf8') + '\n;this.TaxSetAside = TaxSetAside;';
const ctx = {};
runInNewContext(SRC, ctx);
const T = ctx.TaxSetAside;

// Made-up commissions. Fee = brokerage fee after the cap.
const row = (close_date, gross, hst, fee, status = 'Paid') =>
  ({ close_date, gross_commission: gross, hst_collected: hst, brokerage_fees: fee, status });

const opts = (today, pct = 30) => ({
  today, pct,
  feeOf: c => c.brokerage_fees,
  statusOf: c => c.status,
});

describe('pctFor', () => {
  test('30% when the agent has no rate yet (before migration 131)', () => {
    expect(T.pctFor({})).toBe(30);
    expect(T.pctFor(null)).toBe(30);
  });
  test('uses the saved rate, including 0', () => {
    expect(T.pctFor({ tax_set_aside_pct: 25 })).toBe(25);
    expect(T.pctFor({ tax_set_aside_pct: '27.5' })).toBe(27.5);
    expect(T.pctFor({ tax_set_aside_pct: 0 })).toBe(0);
  });
  test('falls back to 30% on nonsense', () => {
    expect(T.pctFor({ tax_set_aside_pct: 'abc' })).toBe(30);
    expect(T.pctFor({ tax_set_aside_pct: 95 })).toBe(30);
    expect(T.pctFor({ tax_set_aside_pct: -5 })).toBe(30);
  });
});

describe('yearTotals', () => {
  test('tax = rate x (commission minus fee); HST as collected', () => {
    const t = T.yearTotals([row('2026-03-10', 10000, 1500, 2000)], opts('2026-11-30'));
    expect(t).toMatchObject({ year: '2026', count: 1, hst: 1500, taxable: 8000, tax: 2400 });
  });

  test('only this calendar year: last year and next year are left out', () => {
    const list = [
      row('2025-12-31', 9000, 1350, 1000),
      row('2026-06-01', 10000, 1500, 2000),
      row('2027-01-02', 7000, 1050, 500),
    ];
    expect(T.yearTotals(list, opts('2026-11-30'))).toMatchObject({ count: 1, hst: 1500, tax: 2400 });
  });

  test('a New Year\'s Day closing counts in the new year', () => {
    const list = [row('2027-01-01', 5000, 750, 1000)];
    expect(T.yearTotals(list, opts('2026-12-31')).count).toBe(0);
    expect(T.yearTotals(list, opts('2027-01-01')).count).toBe(1);
  });

  test('future closings this year are not "so far"', () => {
    const list = [row('2026-12-15', 10000, 1500, 2000, 'Pending')];
    expect(T.yearTotals(list, opts('2026-11-30')).count).toBe(0);
  });

  test('closing today counts', () => {
    expect(T.yearTotals([row('2026-11-30', 10000, 1500, 2000)], opts('2026-11-30')).count).toBe(1);
  });

  test('fallen-through (Archived) deals are left out', () => {
    const list = [row('2026-05-05', 10000, 1500, 2000, 'Archived'), row('2026-05-06', 4000, 600, 800)];
    expect(T.yearTotals(list, opts('2026-11-30'))).toMatchObject({ count: 1, hst: 600, tax: 960 });
  });

  test('no closing date: left out', () => {
    expect(T.yearTotals([row(null, 10000, 1500, 2000)], opts('2026-11-30')).count).toBe(0);
  });

  test('a capped deal (fee 0) is taxed on the whole commission', () => {
    expect(T.yearTotals([row('2026-09-01', 10000, 1500, 0)], opts('2026-11-30')).tax).toBe(3000);
  });

  test('fee larger than commission never makes tax negative', () => {
    expect(T.yearTotals([row('2026-09-01', 1000, 150, 1500)], opts('2026-11-30')).tax).toBe(0);
  });

  test('rate 0 gives no tax but still shows HST', () => {
    expect(T.yearTotals([row('2026-09-01', 10000, 1500, 2000)], opts('2026-11-30', 0))).toMatchObject({ tax: 0, hst: 1500 });
  });

  test('timestamp closing dates are read by their date part', () => {
    expect(T.yearTotals([row('2026-02-01T00:00:00+00:00', 10000, 1500, 2000)], opts('2026-11-30')).count).toBe(1);
  });

  test('sums several deals and rounds to cents', () => {
    const list = [row('2026-01-15', 3333.33, 500, 666.67), row('2026-02-15', 3333.33, 500, 666.67)];
    expect(T.yearTotals(list, opts('2026-11-30'))).toMatchObject({ count: 2, hst: 1000, taxable: 5333.32, tax: 1600 });
  });

  test('empty list', () => {
    expect(T.yearTotals([], opts('2026-11-30'))).toMatchObject({ count: 0, hst: 0, tax: 0 });
  });
});
