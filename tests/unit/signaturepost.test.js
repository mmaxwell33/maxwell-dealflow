// tests/unit/signaturepost.test.js
//
// The Signature post rules (js/signaturepost.js). Loads the real file.
// Made-up addresses and brokerages only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ctx = {};
runInNewContext(readFileSync(new URL('../../js/signaturepost.js', import.meta.url), 'utf8') + '\n;this.S = SignaturePost;', ctx);
const S = ctx.S;
const plain = v => JSON.parse(JSON.stringify(v));

const base = {
  tpl: 'sold', kind: 'existing', address: '12 Example Street, St. John\'s, NL A1A 1A1', showAddress: true,
  area: "St. John's", listedBy: '', name: 'Maxwell Delali Midodzi', phone: '709-555-0100',
  email: 'agent@example.com', today: '2026-12-20', ix: 0,
};

describe('small helpers', () => {
  test('street only, no town, province or postal code', () => {
    expect(S.streetOnly("12 Example Street, St. John's, NL A1A 1A1")).toBe('12 Example Street');
    expect(S.streetOnly('  3  Sample   Road ')).toBe('3 Sample Road');
    expect(S.streetOnly('')).toBe('');
  });
  test('specs bar: beds, baths, square feet in that order', () => {
    expect(plain(S.specs({ beds: '3', baths: '3.5', sqft: '3170' }))).toEqual(['3 BED', '3.5 BATH', '3,170 SQ FT']);
    expect(plain(S.specs({ beds: '5', sqft: '2,208' }))).toEqual(['5 BED', '2,208 SQ FT']);
    expect(plain(S.specs({}))).toEqual([]);
  });
  test('phone printed with dots, place line in capitals', () => {
    expect(S.dotPhone('709-555-0100')).toBe('709.555.0100');
    expect(S.dotPhone('+1 (709) 555 0100')).toBe('709.555.0100');
    expect(S.dotPhone('ext 5')).toBe('ext 5');
    expect(S.placeLine("St. John's")).toBe("ST. JOHN'S, NL");
    expect(S.placeLine('')).toBe("ST. JOHN'S, NL");
    expect(S.placeLine('Paradise')).toBe('PARADISE, NL');
  });
  test('"before Christmas" only from 1 to 24 December', () => {
    expect(S.season('2026-12-01')).toBe(' before Christmas. 🎄');
    expect(S.season('2026-12-24')).toBe(' before Christmas. 🎄');
    expect(S.season('2026-12-26')).toBe('.');
    expect(S.season('2026-07-10')).toBe('.');
  });
});

describe('caption', () => {
  test('sold: his shape, street address, sign-off, no hashtags', () => {
    const c = S.caption(base);
    expect(c.startsWith('SOLD & CLOSED! 🔑')).toBe(true);
    expect(c).toContain('closing at 12 Example Street!');
    expect(c).toContain('settled in before Christmas. 🎄');
    expect(c).toContain('Maxwell Midodzi, REALTOR®\neXp Realty\n📞 709-555-0100\n📧 agent@example.com');
    expect(c).not.toContain("St. John's, NL A1A");
    expect(c).not.toContain('#');
  });
  test('Listed by line only when a brokerage is given', () => {
    expect(S.caption(base)).not.toContain('Listed by');
    expect(S.caption({ ...base, listedBy: ' Sample Realty Ltd. ' })).toContain('\n\nListed by Sample Realty Ltd.\n\n');
  });
  test('address switched off: the area instead, and never the street', () => {
    const c = S.caption({ ...base, showAddress: false });
    expect(c).toContain("closing in St. John's!");
    expect(c).not.toContain('Example Street');
  });
  test('new build and accepted offer wordings', () => {
    expect(S.caption({ ...base, kind: 'new' })).toContain('new build');
    const a = S.caption({ ...base, tpl: 'accepted' });
    expect(a.startsWith('OFFER ACCEPTED!')).toBe(true);
    expect(a).not.toContain('CLOSED');
  });
  test('another wording each time, then back round', () => {
    const w = [0, 1, 2, 3].map(ix => S.caption({ ...base, ix }));
    expect(new Set(w.slice(0, 3)).size).toBe(3);
    expect(w[3]).toBe(w[0]);
  });
  test('no client names, no price, no long dashes', () => {
    const c = S.caption({ ...base, listedBy: 'Sample Realty \u2014 Team' });
    expect(c).not.toMatch(/[\u2013\u2014]/);
    expect(c).not.toMatch(/\$\s?\d/);
  });
});
