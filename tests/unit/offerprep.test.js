// tests/unit/offerprep.test.js
//
// The offer check-off rules (js/offerprep.js): defaults, appliance wording,
// the conditions text, placeholders and which clauses get ticked. Loads the
// real file (with js/dealdates.js for cleanTerms). Made-up data only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = f => readFileSync(new URL(`../../js/${f}`, import.meta.url), 'utf8');
const ctx = {};
runInNewContext(read('dealdates.js') + '\n' + read('offerprep.js') + '\n;this.O = OfferPrep; this.D = DealDates;', ctx);
const { O, D } = ctx;
const plain = v => JSON.parse(JSON.stringify(v));

const clause = (over = {}) => ({ id: over.key || 'c1', key: 'c1', title: 'T', body: 'B', applies_to: 'buy', trigger: 'manual', default_on: false, status: 'approved', sort_order: 1, ...over });
const MAXWELL = [
  clause({ key: 'appliances', trigger: 'appliances', sort_order: 1, body: 'Vendor agrees to include the following appliances as viewed: [appliance_list].' }),
  clause({ key: 'walkthrough', trigger: 'walkthrough', sort_order: 2, body: 'Purchasers shall be allowed a final walk through of the property on the day of closing.' }),
  clause({ key: 'survey_rpr', trigger: 'survey_rpr', sort_order: 3, body: 'Vendor shall provide a survey and real property report.' }),
  clause({ key: 'garbage_bins', trigger: 'garbage_bins_stay', sort_order: 4, body: 'Municipal garbage bins shall remain with the property.' }),
];

describe('defaultTerms', () => {
  test("Maxwell's usual offer, days from Settings", () => {
    const t = plain(O.defaultTerms({}, { inspection_days: 5, financing_days: 12 }));
    expect(t).toMatchObject({ is_new_build: false, inspection: true, inspection_days: 5, financing: true, financing_days: 12,
      sale_of_property: false, survey_rpr: true, walkthrough: true, garbage_bins_stay: true });
    expect(t.appliances.map(a => a.item)).toEqual(['Fridge', 'Stove', 'Dishwasher', 'Washer', 'Dryer']);
  });
  test('new build comes from the viewing', () => {
    expect(O.defaultTerms({ isNewBuild: true }).is_new_build).toBe(true);
  });
});

describe('appliances', () => {
  test('wording for [appliance_list]', () => {
    expect(O.applianceList({ appliances: [{ item: 'Fridge', count: 1 }, { item: 'Stove', count: 1 }, { item: 'Dishwasher', count: 2 }, { item: 'Dryer', count: 1 }] }))
      .toBe('fridge, stove, dishwasher (2) and dryer');
    expect(O.applianceList({ appliances: [{ item: 'Fridge', count: 1 }] })).toBe('fridge');
    expect(O.applianceList({ appliances: [{ item: 'Chest freezer', count: 1 }, { item: 'Stove', count: 1 }] })).toBe('Chest freezer and stove');
    expect(O.applianceList({ appliances: [] })).toBe('');
  });
  test('hidden for new builds unless the builder includes them', () => {
    const t = { is_new_build: true, appliances: [{ item: 'Fridge', count: 1 }] };
    expect(O.appliancesShown(t)).toBe(false);
    expect(O.applianceList(t)).toBe('');
    expect(O.appliancesShown({ ...t, builder_includes_appliances: true })).toBe(true);
  });
});

describe('conditionsText (kept in offers.conditions)', () => {
  test('from the chips', () => {
    expect(O.conditionsText({ inspection: true, inspection_days: 7, financing: true, financing_days: 10 })).toBe('Inspection (7 days), Financing (10 days)');
    expect(O.conditionsText({ financing: true, financing_days: 14, sale_of_property: true })).toBe("Financing (14 days), Sale of buyer's property");
    expect(O.conditionsText({ inspection: false, financing: false })).toBe('');
  });
});

