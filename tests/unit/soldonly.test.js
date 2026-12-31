// tests/unit/soldonly.test.js
//
// "Sold" on the Commissions screen means closed. Pending and fallen-through
// deals never count toward it. Runs the real Commission.renderSummary.
// Made-up sample figures only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const src = readFileSync(new URL('../../js/extras.js', import.meta.url), 'utf8');
const start = src.indexOf('const Commission = {');
const end = src.indexOf('\n};\n', start) + 3;
const els = {};
const el = id => (els[id] = els[id] || { style: {}, innerHTML: '', textContent: '' });
const fmt = v => '$' + Number(v || 0).toLocaleString('en-CA');
const sandbox = { console, document: { getElementById: el }, localStorage: { getItem: () => null },
  App: { fmtMoney: fmt, escAttr: x => x, esc: x => x, fmtDate: x => x } };
runInNewContext(src.slice(start, end) + '\n;this.Commission = Commission;', sandbox);
const { Commission } = sandbox;

const deal = (status, sale_price, close_date) => ({ status, sale_price, close_date, gross_commission: sale_price * 0.025,
  hst_collected: sale_price * 0.025 * 0.15, brokerage_fees: sale_price * 0.005, agent_net: 0, created_at: '2020-01-01' });
const tile = label => els['commissions-summary'].innerHTML.split('<div class="stat2"').find(t => t.includes(label)) || '';

describe('sold means closed', () => {
  test('isSold needs Closed or Paid, never just a date', () => {
    expect(Commission.isSold({ status: 'Paid' })).toBe(true);
    expect(Commission.isSold({ status: 'Closed' })).toBe(true);
    for (const status of ['Pending', 'Archived', null, undefined]) expect(Commission.isSold({ status, close_date: '2020-01-01' })).toBe(false);
    expect(Commission.isSold(null)).toBe(false);
  });

  test('pending and fallen-through deals stay out of the sold figures', () => {
    const list = [deal('Paid', 400000, '2020-03-01'), deal('Closed', 300000, '2020-04-01'),
      deal('Pending', 500000, '2099-01-01'), deal('Archived', 900000, '2020-05-01')];
    Commission.applyCap(list);
    Commission.renderSummary(list);
    expect(tile('Total Volume Sold')).toContain('$700,000');
    expect(tile('Gross Commission')).toContain('$17,500');
    expect(tile('Closed Deals')).toContain('>2<');
    expect(tile('Pending, Not Sold Yet')).toContain('$500,000');
    expect(tile('Pending, Not Sold Yet')).toContain('1 deal<');
    expect(els['comm-breakdown'].innerHTML).toContain('Your 2 closed deals');
    expect(els['comm-breakdown'].innerHTML).toContain('$700,000');
    expect(els['comm-breakdown'].innerHTML).not.toContain('$1,200,000');
  });

  test('no pending tile when nothing is pending', () => {
    const list = [deal('Paid', 400000, '2020-03-01')];
    Commission.applyCap(list);
    Commission.renderSummary(list);
    expect(tile('Pending')).toBe('');
  });
});
