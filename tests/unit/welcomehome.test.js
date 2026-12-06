// tests/unit/welcomehome.test.js
//
// Tests the pure helpers in the real js/welcomehome.js (loaded in a vm sandbox).
// All names and addresses are made up.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const src = readFileSync(new URL('../../js/welcomehome.js', import.meta.url), 'utf8');
const sandbox = {};
runInNewContext(src + '\n;this.WelcomeHome = WelcomeHome;', sandbox);
const { WelcomeHome: W } = sandbox;

describe('postalCode', () => {
  test('finds a Canadian postal code with or without the space', () => {
    expect(W.postalCode('12 Harbour View Rd, St. John\'s, NL, A1B0C3')).toBe('A1B 0C3');
    expect(W.postalCode('5 Elm St, Paradise NL A1L 2K7')).toBe('A1L 2K7');
  });
  test('blank when there is none', () => {
    expect(W.postalCode('5 Elm St, Paradise NL')).toBe('');
    expect(W.postalCode(null)).toBe('');
  });
});

describe('municipality', () => {
  test('St. John\'s gets Access St. John\'s, spelled any common way', () => {
    for (const a of ["1 Main St, St. John's, NL", '1 Main St, St Johns NL', "1 Main St,St.John's,NL"]) {
      expect(W.municipality(a)?.phone).toContain('311');
    }
  });
  test('other towns get nothing, so no wrong number is printed', () => {
    expect(W.municipality('5 Elm St, Mount Pearl, NL')).toBeNull();
  });
});

describe('firstNames', () => {
  test('one buyer, couple, and missing', () => {
    expect(W.firstNames('Jordan Avery')).toBe('Jordan');
    expect(W.firstNames('Jordan Avery', 'Sam Avery')).toBe('Jordan and Sam');
    expect(W.firstNames('', null)).toBe('there');
  });
});

describe('guideHTML', () => {
  const base = {
    clientName: 'Jordan Avery', coBuyerName: 'Sam Avery',
    address: "12 Harbour View Rd, St. John's, NL, A1B0C3", closingDate: '2026-12-09',
    info: { water: 'Basement, behind the furnace', watch: '- Gutters on the north side\n\nAttic vent', codes: '1234' },
    team: [{ role: 'Lawyer', name: 'Pat Doe', phone: '709-555-0100' }],
    docs: ['House plan.pdf'],
    agent: { name: 'Maxwell Delali Midodzi', phone: '709-555-0199', email: 'agent@example.com' },
  };

  test('fills in client, address, postal code, team, details and docs', () => {
    const h = W.guideHTML(base);
    expect(h).toContain('Jordan and Sam');
    expect(h).toContain('A1B 0C3');
    expect(h).toContain('Pat Doe');
    expect(h).toContain('Basement, behind the furnace');
    expect(h).toContain('Gutters on the north side');
    expect(h).toContain('Attic vent');
    expect(h).toContain('House plan.pdf');
    expect(h).toContain('311 or 709-754-2489');
    expect(h).toContain('eXp Realty');
  });

  test('blank details are left out', () => {
    const h = W.guideHTML({ ...base, info: {} });
    expect(h).not.toContain('Sump pump');
    expect(h).not.toContain('Things to keep an eye on');
  });

  test('client text is escaped', () => {
    const h = W.guideHTML({ ...base, info: { water: '<script>x</script>' } });
    expect(h).not.toContain('<script>x');
    expect(h).toContain('&lt;script&gt;');
  });

  test('no photo ID line and no em or en dashes in client-facing text', () => {
    const h = W.guideHTML(base).replace(/<style>[\s\S]*?<\/style>/, '');
    expect(h).not.toMatch(/photo ID/i);
    expect(h).not.toMatch(/[–—]/);
  });
});