describe('placeholders', () => {
  test('filled from the offer; unknown or empty ones stay visible', () => {
    const vals = { appliance_list: 'fridge and stove', deposit_amount: '' };
    expect(O.fillPlaceholders('Include [appliance_list].', vals)).toBe('Include fridge and stove.');
    expect(O.fillPlaceholders('Deposit [deposit_amount] by [deposit_due].', vals)).toBe('Deposit [deposit_amount] by [deposit_due].');
  });
  test('placeholderValues', () => {
    const v = plain(O.placeholderValues({ appliances: [{ item: 'Stove', count: 1 }], deposit_amount: 5000, closing_date: '2026-12-29' }));
    expect(v).toEqual({ appliance_list: 'stove', deposit_amount: '$5,000', closing_date: '2026-12-29' });
  });
});

describe('clauses', () => {
  const usual = O.defaultTerms({}, null);

  test("the chips tick Maxwell's four clauses, in order, with the appliance list filled in", () => {
    const rows = plain(O.clauseRows(MAXWELL, usual, {}));
    expect(rows.map(r => [r.clause.key, r.ticked])).toEqual([['appliances', true], ['walkthrough', true], ['survey_rpr', true], ['garbage_bins', true]]);
    expect(rows[0].text).toBe('Vendor agrees to include the following appliances as viewed: fridge, stove, dishwasher, washer and dryer.');
  });

  test('turning a chip off unticks its clause', () => {
    const rows = plain(O.clauseRows(MAXWELL, { ...usual, walkthrough: false, garbage_bins_stay: false, appliances: [] }, {}));
    expect(rows.filter(r => r.ticked).map(r => r.clause.key)).toEqual(['survey_rpr']);
  });

  test('a hand tick beats the trigger', () => {
    const rows = plain(O.clauseRows(MAXWELL, usual, { walkthrough: false }));
    expect(rows.find(r => r.clause.key === 'walkthrough').ticked).toBe(false);
  });

  test('drafts and retired clauses never show', () => {
    const rows = O.clauseRows([clause({ key: 'd', status: 'draft' }), clause({ key: 'r', status: 'retired' }), clause({ key: 'a' })], usual, {});
    expect(rows.map(r => r.clause.key)).toEqual(['a']);
  });

  test('new-build-only clauses show only on new builds; seller clauses never on an offer', () => {
    const list = [clause({ key: 'nb', applies_to: 'new_build' }), clause({ key: 'sell', applies_to: 'sell' })];
    expect(O.clauseRows(list, usual, {}).map(r => r.clause.key)).toEqual([]);
    expect(O.clauseRows(list, { ...usual, is_new_build: true }, {}).map(r => r.clause.key)).toEqual(['nb']);
  });

  test("new build without the builder's appliances: the appliance clause is not ticked", () => {
    const rows = O.clauseRows(MAXWELL, { ...usual, is_new_build: true }, {});
    expect(rows.find(r => r.clause.key === 'appliances').ticked).toBe(false);
  });

  test("'always' and 'manual' triggers", () => {
    expect(O.autoTicked(clause({ trigger: 'always' }), {})).toBe(true);
    expect(O.autoTicked(clause({ trigger: 'manual', default_on: true }), {})).toBe(true);
    expect(O.autoTicked(clause({ trigger: 'manual' }), {})).toBe(false);
  });
});

describe('round trip into offers.offer_terms', () => {
  test('the defaults survive cleanTerms with nothing lost', () => {
    const t = { ...O.defaultTerms({}, { inspection_days: 7, financing_days: 10 }), closing_date: '2026-12-29', deposit_amount: '5000', selected_clause_ids: ['appliances', 'walkthrough'] };
    const c = plain(D.cleanTerms(t));
    expect(c).toMatchObject({ inspection: true, inspection_days: 7, financing: true, financing_days: 10, survey_rpr: true,
      walkthrough: true, garbage_bins_stay: true, closing_date: '2026-12-29', deposit_amount: 5000, selected_clause_ids: ['appliances', 'walkthrough'] });
    expect(c.appliances).toHaveLength(5);
  });
  test('closingBase: irrevocable date first, else the offer date', () => {
    expect(O.closingBase({ irrevocable_date: '2026-12-03' }, '2026-12-01')).toBe('2026-12-03');
    expect(O.closingBase({}, '2026-12-01')).toBe('2026-12-01');
  });
});
