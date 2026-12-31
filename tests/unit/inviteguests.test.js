// tests/unit/inviteguests.test.js
// Inviting someone who is not on the client list. Made-up people only.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = f => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
const ctx = { console };
runInNewContext(read('js/gatherings.js') + read('js/inviteguests.js') + '\n;this.G = Gatherings; this.I = InviteGuests;', ctx);
const { G, I } = ctx;
const person = (id, o = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.com`, status: 'Active', email_consent: 'implied', consent_expires_at: '2028-01-01T12:00:00Z', ...o });
const rowsFor = cl => G.households(cl, []).map(h => { const f = G.facts(h, []); return { h, f, d: G.decide(h, f, '2026-12-29') }; });
const add = (f, cl = [person('a')]) => I.check({ name: 'Nia Sample', email: 'nia@example.com', ok: true, ...f }, rowsFor(cl), cl);

describe('someone new', () => {
  test('needs a name, a real email and the tick', () => {
    for (const bad of [{ name: ' ' }, { email: 'nope' }, { email: 'a@example.com, b@example.com' }, { ok: false }]) expect(add(bad).error).toBeTruthy();
  });
  test('gets their own invite with their own name', () => {
    const { row } = add({});
    expect(JSON.parse(JSON.stringify(G.plan([row], new Set([row.h.id]), new Set())))).toMatchObject([{ email: 'nia@example.com', people: ['Nia Sample'] }]);
  });
  test('is saved as a guest with no consent, so a Broadcast never reaches them', () => {
    expect(I.record(add({}).row.h.client, 'AG', 'now')).toMatchObject({ agent_id: 'AG', full_name: 'Nia Sample', is_guest: true, email_consent: 'none' });
  });
});

describe('two new people with one email address', () => {
  test('both are named on the one invite, and the same name twice changes nothing', () => {
    const first = add({}).row, again = n => I.check({ name: n, email: 'NIA@example.com', ok: true }, [first], []);
    expect(again('Omar Sample')).toMatchObject({ join: 'Omar Sample' }); expect(again('nia sample').join).toBeUndefined();
    G.addPartner(first.h, 'Omar Sample');
    expect(JSON.parse(JSON.stringify(G.plan([first], new Set([first.h.id]), new Set()).map(p => p.people)))).toEqual([['Nia Sample', 'Omar Sample']]);
  });
});

describe('an email already on the list', () => {
  test('ticks that client instead of making a second record', () => {
    const r = add({ email: ' A@Example.com ', ok: false });
    expect(r.row.h.id).toBe('a'); expect(r.unlock).toBe(false); expect(r.say).toContain('Person a');
  });
  test('a partner with their own email brings up the couple', () => {
    expect(add({ email: 'b@example.com' }, [person('a'), person('b', { linked_client_id: 'a' })]).row.h.id).toBe('a');
  });
  test('no consent on file needs the tick', () => {
    const cl = [person('a', { email_consent: 'none' })];
    expect(add({ email: 'a@example.com', ok: false }, cl).error).toBeTruthy();
    expect(add({ email: 'a@example.com' }, cl).unlock).toBe(true);
  });
  test('someone who stopped event invites stays blocked, even with the tick', () => {
    expect(add({ email: 'a@example.com' }, [person('a', { event_invites_off: true })]).error).toContain('asked not to');
  });
});
