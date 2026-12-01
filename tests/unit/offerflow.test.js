// tests/unit/offerflow.test.js
//
// Step 4 rules (js/offerflow.js): what blocks saving, the Offer Prep Sheet
// order and clause numbering, and the client's signed-offer draft. Also the
// checklist tasks that depend on the offer terms (js/dealchecklist.js).
// Loads the real files. Made-up sample data only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = f => readFileSync(new URL(`../../js/${f}`, import.meta.url), 'utf8');
const ctx = {};
runInNewContext(read('dealdates.js') + '\n' + read('offerprep.js') + '\n' + read('offerflow.js') + '\n' + read('dealchecklist.js') +
  '\n;this.F = OfferFlow; this.O = OfferPrep; this.C = DealChecklist;', ctx);
const { F, O, C } = ctx;
const plain = v => JSON.parse(JSON.stringify(v));

const full = {
  deposit_amount: 5000, irrevocable_date: '2026-12-03', irrevocable_time: '17:00', closing_date: '2026-12-29',
  inspection: true, inspection_days: 7, financing: true, financing_days: 10,
};
const form = { clientId: 'c1', address: '12 Example St', amount: 390000 };

describe('missing (what blocks saving)', () => {
  test('nothing missing on a complete offer', () => {
    expect(plain(F.missing(form, full))).toEqual([]);
  });
  test('every required value is named', () => {
    const keys = plain(F.missing({}, { inspection: true, financing: true, sale_of_property: true })).map(m => m.key);
    expect(keys).toEqual(['client', 'address', 'amount', 'deposit_amount', 'irrevocable_date', 'irrevocable_time',
      'closing_date', 'inspection_days', 'financing_days', 'sale_date']);
  });
  test('condition days are only required when the condition is on', () => {
    const t = { ...full, inspection: false, inspection_days: undefined, financing: false, financing_days: undefined };
    expect(plain(F.missing(form, t))).toEqual([]);
  });
  test('a zero price or deposit counts as missing', () => {
    const keys = plain(F.missing({ ...form, amount: '0' }, { ...full, deposit_amount: 0 })).map(m => m.key);
    expect(keys).toEqual(['amount', 'deposit_amount']);
  });
});

describe('formatting', () => {
  test('day, time, money', () => {
    expect(F.day('2026-12-03')).toBe('Thu 3 Dec 2026');
    expect(F.time('17:00')).toBe('5:00 PM');
    expect(F.time('09:30')).toBe('9:30 AM');
    expect(F.money(390000)).toBe('$390,000');
    expect(F.money('')).toBe('');
  });
});

describe('Offer Prep Sheet', () => {
  test('clauses are numbered, extra clause last', () => {
    expect(F.clausesNumbered(['First clause.', 'Second clause.'], 'Seller removes shed.'))
      .toBe('1. First clause.\n2. Second clause.\n3. Seller removes shed.');
    expect(F.clausesNumbered([], '')).toBe('');
  });

  test('ten lines in WEBForms order with your values only', () => {
    const t = { ...full, appliances: [{ item: 'Fridge', count: 1 }, { item: 'Stove', count: 1 }], deposit_due: '2026-12-04',
      exclusions: 'Dining room light', extra_clause_text: 'Seller removes shed.' };
    const rows = plain(F.prepRows({ buyers: ['Jane Sample', 'Sam Sample'], address: '12 Example St', mls: '1234567', price: 390000,
      terms: t, clauseTexts: ['Vendor agrees to include the following appliances as viewed: fridge and stove.'] }));
    expect(rows.map(r => r.label)).toEqual(['Buyer(s)', 'Property address', 'Purchase price', 'Deposit', 'Irrevocable until',
      'Closing date', 'Appliances included', 'Exclusions', 'Conditions', 'Clauses']);
    expect(rows.map(r => r.value)).toEqual([
      'Jane Sample and Sam Sample',
      '12 Example St · MLS 1234567',
      '$390,000',
      '$5,000, due Fri 4 Dec 2026',
      'Thu 3 Dec 2026, 5:00 PM',
      'Tue 29 Dec 2026',
      'fridge and stove',
      'Dining room light',
      'Inspection: 7 days; Financing: 10 days',
      '1. Vendor agrees to include the following appliances as viewed: fridge and stove.\n2. Seller removes shed.',
    ]);
  });

  test('a new build without builder appliances says so; no conditions says None', () => {
    const rows = plain(F.prepRows({ terms: { is_new_build: true, appliances: [{ item: 'Fridge', count: 1 }] } }));
    expect(rows[6].value).toBe('None (new build)');
    expect(rows[8].value).toBe('None');
  });

  test('an old offer with no terms still gives the basics', () => {
    const rows = plain(F.prepRows({ buyers: ['Jane Sample'], address: '12 Example St', price: 390000, terms: {} }));
    expect(rows[0].value).toBe('Jane Sample');
    expect(rows[3].value).toBe('');
  });
});

describe('signed offer client draft', () => {
  test('subject and next steps from the terms; no long dashes', () => {
    const { subject, body } = plain(F.signedEmail({ firstName: 'Jane', address: '12 Example St', terms: full }));
    expect(subject).toBe('Your signed offer for 12 Example St');
    expect(body).toContain('Hi Jane,');
    expect(body).toContain('The sellers have until Thu 3 Dec 2026 at 5:00 PM to respond.');
    expect(body).toContain('we will have financing within 10 days and the home inspection within 7 days of acceptance.');
    expect(body).toContain('Closing is planned for Tue 29 Dec 2026.');
    expect(/[\u2013\u2014]/.test(subject + body)).toBe(false);
  });
  test('no conditions: no condition line', () => {
    const { body } = plain(F.signedEmail({ firstName: 'Jane', address: 'X', terms: { ...full, inspection: false, financing: false } }));
    expect(body).not.toContain('If it is accepted');
  });
});

describe('checklist tasks from the offer terms', () => {
  const accept = '2026-12-01';
  const titles = o => plain(C.tasks(o, accept)).map(x => x.title);

  test('walk-through skipped: no walk-through tasks', () => {
    expect(titles({ walkthrough_skipped: true }).some(t => /walkthrough/i.test(t))).toBe(false);
  });
  test('survey / RPR task only when chosen, a week before closing', () => {
    expect(titles({}).some(t => /survey/i.test(t))).toBe(false);
    const t = plain(C.tasks({ closing_date: '2026-12-29', offer_terms: { survey_rpr: true } }, accept));
    expect(t.find(x => /survey/i.test(x.title)).due).toBe('2026-12-22');
  });
  test('appliance check when appliances are included, on walk-through day', () => {
    const t = plain(C.tasks({ walkthrough_date: '2026-12-29', offer_terms: { appliances: [{ item: 'Fridge', count: 1 }] } }, accept));
    expect(t.find(x => /appliances/i.test(x.title)).due).toBe('2026-12-29');
  });
  test('no appliance check on a new build unless the builder includes them', () => {
    const nb = { is_new_build: true, appliances: [{ item: 'Fridge', count: 1 }] };
    expect(titles({ offer_terms: nb }).some(t => /appliances/i.test(t))).toBe(false);
    expect(titles({ offer_terms: { ...nb, builder_includes_appliances: true } }).some(t => /appliances/i.test(t))).toBe(true);
  });
  test('old offers (no terms) keep the original task list', () => {
    expect(titles({}).filter(t => /walkthrough/i.test(t))).toHaveLength(2);
  });
});
