import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const ctx = {};
for (const f of ['sharerules', 'sharecard', 'share', 'yearrules', 'yearreview']) runInNewContext(readFileSync(`js/${f}.js`, 'utf8'), ctx);
runInNewContext('this.R = ShareRules; this.S = Share; this.Y = YearRules; this.V = YearReview;', ctx);
const { R, S, Y, V } = ctx, arr = x => Array.from(x), settings = { name: 'Sam Sample', phone: '709-555-0100', email: 'sam@example.com', brokerage: 'eXp Realty' };
const v = (property_address, viewing_date, o) => ({ client_id: 'c1', viewing_status: 'Completed', property_address, viewing_date, ...o });
const base = o => ({ clients: [{ id: 'c1', status: 'Active' }, { id: 'old', status: 'Archived' }, { id: 'past', status: 'Archived' }], viewings: [], trips: [], deals: [], ...o });
const many = (n, at = '2027-08-02') => Array.from({ length: n }, (_, i) => v(`${i + 1} Sample Street, Paradise, NL`, at));

describe('homes toured', () => {
  it('counts completed viewings in that year only', () => {
    const c = Y.count(base({ viewings: [v('1 Sample St, Paradise', '2027-01-01'), v('2 Sample St, Paradise', '2027-12-31'), v('3 Sample St, Paradise', '2026-12-31'), v('4 Sample St, Paradise', '2028-01-01'), v('5 Sample St, Paradise', null),
      ...['Cancelled', 'Scheduled', 'Needs Follow-Up'].map(s => v('6 Sample St, Paradise', '2027-05-05', { viewing_status: s }))] }), 2027);
    expect(c.homes.n).toBe(2);
  });
  it('the same home typed differently, or shown twice, is one home', () => {
    const c = Y.count(base({ viewings: [v("12 Sample Street, St. John's, NL", '2027-02-01'), v("12 Sample St.  St.John's NL", '2027-02-09'), v('12 SAMPLE ST', '2027-03-01', { client_id: 'c2' }), v('12A Sample St', '2027-03-01')] }), 2027);
    expect(c.homes.n).toBe(2);
    expect(c.homes.rows[0].more).toMatch(/shown 3 times/);
  });
  it('street names are read whole', () => {
    expect(Y.split("12 St. Clare Avenue, St. John's").home).toBe('12 st clare ave');
    expect(Y.split('9 Example Hill Place, Paradise').home).toBe('9 example hill pl');
    expect(Y.split('Unit 4, 12 Sample Road, Paradise').home).toBe('unit 4 12 sample rd');
  });
  it('leaves out archived test clients, but not past clients whose deal closed', () => {
    const c = Y.count(base({ viewings: [v('1 Test Rd', '2027-04-04', { client_id: 'old' }), v('2 Real Rd', '2027-04-04', { client_id: 'past' })], deals: [{ client_id: 'past', stage: 'Closed', closing_date: '2027-06-01' }, { client_id: 'old', stage: 'Fell Through' }] }), 2027);
    expect(c.homes.n).toBe(1); expect(c.homes.note).toMatch(/1 viewing for archived clients left out/);
  });
});

describe('communities', () => {
  it('one town however it is spelled', () => {
    for (const a of ["1 A Road, St. John's, NL", "1 A Road, St.John's NL", '1 A Road, St. John\u2019 NL', '1 A Road, St. John NL', "1 A Road St John's"]) expect(Y.town(a)).toBe("St. John's");
    for (const a of ['1 A Road, Mt Pearl', '1 A Road, Mount Pearl, NL']) expect(Y.town(a)).toBe('Mount Pearl');
    for (const a of ['1 A Road, CBS', '1 A Road, Conception Bay South']) expect(Y.town(a)).toBe('Conception Bay South');
  });
  it('a street named after a town is not that town, and no town means not counted', () => {
    expect(Y.town('5 Torbay Road')).toBe(''); expect(Y.town("5 Torbay Road, St. John's")).toBe("St. John's"); expect(Y.town('5 Paradise Road, NL')).toBe('');
    const c = Y.count(base({ viewings: [v('5 Torbay Road, NL', '2027-04-04'), v('6 A Road, Torbay', '2027-04-04')] }), 2027);
    expect(arr(c.towns.names)).toEqual(['Torbay']); expect(c.towns.note).toMatch(/1 home left out/);
  });
});

