// tests/unit/dealdates.test.js
//
// The shared suggested-date rule and the offer_terms shape (js/dealdates.js).
// Loads the real file into a sandbox, like dealroom.test.js. Made-up data only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SRC = readFileSync(new URL('../../js/dealdates.js', import.meta.url), 'utf8') + '\n;this.DealDates = DealDates;';
const ctx = {};
runInNewContext(SRC, ctx);
const D = ctx.DealDates;
const plain = v => JSON.parse(JSON.stringify(v)); // sandbox objects to plain ones

describe('calendar helpers', () => {
  test('addDays works on calendar dates, across months, years and clock changes', () => {
    expect(D.addDays('2026-12-30', 5)).toBe('2027-01-04');
    expect(D.addDays('2026-03-05', 7)).toBe('2026-03-12'); // spans the 8 Mar clock change
    expect(D.addDays('2026-11-27T15:00:00+00:00', 1)).toBe('2026-11-28');
    expect(D.addDays('soon', 1)).toBeNull();
  });
  test('ymd rejects impossible dates', () => {
    expect(D.ymd('2026-02-31')).toBeNull();
    expect(D.ymd('2028-02-29')).toBe('2028-02-29');
  });
  test('today is the local date', () => {
    expect(D.today(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
  test('fmtShort', () => {
    expect(D.fmtShort('2026-12-12')).toBe('Sat 12 Dec');
  });
});

describe('holidays', () => {
  test('Easter and Good Friday move every year', () => {
    expect(D.easter(2026)).toBe('2026-04-05');
    expect(D.easter(2027)).toBe('2027-03-28');
    expect(D.holidays(2026)['2026-04-03']).toBe('Good Friday');
    expect(D.holidays(2027)['2027-03-26']).toBe('Good Friday');
  });
  test('2026: all nine days', () => {
    const h = plain(D.holidays(2026));
    expect(h['2026-01-01']).toBe("New Year's Day");
    expect(h['2026-05-18']).toBe('Victoria Day');      // Monday before 25 May
    expect(h['2026-07-01']).toBe('Memorial Day');
    expect(h['2026-09-07']).toBe('Labour Day');        // first Monday of September
    expect(h['2026-10-12']).toBe('Thanksgiving');      // second Monday of October
    expect(h['2026-11-11']).toBe('Remembrance Day');
    expect(h['2026-12-25']).toBe('Christmas Day');
    expect(h['2026-12-26']).toBe('Boxing Day');
  });
  test('Victoria Day when 24 May is itself a Monday', () => {
    expect(D.holidays(2027)['2027-05-24']).toBe('Victoria Day');
  });
  test('weekend holidays are observed on the next free weekday', () => {
    expect(D.holidays(2026)['2026-12-28']).toBe('Boxing Day, observed');     // Boxing Day 2026 is a Saturday
    expect(D.holidays(2027)['2027-12-27']).toBe('Christmas Day, observed');  // Christmas 2027 is a Saturday
    expect(D.holidays(2027)['2027-12-28']).toBe('Boxing Day, observed');     // and Boxing Day a Sunday
    expect(D.holidays(2028)['2028-07-03']).toBe('Memorial Day, observed');   // July 1 2028 is a Saturday
  });
  test('NL government-only days are not included', () => {
    const names = Object.values(plain(D.holidays(2026)));
    expect(names.some(n => /Patrick|George|Discovery|Orangemen/.test(n))).toBe(false);
  });
});

describe('nextBusinessDay', () => {
  test('a weekday stays put', () => {
    expect(plain(D.nextBusinessDay('2026-12-09'))).toEqual({ date: '2026-12-09', moved: false, note: '' });
  });
  test('Saturday moves to Monday with a note', () => {
    expect(plain(D.nextBusinessDay('2026-12-12'))).toEqual({ date: '2026-12-14', moved: true, note: 'Moved from Sat 12 Dec (weekend)' });
  });
  test('a holiday moves to the next business day', () => {
    expect(D.nextBusinessDay('2026-10-12').date).toBe('2026-10-13');
    expect(D.nextBusinessDay('2026-10-12').note).toBe('Moved from Mon 12 Oct (Thanksgiving)');
  });
  test('Christmas week: Fri 25 to Tue 29 (Boxing Day observed on Monday)', () => {
    expect(D.nextBusinessDay('2026-12-25').date).toBe('2026-12-29');
  });
  test('Good Friday weekend to Monday', () => {
    expect(D.nextBusinessDay('2026-04-03').date).toBe('2026-04-06');
  });
});

describe('normDefaults', () => {
  test('built-in 7 / 10 / 21 / 28 when nothing is saved', () => {
    expect(plain(D.normDefaults({}))).toEqual({ inspection_days: 7, financing_days: 10, closing_days_no_inspection: 21, closing_days_with_inspection: 28 });
    expect(plain(D.defaultsFor(null)).financing_days).toBe(10);
  });
  test('saved numbers win; nonsense falls back', () => {
    const d = plain(D.normDefaults({ inspection_days: 5, financing_days: 'x', closing_days_no_inspection: 0, closing_days_with_inspection: 30 }));
    expect(d).toEqual({ inspection_days: 5, financing_days: 10, closing_days_no_inspection: 21, closing_days_with_inspection: 30 });
  });
});

describe('cleanTerms', () => {
  test('keeps known fields with the right types and drops the rest', () => {
    const t = plain(D.cleanTerms({
      inspection: 'yes', financing: 'no', inspection_days: '5', deposit_amount: '$5,000',
      irrevocable_date: '2026-12-02', irrevocable_time: '9:30', closing_date: '2026-12-30',
      appliances: [{ item: ' Fridge ', count: 2 }, { item: '' }, { item: 'Stove' }],
      selected_clause_ids: ['walkthrough', 'walkthrough', 'bins'],
      extra_clause_text: '  Seller to remove shed.  ', hacker: '<script>',
    }));
    expect(t).toEqual({
      inspection: true, financing: false, inspection_days: 5, deposit_amount: 5000,
      irrevocable_date: '2026-12-02', irrevocable_time: '09:30', closing_date: '2026-12-30',
      appliances: [{ item: 'Fridge', count: 2 }, { item: 'Stove', count: 1 }],
      selected_clause_ids: ['walkthrough', 'bins'],
      extra_clause_text: 'Seller to remove shed.',
    });
  });
  test('unanswered yes/no stays missing, never false', () => {
    expect('inspection' in plain(D.cleanTerms({ inspection: '' }))).toBe(false);
    expect(plain(D.cleanTerms(null))).toEqual({});
  });
  test('bad dates, times and days are dropped', () => {
    expect(plain(D.cleanTerms({ closing_date: '2026-02-31', irrevocable_time: '25:00', financing_days: 0 }))).toEqual({});
  });
});

describe('suggest: the rule', () => {
  const acc = '2026-12-01'; // a Tuesday

  test('with an inspection (the default): 7 / 10 / closing 28 days / walk-through on closing day', () => {
    const s = plain(D.suggest(acc, {}, {}));
    expect(s.inspection.date).toBe('2026-12-08');
    expect(s.financing.date).toBe('2026-12-11');
    expect(s.closing.date).toBe('2026-12-29');      // 28 days = Tue 29 Dec
    expect(s.walkthrough.date).toBe('2026-12-29');
    expect(s.walkthrough.note).toBe('Closing day');
    expect(s.inspection.note).toBe('7 days after acceptance');
    expect(s.financing.note).toBe('10 days after acceptance');
  });

  test('no inspection: closing about 3 weeks (21 days), inspection skipped', () => {
    const s = plain(D.suggest(acc, { inspection: false }, {}));
    expect(s.inspection.skipped).toBe(true);
    expect(s.inspection.date).toBeNull();
    expect(s.closing.date).toBe('2026-12-22');
    expect(s.closing.note).toBe('21 days after acceptance (no inspection)');
  });

  test('a suggested closing on a weekend moves to Monday with a note', () => {
    const s = plain(D.suggest('2026-11-14', {}, {})); // +28 = Sat 12 Dec
    expect(s.closing.date).toBe('2026-12-14');
    expect(s.closing.note).toBe('Moved from Sat 12 Dec (weekend)');
    expect(s.walkthrough.date).toBe('2026-12-14');
  });

  test('a suggested closing on Christmas moves past Boxing Day observed', () => {
    const s = plain(D.suggest('2026-11-27', {}, {})); // +28 = Fri 25 Dec
    expect(s.closing.date).toBe('2026-12-29');
  });

  test('days from the offer terms beat the defaults', () => {
    const s = plain(D.suggest(acc, { inspection_days: 5, financing_days: 14 }, {}));
    expect(s.inspection.date).toBe('2026-12-07');
    expect(s.financing.date).toBe('2026-12-15');
  });

  test('saved defaults (Settings) are used', () => {
    const s = plain(D.suggest(acc, { inspection: false }, { closing_days_no_inspection: 30 }));
    expect(s.closing.date).toBe('2026-12-31');
  });

  test('no financing condition: financing skipped', () => {
    expect(plain(D.suggest(acc, { financing: false }, {})).financing.skipped).toBe(true);
  });

  test('a closing date in the terms is kept as typed, even on a weekend (edits win)', () => {
    const s = plain(D.suggest(acc, { closing_date: '2026-12-19' }, {})); // Saturday
    expect(s.closing.date).toBe('2026-12-19');
    expect(s.closing.moved).toBe(false);
    expect(s.closing.note).toBe('falls on a weekend');
    expect(s.walkthrough.date).toBe('2026-12-19');
  });

  test("new build: the builder's completion date", () => {
    const s = plain(D.suggest(acc, { is_new_build: true, completion_date: '2027-06-15' }, {}));
    expect(s.closing.date).toBe('2027-06-15');
    expect(s.closing.note).toBe("Builder's completion date");
  });

  test('new build with no completion date yet: falls back to the rule and says so', () => {
    const s = plain(D.suggest(acc, { is_new_build: true }, {}));
    expect(s.closing.date).toBe('2026-12-29');
    expect(s.closing.note).toMatch(/^No completion date from the builder yet\./);
  });

  test('walk-through turned off', () => {
    expect(plain(D.suggest(acc, { walkthrough: false }, {})).walkthrough.skipped).toBe(true);
  });

  test('sale of property date comes through', () => {
    expect(plain(D.suggest(acc, { sale_of_property: true, sale_date: '2026-12-10' }, {})).sale.date).toBe('2026-12-10');
  });

  test('no valid acceptance date: null', () => {
    expect(D.suggest('', {}, {})).toBeNull();
  });
});
