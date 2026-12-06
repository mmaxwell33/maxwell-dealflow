// tests/unit/aiflow.test.js
//
// Tests the pure rules in the real js/aiflow.js, with the real js/dealdates.js
// loaded alongside (both in one vm sandbox). Every name and address is made up.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const sandbox = {};
runInNewContext(read('../../js/dealdates.js') + '\n' + read('../../js/aiflow.js') +
  '\n;this.AIFlow = AIFlow; this.DealDates = DealDates;', sandbox);
const { AIFlow: A } = sandbox;

const F = (value, page = 1, quote = 'q', sure = true) => ({ value, page, quote, sure });
// A clean offer: accepted Tue 1 Dec 2026, closing Mon 11 Jan 2027.
const base = () => ({
  buyers: F('Jordan Avery and Sam Avery'), sellers: F('Pat Doe'),
  property_address: F('12 Harbour View Rd, St. John\'s, NL A1B 0C3'), mls_number: F('1281234'),
  price: F('$449,900'), deposit: F('5000'), deposit_due: F(''),
  acceptance_date: F('2026-12-01'), irrevocable: F('Nov 30, 2026 at 5 PM'),
  inspection: F('yes'), inspection_days: F('7', 2), inspection_date: F('', 0, ''),
  financing: F('yes'), financing_days: F(''), financing_date: F('2026-12-15', 2),
  sale_condition: F('no'), sale_date: F('', 0, ''), other_conditions: F('', 0, ''),
  closing_date: F('2027-01-11', 3),
});
const rows = (raw = base()) => A.normalize(raw, '2026-12-06');
const get = (rs, k) => rs.find(r => r.key === k);

describe('money', () => {
  test('reads amounts with symbols and commas', () => {
    expect(A.money('$449,900')).toBe(449900);
    expect(A.money('449900.50')).toBe(449900.5);
    expect(A.money('CAD 5,000')).toBe(5000);
  });
  test('rejects half-read or empty amounts', () => {
    expect(A.money('449,9OO')).toBeNull();
    expect(A.money('')).toBeNull();
    expect(A.money('0')).toBeNull();
  });
});

describe('normalize', () => {
  test('cleans money and yes/no, keeps page and quote', () => {
    const r = rows();
    expect(get(r, 'price').value).toBe('449900');
    expect(get(r, 'inspection').value).toBe('yes');
    expect(get(r, 'financing_date').page).toBe(2);
  });

  test('"within 7 days" becomes a date, moved off the weekend', () => {
    // 1 Dec + 7 = Tue 8 Dec 2026 (a business day)
    expect(get(rows(), 'inspection_date').value).toBe('2026-12-08');
    // accepted Fri 4 Dec + 8 = Sat 12 Dec → Mon 14 Dec
    const raw = base(); raw.acceptance_date = F('2026-12-04'); raw.inspection_days = F('8');
    const d = get(rows(raw), 'inspection_date');
    expect(d.value).toBe('2026-12-14');
    expect(d.note).toMatch(/8 days after acceptance/);
  });

  test('a written contract date is kept as written', () => {
    expect(get(rows(), 'financing_date').value).toBe('2026-12-15');
  });

  test('quotes are cut to 100 characters', () => {
    const raw = base(); raw.price = F('449900', 1, 'x'.repeat(300));
    expect(get(rows(raw), 'price').quote.length).toBeLessThanOrEqual(100);
  });

  test('empty reader output still gives every row, blank', () => {
    const r = A.normalize({}, '2026-12-06');
    expect(r.length).toBe(A.FIELDS.length);
    expect(r.every(x => x.value === '')).toBe(true);
  });
});

describe('checks (Please check)', () => {
  test('a clean offer has nothing flagged', () => {
    expect(A.checks(rows(), '2026-12-06')).toEqual({});
  });

  test('AI not sure is flagged until Maxwell edits it', () => {
    const raw = base(); raw.price = F('449900', 1, 'q', false);
    const r = rows(raw);
    expect(A.checks(r, '2026-12-06').price).toBe('The AI was not sure');
    get(r, 'price').value = '450000';
    expect(A.checks(r, '2026-12-06').price).toBeUndefined();
  });

  test('a condition marked No needs no page', () => {
    const raw = base(); raw.sale_condition = F('no', 0, '');
    expect(A.checks(rows(raw), '2026-12-06').sale_condition).toBeUndefined();
  });

  test('a value with no page is flagged', () => {
    const raw = base(); raw.sellers = F('Pat Doe', 0, '');
    expect(A.checks(rows(raw), '2026-12-06').sellers).toBe('Page not found');
  });

  test('missing required values are flagged', () => {
    const raw = base(); raw.price = F('', 0, ''); raw.closing_date = F('', 0, '');
    const c = A.checks(rows(raw), '2026-12-06');
    expect(c.price).toBe('Not found in the offer');
    expect(c.closing_date).toBe('Not found in the offer');
  });

  test('a contract date on a weekend or holiday is flagged, not moved', () => {
    const raw = base(); raw.closing_date = F('2027-01-09', 3);   // Saturday
    const r = rows(raw);
    expect(get(r, 'closing_date').value).toBe('2027-01-09');
    expect(A.checks(r, '2026-12-06').closing_date).toBe('Falls on a weekend');
    raw.closing_date = F('2026-12-25', 3);                     // Christmas
    expect(A.checks(rows(raw), '2026-12-06').closing_date).toMatch(/^Falls on Christmas/);
  });

  test('deadlines after closing or before acceptance are flagged', () => {
    const raw = base(); raw.financing_date = F('2027-02-01', 2);
    expect(A.checks(rows(raw), '2026-12-06').financing_date).toBe('After the closing date');
    raw.financing_date = F('2026-11-20', 2);
    expect(A.checks(rows(raw), '2026-12-06').financing_date).toBe('Before the acceptance date');
  });

  test('a condition with no deadline is flagged', () => {
    const raw = base(); raw.financing_date = F('', 0, '');
    expect(A.checks(rows(raw), '2026-12-06').financing_date).toBe('No deadline found');
  });

  test('a deposit not less than the price is flagged', () => {
    const raw = base(); raw.deposit = F('449900');
    expect(A.checks(rows(raw), '2026-12-06').deposit).toBe('Not less than the price');
  });

  test('bad dates and amounts typed in are flagged', () => {
    const r = rows();
    get(r, 'closing_date').value = '11/01/2027';
    get(r, 'deposit').value = 'five thousand';
    const c = A.checks(r, '2026-12-06');
    expect(c.closing_date).toBe('Not a valid date');
    expect(c.deposit).toBe('Not a clear amount');
  });
});

