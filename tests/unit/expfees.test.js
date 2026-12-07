// tests/unit/expfees.test.js
//
// What eXp takes besides its 20% split: the flat $29 deal fee and HST on eXp's
// charges. Loads the real Commission object from js/extras.js (vm sandbox) and
// runs expExtras and applyCap. Made-up sample figures only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const src = readFileSync(new URL('../../js/extras.js', import.meta.url), 'utf8');
const start = src.indexOf('const Commission = {');
const end = src.indexOf('\n};\n', start) + 3;
const sandbox = { console, App: { fmtMoney: v => '$' + v } };
runInNewContext(src.slice(start, end) + '\n;this.Commission = Commission;', sandbox);
const { Commission } = sandbox;

const cents = n => Math.round(n * 100) / 100;

describe('Commission.expExtras', () => {
  test('deal fee plus HST on the 20% fee and the deal fee', () => {
    const ex = Commission.expExtras(10000, 1500, 2000, 29);
    expect(ex.dealFee).toBe(29);
    expect(ex.hstOnFees).toBe(304.35);       // (2000 + 29) x 15%
    expect(cents(ex.total)).toBe(333.35);
  });

  test('capped deal: no 20% fee, but the deal fee and its HST still apply', () => {
    const ex = Commission.expExtras(10000, 1500, 0, 29);
    expect(ex.hstOnFees).toBe(4.35);
    expect(cents(ex.total)).toBe(33.35);
  });

  test('no HST collected means no HST charged on fees', () => {
    expect(Commission.expExtras(10000, 0, 2000, 29).hstOnFees).toBe(0);
  });

  test('no commission means nothing comes off', () => {
    expect(Commission.expExtras(0, 0, 0, 29).total).toBe(0);
  });
});

describe('Commission.applyCap with eXp extras', () => {
  const deal = (extra) => ({
    gross_commission: 10000, hst_collected: 1500, brokerage_fee_rate: 20,
    close_date: '2026-12-09', status: 'Pending', ...extra
  });

  test('into your account = commission + HST - 20% - $29 - HST on those', () => {
    Commission.cap = 16000;
    Commission.anniversary = null;
    const [c] = Commission.applyCap([deal()]);
    expect(Commission.feeOf(c)).toBe(2000);
    expect(cents(Commission.extrasOf(c))).toBe(333.35);
    expect(cents(Commission.netOf(c))).toBe(9166.65);   // 11500 - 2000 - 333.35
  });

  test('the $29 and the HST do not count toward the cap', () => {
    Commission.cap = 16000;
    const rows = Commission.applyCap([
      deal({ close_date: '2026-12-01' }),
      deal({ close_date: '2026-12-02' }),
    ]);
    expect(rows[1]._capUsed).toBe(4000);   // two 20% fees only
  });
});
