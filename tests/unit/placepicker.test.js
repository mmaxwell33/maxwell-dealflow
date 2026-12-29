import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const ctx = {};
runInNewContext(readFileSync('js/placepicker.js', 'utf8') + '\n;this.X = PlacePicker;', ctx);
const P = ctx.X, rows = JSON.parse(readFileSync('js/restaurants-nl.json', 'utf8'));

describe('event type', () => {
  it('a listed type hides the name box, anything else shows it', () => {
    expect(P.typeHTML('Holiday dinner')).toMatch(/id="gt-title"[^>]*display:none/);
    expect(P.typeHTML('Curling night')).not.toMatch(/display:none/);
    expect(P.typeHTML('Curling night')).toMatch(/value="" selected/);
    expect(P.typeHTML('"><img>')).not.toMatch(/<img/);
  });
});

describe('restaurants', () => {
  it("St. John's comes first, then the other towns by name", () => {
    const t = Array.from(P.towns(rows), x => x.t);
    expect(t[0]).toBe("St. John's");
    expect(t.slice(1)).toEqual([...t.slice(1)].sort((a, b) => a.localeCompare(b)));
    expect(Array.from(P.towns(rows)).reduce((n, x) => n + x.n, 0)).toBe(rows.length);
  });
  it('the list is well formed: no repeats, no coffee chains, no long dashes', () => {
    expect(rows.length).toBeGreaterThan(400);
    expect(new Set(rows.map(r => r.join('|'))).size).toBe(rows.length);
    for (const [name, town, addr] of rows) {
      expect(name && town).toBeTruthy();
      expect(name).not.toMatch(/tim horton|starbucks/i);
      if (addr) expect(addr).toMatch(/^\S*\d\S*.* .+, .+, NL$/);
    }
    expect(JSON.stringify(rows)).not.toMatch(/[\u2013\u2014]/);
  });
  it('hand edits are applied: added places are listed, closed ones are gone', () => {
    const edits = JSON.parse(readFileSync('scripts/restaurant-edits.json', 'utf8'));
    for (const a of edits.add) expect(rows.filter(r => r.join('|') === a.join('|'))).toHaveLength(1);
    for (const [n, t] of edits.closed) expect(rows.some(r => r[0] === n && r[1] === t)).toBe(false);
  });
  it('the label shows the street when it is known', () => {
    expect(P.label(['Sample Grill', 'Gander', '1 Main Street, Gander, NL'])).toBe('Sample Grill, 1 Main Street');
    expect(P.label(['Sample Grill', 'Gander', ''])).toBe('Sample Grill');
  });
});