it('kilometres match Mileage and are never rounded up', () => {
  const t = (trip_date, distance_km) => ({ trip_date, distance_km, end_address: '1 A Road' });
  const c = Y.count(base({ trips: [t('2027-01-02', '10.60'), t('2027-01-03', 20.39), t('2027-01-04', 0), t('2026-12-31', 500)] }), 2027);
  expect(c.km.n).toBe(30); expect(c.km.rows).toHaveLength(2);
  expect(Y.count(base({ trips: [t('2027-01-02', 0.1), t('2027-01-02', 0.2), t('2027-01-02', 0.7)] }), 2027).km.n).toBe(1);
});
it('busiest month counts different homes, and a tie names both', () => {
  const vs = [v('1 A Rd', '2027-05-01'), v('1 A Rd', '2027-05-09'), v('2 A Rd', '2027-07-01'), v('3 A Rd', '2027-07-31'), v('4 A Rd', '2027-09-01'), v('5 A Rd', '2027-09-02')];
  const c = Y.count(base({ viewings: vs }), 2027);
  expect(arr(c.month.names)).toEqual(['July', 'September']); expect(c.month.n).toBe(2);
});

describe('sold and dollars', () => {
  const d = (stage, closing_date, o) => ({ client_id: 'c1', stage, closing_date, offer_amount: '300000.75', property_address: '1 A Rd', ...o });
  const deals = [d('Closed', '2027-02-02'), d('Closed', '2027-12-31'), d('Done', '2027-06-06'), d('Closed', '2026-12-31'), d('Fell Through', '2027-03-03'), d('Conditions', '2027-03-03'), d('Closed', '2027-03-03', { archived_at: 'x' }), d('Closed', null)];
  const c = Y.count(base({ deals, viewings: many(12), trips: [{ trip_date: '2027-01-01', distance_km: 900 }] }), 2027);
  it('only closed deals from that year', () => { expect(c.sold.n).toBe(3); expect(c.dollars.n).toBe(900002); expect(c.sold.note).toMatch(/1 closed deal left out/); });
  it('both are off by default, even when the numbers are good', () => {
    expect(arr(Y.start(c))).not.toContain('sold'); expect(arr(Y.start(c))).not.toContain('dollars');
    expect(V.caption(Y.start(c), c, 2027, settings, false)).not.toMatch(/\$|bought and sold/);
  });
  it('a dollar total that would give a price away cannot be used', () => {
    const few = Y.count(base({ deals: deals.slice(0, 1) }), 2027);
    expect(Y.blocked('dollars', few)).toBe(true); expect(Y.blocked('dollars', c)).toBe(false);
  });
});

describe('the cards', () => {
  const c = Y.count(base({ viewings: many(12), trips: [{ trip_date: '2027-01-01', distance_km: 1500.99 }] }), 2027);
  it('small numbers suggest another card and start off', () => {
    expect(Y.advice('towns', c)).toMatch(/small number/); expect(arr(Y.start(c))).toEqual(['cover', 'homes', 'km', 'month', 'thanks']);
    expect(Y.blocked('towns', Y.count(base(), 2027))).toBe(true);
  });
  it('4 to 6 cards', () => { expect([3, 4, 6, 7].map(n => Y.okCount(n))).toEqual([false, true, true, false]); });
  it('the number on the card is the number of records listed', () => {
    expect(V.words('homes', c, 2027).big).toBe(String(c.homes.rows.length)); expect(V.words('km', c, 2027).big).toBe('1,500');
    expect(V.words('month', c, 2027).big).toBe('August'); expect(V.words('month', c, 2027).sub).toBe('12 homes toured');
  });
  it('the caption matches the cards that are on, with nothing to prove', () => {
    const t = V.caption(['cover', 'homes', 'km', 'month'], c, 2027, settings, false);
    expect(t).toMatch(/12 homes toured and 1,500 kilometres driven\. August/); expect(t).toMatch(/eXp Realty/); expect(t).not.toMatch(/communit/);
    expect(t).not.toMatch(R.CLAIM); expect(t).not.toMatch(/[\u2013\u2014]/);
    expect(V.caption(['homes'], c, 2027, settings, true)).toMatch(/2027 SO FAR/);
  });
  it('no posting, no long dashes', () => { expect(['yearrules', 'yearreview'].map(f => readFileSync(`js/${f}.js`, 'utf8')).join('')).not.toMatch(/[\u2013\u2014]|instagram\.com|graph\.facebook/); });
});