describe('rederive', () => {
  test('changing the day count moves a worked-out deadline', () => {
    const r = rows();                                   // 1 Dec + 7 = 8 Dec
    get(r, 'inspection_days').value = '10';             // 1 Dec + 10 = Fri 11 Dec
    A.rederive(r, '2026-12-06');
    expect(get(r, 'inspection_date').value).toBe('2026-12-11');
    expect(A.countEdits(r)).toBe(1);                    // the day count only
  });
  test('a deadline Maxwell typed is left alone', () => {
    const r = rows();
    get(r, 'inspection_date').value = '2026-12-09';
    get(r, 'inspection_days').value = '10';
    A.rederive(r, '2026-12-06');
    expect(get(r, 'inspection_date').value).toBe('2026-12-09');
  });
  test('a written contract date never moves', () => {
    const r = rows();
    get(r, 'acceptance_date').value = '2026-12-02';
    A.rederive(r, '2026-12-06');
    expect(get(r, 'financing_date').value).toBe('2026-12-15');
  });
});

describe('edits, terms and dates', () => {
  test('counts only values Maxwell changed', () => {
    const r = rows();
    expect(A.countEdits(r)).toBe(0);
    get(r, 'price').value = '450000';
    get(r, 'closing_date').value = '2027-01-12';
    expect(A.countEdits(r)).toBe(2);
  });

  test('offer terms for the rest of the app', () => {
    const t = A.toTerms(rows());
    expect(t).toMatchObject({ inspection: true, financing: true, sale_of_property: false, deposit_amount: 5000, inspection_days: 7, closing_date: '2027-01-11' });
    expect(t.financing_days).toBeUndefined();
  });

  test('conditions text', () => {
    const raw = base(); raw.other_conditions = F('Insurance');
    expect(A.conditionsText(rows(raw))).toBe('Financing, Inspection, Insurance');
  });

  test('deal dates: no inspection means skip, walk-through on closing day', () => {
    const raw = base(); raw.inspection = F('no');
    const d = A.dealDates(rows(raw));
    expect(d.ins).toBeNull();
    expect(d.fin).toBe('2026-12-15');
    expect(d.walk).toBe('2027-01-11');
  });

  test('stored copy keeps value, original, page, short quote and the flag only', () => {
    const r = rows();
    get(r, 'price').value = '450000';
    const s = A.stored(r, { price: 'x' }).find(x => x.key === 'price');
    expect(s).toEqual({ key: 'price', label: 'Price', value: '450000', original: '449900', page: 1, quote: 'q', check: true, reason: 'x' });
  });

  test('clauses keep a summary and page, nothing else', () => {
    const c = A.clauses({ clauses: [{ summary: 'Seller leaves the shed', page: 4, wording: 'should be dropped' }, { summary: '' }] });
    expect(c).toEqual([{ summary: 'Seller leaves the shed', page: 4 }]);
  });
});

describe('matching', () => {
  test('addresses match despite case, punctuation and suffixes', () => {
    expect(A.sameAddress('12 Harbour View Road, St. John\'s', '12 harbour view rd.')).toBe(true);
    expect(A.sameAddress('12 Harbour View Rd', '14 Harbour View Rd')).toBe(false);
  });

  test('finds the saved client and names the partner', () => {
    const clients = [{ id: 'a', full_name: 'Sam Avery' }, { id: 'b', full_name: 'Lee Kim' }];
    const m = A.matchClient('Jordan Avery and Sam Avery', clients);
    expect(m.client.id).toBe('a');
    expect(m.partner).toBe('Jordan Avery');
  });

  test('no match means a new client, second buyer as partner', () => {
    const m = A.matchClient('Jordan Avery & Sam Avery', [{ id: 'b', full_name: 'Lee Kim' }]);
    expect(m.client).toBeNull();
    expect(m.partner).toBe('Sam Avery');
  });

  test('guests are never matched as the client', () => {
    expect(A.matchClient('Sam Avery', [{ id: 'g', full_name: 'Sam Avery', is_guest: true }]).client).toBeNull();
  });
});

describe('reader schema', () => {
  test('every field asks for value, page, quote and sure', () => {
    const s = A.schema();
    for (const [k] of A.FIELDS) expect(s.properties[k].required).toEqual(['value', 'page', 'quote', 'sure']);
    expect(s.required).toContain('clauses');
  });
});

describe('copy rules', () => {
  test('no long dashes in the file', () => {
    const src = read('../../js/aiflow.js').split('\n').slice(1).join('\n');
    expect(src).not.toMatch(/[–—]/);
  });
});
