// tests/unit/gatherings.test.js
//
// Step 9: client get-togethers. Loads the real files (js/gatherings.js and
// daily-automation/eventrules.js). Made-up people and places only.

import { beforeAll, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { dueToday, daysTo, eventEmail, queueEventEmails } from '../../supabase/functions/daily-automation/eventrules.js';

const read = f => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
const ctx = { console, URLSearchParams };
runInNewContext(read('js/gatherings.js') + '\n;this.G = Gatherings;', ctx);
const G = ctx.G;
const plain = v => JSON.parse(JSON.stringify(v));
const TODAY = '2026-12-28';

const person = (id, o = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.com`, status: 'Active', client_type: 'buyer',
  email_consent: 'implied', consent_expires_at: '2028-01-01T12:00:00Z', event_invites_off: false, ...o });
const rowsFor = (clients, partners = [], deals = []) => G.households(clients, partners).map(h => {
  const f = G.facts(h, deals); return { h, f, d: G.decide(h, f, TODAY) };
});
const planAll = rows => plain(G.plan(rows, new Set(rows.map(r => r.h.id)), new Set()));
const tpl = { styles: () => '', signatureHTML: () => '<p>Sample Agent</p>', disclaimerHTML: () => '<p>CONFIDENTIALITY NOTICE: x</p>' };
const agent = { raw: {}, name: 'Sample Agent', phone: '(709) 555-0100' };
const ev = { id: 'ev1', title: 'Holiday dinner', starts_at: '2027-01-15T22:30:00Z', place_name: 'The Sample Room', address: "1 Example St, St. John's", note: null, plus_one: true, rsvp_by: '2027-01-08' };
const mail = (o = {}) => G.email('invite', { ev, people: ['Ava Sample'], token: 'TOK', stopToken: 'STOP', agent, tpl, ...o });

describe('one email per household', () => {
  test('a linked partner, a co-buyer and a shared address each fold into one invite', () => {
    const rows = rowsFor([person('a', { full_name: 'Ava Sample' }), person('b', { full_name: 'Ben Sample', linked_client_id: 'a' }),
      person('c', { full_name: 'Cam Test' }), person('d', { full_name: 'Dee Test', email: 'C@example.com ' }), person('e', { full_name: 'Eli Demo' })],
    [{ client_id: 'e', name: 'Fay Demo', email: 'fay@example.com' }]);
    expect(planAll(rows).map(p => [p.email, p.people])).toEqual([
      ['a@example.com', ['Ava Sample', 'Ben Sample']], ['c@example.com', ['Cam Test', 'Dee Test']], ['e@example.com', ['Eli Demo', 'Fay Demo']]]);
  });
  test('a co-buyer who is also a client is not invited twice, whichever comes first', () => {
    for (const order of [['a', 'b'], ['b', 'a']]) {
      const rows = rowsFor(order.map(id => person(id)), [{ client_id: 'a', name: 'Person b', email: 'b@example.com' }, { client_id: 'b', name: 'Person a', email: 'a@example.com' }]);
      expect(planAll(rows)).toHaveLength(1);
      expect(planAll(rows)[0].people).toHaveLength(2);
    }
    const reversed = rowsFor([person('b'), person('a')], [{ client_id: 'a', name: 'Person b', email: 'b@example.com' }]);
    expect(planAll(reversed)).toHaveLength(1);
  });
  test('every recipient is a single address, never a list, and is never repeated', () => {
    const rows = rowsFor([person('a'), person('b'), person('x', { email: 'one@example.com, two@example.com' })]);
    const to = planAll(rows).map(p => p.email);
    expect(to).toEqual(['a@example.com', 'b@example.com']);
    expect(to.every(e => !/[,;]/.test(e))).toBe(true);
  });
  test('event emails are never copied and never auto-approved', () => {
    const n = read('js/notifications.js'), x = read('js/extras.js');
    expect(n).toContain("clientId && !type.startsWith('Event ')");
    expect(n).toContain("t.startsWith('event ')");
    expect(x.match(/startsWith\('Event '\) \|\| \['Agent Update'/g)).toHaveLength(2);
    expect(read('js/gatherings.js')).not.toMatch(/send-email/);
  });
  test('an unticked partner is left off the invite', () => {
    const rows = rowsFor([person('a'), person('b', { linked_client_id: 'a' })]);
    expect(plain(G.plan(rows, new Set(['a']), new Set(['a|b'])))[0].people).toEqual(['Person a']);
  });
});

describe('who can be invited', () => {
  const one = (o, deals) => plain(rowsFor([person('a', o)], [], deals)[0].d);
  const closed = d => [{ client_id: 'a', stage: 'Closed', closing_date: d }];
  test('no email is skipped', () => { expect(one({ email: null })).toMatchObject({ ok: false, noEmail: true }); expect(planAll(rowsFor([person('a', { email: '' })]))).toEqual([]); });
  test('opted out is skipped for events, even with a deal on', () => {
    expect(one({ event_invites_off: true, email_consent: 'express' }, [{ client_id: 'a', stage: 'Accepted' }])).toMatchObject({ ok: false, tick: false });
  });
  test('the event opt-out is not used by any deal email code', () => {
    for (const f of ['js/notifications.js', 'js/extras.js', 'js/viewings.js', 'js/offers.js', 'supabase/functions/send-email/index.ts', 'supabase/functions/daily-automation/index.ts'])
      expect(read(f)).not.toContain('event_invites_off');
    expect(read('supabase/migrations/141_client_gatherings.sql')).toMatch(/approval_type LIKE 'Event %'\s+AND status IN/);
  });
  test('closed within 2 years starts ticked, the exact day included', () => {
    expect(one({}, closed('2025-06-01'))).toEqual({ ok: true, tick: true, label: '' });
    expect(one({}, closed('2024-12-28')).tick).toBe(true);
  });
  test('older than 2 years never starts ticked, and is locked without express consent', () => {
    expect(one({}, closed('2024-12-27'))).toEqual({ ok: false, tick: false, label: 'Older than 2 years' });
    expect(one({ email_consent: 'express' }, closed('2020-01-01'))).toEqual({ ok: true, tick: false, label: 'Older than 2 years' });
  });
  test('an old closing with a deal on now counts as active', () => expect(one({}, [...closed('2020-01-01'), { client_id: 'a', stage: 'Accepted' }]).tick).toBe(true));
  test('run out or missing consent is locked', () => {
    expect(one({ consent_expires_at: '2026-01-01T12:00:00Z' }).ok).toBe(false);
    expect(one({ consent_expires_at: null }).ok).toBe(false);
    expect(one({ email_consent: 'none' }, closed('2026-06-01')).ok).toBe(false);
  });
  test('filters, search and archived', () => {
    const [r] = rowsFor([person('a', { status: 'Archived', full_name: 'Ava Sample' })], [], closed('2026-06-01'));
    expect(G.matches(r, 'past', '', false)).toBe(false);
    expect(G.matches(r, 'past', 'ava', true)).toBe(true);
    expect(G.matches(r, 'seller', '', true)).toBe(false);
    expect(r.d.tick).toBe(false);
  });
});

describe('the client dropdown', () => {
  const rows = rowsFor([person('a'), person('b', { linked_client_id: 'a' }), person('c', { email_consent: 'none' }), person('d', { status: 'Archived' }), person('e', { client_type: 'seller' })], [],
    [{ client_id: 'a', stage: 'Closed', closing_date: '2026-06-01', deal_side: 'buy' }]);
  const list = (sel = [], last = []) => plain(G.choices(rows, new Set(sel), new Set(last)));
  test('a couple is one choice, and someone who cannot be invited is greyed out with the reason', () => {
    expect(list().clients).toEqual([{ id: 'a', off: false, text: 'Person a and Person b' }, { id: 'c', off: true, text: 'Person c (no email consent on file)' }, { id: 'e', off: false, text: 'Person e' }]);
    expect(list().archived.map(x => x.id)).toEqual(['d']);
  });
  test('someone already chosen is no longer offered, alone or in a group', () => {
    const l = list(['a'], ['a', 'e']);
    expect(l.clients.map(x => x.id)).toEqual(['c', 'e']);
    expect(l.groups.find(g => g.key === 'past')).toBeUndefined();
    expect(l.groups.find(g => g.key === 'last').ids).toEqual(['e']);
  });
  test('a group never adds someone locked or archived', () => {
    for (const g of list().groups) { expect(g.ids).not.toContain('c'); expect(g.ids).not.toContain('d'); }
    expect(list().groups.find(g => g.key === 'usual').ids).toEqual(['a', 'e']);
  });
});

describe('the email', () => {
  test('has the details, one button per answer, and an event-only stop link', () => {
    const m = mail();
    for (const s of ['Holiday dinner', 'Friday, January 15, 2027', 'The Sample Room', 'Open map', "?yes=TOK", '?plus=TOK', '?no=TOK', 'Stop event invites', '?stop=STOP', 'eXp Realty', '(709) 555-0100', 'A1B 3X2']) expect(m.html + m.body).toContain(s);
    expect(m.subject).toBe("You're invited: Holiday dinner");
    expect(m.html.match(/CONFIDENTIALITY NOTICE/g)).toHaveLength(1);
    expect(m.html + m.body + m.subject).not.toMatch(/[—–]/);
  });
  test('one client on their own: nothing mentions other clients, in either email', () => {
    const m = mail({ solo: true });
    expect(m.html).toContain('get together with you, and'); expect(mail({ solo: true, people: ['Ava Sample', 'Ben'] }).body).toContain('get together with you both, and');
    for (const x of [m, G.email('followup', { ev, people: ['Ava Sample'], token: 'T', stopToken: 'S', agent, tpl })]) expect(x.html + x.body).not.toMatch(/clients|numbers|join us/i);
    expect(mail().html).toContain('some of my clients');
  });
  test('naming who else is coming: first names only, never "clients"', () => {
    const m = mail({ others: ['Cam', 'Dee'] });
    expect(m.body).toContain("I'm getting together with Cam and Dee, and I'd love for you to join us.");
    expect(m.html + m.body).not.toMatch(/clients/i);
  });
  test('who is named: invited and not a no, plus the others being invited now, never the reader', () => {
    const inv = [{ id: 1, client_id: 'a', names: 'Ava Sample and Ben Demo', status: 'invited', sent_at: 'x' }, { id: 2, client_id: 'b', names: 'Cam Test', status: 'no', sent_at: 'x' },
      { id: 3, client_id: 'c', names: 'Dee Test', status: 'invited' }, { id: 4, client_id: 'd', names: 'Eli Test', status: 'invited' }];
    const list = [{ client: { id: 'n1' }, people: ['Fay New'] }, { client: { id: 'n2' }, people: ['Gus New'] }];
    expect(plain(G.othersFor(list[0], list, inv, new Set([4])))).toEqual(['Ava', 'Ben', 'Eli', 'Gus']);
  });
  test('the heads up says "invited", asks only people who have not replied, and never lists last names', () => {
    const up = o => G.email('update', { ev, people: ['Ava Sample', 'Ben Demo'], token: 'TOK', stopToken: 'STOP', agent, tpl, added: ['Fay', 'Gus'], ...o });
    const m = up();
    expect(m.subject).toBe('A quick update: Holiday dinner');
    expect(m.body).toContain("Hi Ava and Ben,\n\nJust a quick heads up, I've also invited Fay and Gus to join us on Friday, January 15.");
    expect(m.html).toContain('?yes=TOK'); expect(m.html + m.body).not.toMatch(/[—–]|clients/);
    const r = up({ replied: true });
    expect(r.html + r.body).not.toMatch(/\?(yes|no|plus)=/); expect(r.body).toContain('Nothing changes for you.'); expect(r.html).toContain('?stop=STOP');
  });
  test('a heads up goes only to people whose invite went out, who can still come and still accept invites', () => {
    const by = new Map([['a', person('a')], ['b', person('b', { event_invites_off: true })], ['c', person('c')], ['d', person('d', { email: '' })]]);
    const inv = [{ id: 1, client_id: 'a', status: 'yes', sent_at: 'x' }, { id: 2, client_id: 'b', status: 'yes', sent_at: 'x' }, { id: 3, client_id: 'c', status: 'no', sent_at: 'x' }, { id: 4, client_id: 'd', status: 'yes', sent_at: 'x' }, { id: 5, client_id: 'a', status: 'invited' }];
    expect(G.headsUpTo(inv, by, []).map(i => i.id)).toEqual([1]);
    expect(G.headsUpTo(inv, by, [{ client: { id: 'a' } }])).toHaveLength(0);
  });
  test('add to my calendar keeps the time and place', () => {
    const u = new URL(G.calUrl(ev)); expect(u.searchParams.get('dates')).toBe('20270115T223000Z/20270116T013000Z'); expect(u.searchParams.get('location')).toContain('The Sample Room');
  });
  test('a husband, wife or partner typed in joins the greeting and the headcount', () => {
    const [row] = rowsFor([person('a', { full_name: 'Ava Sample' })]);
    G.addPartner(row.h, '  Ben  Sample '); G.addPartner(row.h, 'ben sample'); G.addPartner(row.h, '');
    const [p] = plain(G.plan([row], new Set(['a']), new Set()));
    expect(p.people).toEqual(['Ava Sample', 'Ben Sample']);
    expect(mail({ people: p.people }).body).toContain('Hi Ava and Ben,');
    G.addPartner(row.h, 'Cam and Dee'); expect(row.h.members).toHaveLength(4);
    G.addPartner(row.h, 'Sandy Anderson'); expect(row.h.members.at(-1).name).toBe('Sandy Anderson');
  });
  test('no guest button when plus one is off, and a couple reads as "we"', () => {
    const m = mail({ ev: { ...ev, plus_one: false }, people: ['Ava Sample', 'Ben Sample'] });
    expect(m.html).not.toContain('plus=');
    expect(m.body).toContain('Hi Ava and Ben,');
    expect(m.body).toContain("We'll be there");
  });
  test('every link survives the click tracker, which copies href as written', () => {
    const urls = [...mail().html.matchAll(/<a\b([^>]*?)href=(["'])(https?:\/\/[^"']+)\2/gi)].map(m => m[3]);
    expect(urls).toHaveLength(5);
    for (const u of urls) expect(u).not.toContain('&amp;');
    expect(new URL(urls[0]).searchParams.get('query')).toBe("The Sample Room, 1 Example St, St. John's");
  });
  test('typed text cannot inject markup', () => expect(mail({ ev: { ...ev, note: '<img src=x>' } }).html).not.toContain('<img'));
  test('calendar file has the time and no attendee list', () => {
    const ics = G.ics(ev, agent);
    expect(ics).toContain('DTSTART:20270115T223000Z'); expect(ics).toContain('DTEND:20270116T013000Z');
    expect(ics).not.toMatch(/ATTENDEE|ORGANIZER/);
  });
});

describe('headcount', () => {
  const s = '2026-12-01T00:00:00Z';
  test('couples count as two and guests add one', () => {
    expect(plain(G.counts([{ id: 1, status: 'yes', party_size: 2, sent_at: s }, { id: 2, status: 'yes_plus_one', party_size: 1, sent_at: s }, { id: 3, status: 'yes_plus_one', party_size: 2, sent_at: s },
      { id: 4, status: 'no', party_size: 2, sent_at: s }, { id: 5, status: 'invited', party_size: 1, sent_at: s }, { id: 6, status: 'invited', party_size: 1 }])))
      .toEqual({ yes: 3, no: 1, noReply: 1, waiting: 1, guests: 2, headcount: 7 });
  });
  test('nothing yet', () => expect(G.counts([]).headcount).toBe(0));
  test('follow-ups only go to sent, unanswered, not opted out, not already queued', () => {
    const by = new Map([['a', person('a')], ['b', person('b', { event_invites_off: true })]]);
    const inv = [{ id: 1, client_id: 'a', status: 'invited', sent_at: s }, { id: 2, client_id: 'b', status: 'invited', sent_at: s }, { id: 3, client_id: 'a', status: 'yes', sent_at: s }, { id: 4, client_id: 'a', status: 'invited' }, { id: 5, client_id: 'a', status: 'invited', sent_at: s }];
    expect(G.needsNudge(inv, by, new Set([5])).map(i => i.id)).toEqual([1]);
  });
});

describe('clash check', () => {
  const at = (time, mins, label = 'x') => ({ date: '2027-01-15', time, mins, label });
  const hits = items => G.clashes('2027-01-15', '19:00', items).length;
  test('overlaps are caught, back to back is fine', () => {
    expect(hits([at('18:30', 60)])).toBe(1); expect(hits([at('21:59', 30)])).toBe(1);
    expect(hits([at('18:00', 60)])).toBe(0); expect(hits([at('22:00', 30)])).toBe(0);
  });
  test('a closing or deadline takes the whole day, other days never clash', () => {
    expect(hits([{ date: '2027-01-15', label: 'Closing day' }])).toBe(1);
    expect(hits([{ date: '2027-01-16', label: 'Closing day' }])).toBe(0);
  });
});

describe('the form', () => {
  const f = { title: 'Dinner', date: '2027-01-15', time: '19:00', place_name: 'P', address: 'A', note: '', plus_one: true, rsvp_by: '' };
  test('keeps the local date and time', () => {
    const r = G.checkForm(f, TODAY).row;
    expect(G.dateOf(r.starts_at)).toBe('2027-01-15'); expect(G.timeOf(r.starts_at)).toBe('19:00');
  });
  test('refuses gaps, past dates and a late reply date', () => {
    for (const bad of [{ title: ' ' }, { date: '2026-01-01' }, { time: '' }, { address: '' }, { rsvp_by: '2027-01-16' }]) expect(G.checkForm({ ...f, ...bad }, TODAY).error).toBeTruthy();
  });
});

describe('pasted reservations (made up)', () => {
  const cases = [
    ['Your table is booked! The Copper Kettle, 12 Sample Street, Friday January 15, 2027 at 7:00 PM, party of 10. Call 709-555-0111 or hello@example.com to change.',
      { place_name: 'The Copper Kettle', address: '12 Sample Street', date: '2027-01-15', time: '19:00' }],
    ['RESERVATION CONFIRMED\nHarbour Test Bistro\n4 Demo Road, Mount Pearl\n2027-02-06 18:30\nName: Sample',
      { place_name: 'Harbour Test Bistro', address: '4 Demo Road, Mount Pearl', date: '2027-02-06', time: '18:30' }],
    ['See you on March 3 at 6 at Example Grill. Reply to bookings@example.com', { place_name: 'Example Grill', address: '', date: '2027-03-03', time: '18:00' }],
  ];
  test.each(cases)('fills what the text says: %s', async (text, answer) => {
    let sent;
    const got = plain(await G.readReservation(text, TODAY, async t => { sent = t; return JSON.stringify(answer); }));
    expect(got).toEqual(Object.fromEntries(Object.entries(answer).filter(([, v]) => v)));
    expect(sent).not.toMatch(/@|555-0111/);
  });
  test('invented places, bad dates and broken answers are left blank', async () => {
    const run = a => G.readReservation(cases[0][0], TODAY, async () => a);
    expect(plain(await run(JSON.stringify({ place_name: 'Somewhere Else', address: '99 Other Ave', date: '2027-02-30', time: '25:00' })))).toEqual({});
    expect(plain(await run('not json'))).toEqual({});
  });
});

describe('day-before reminder and thank-you', () => {
  const inv = (o = {}) => ({ id: 'i1', status: 'yes', names: 'Ava Sample', token: 'TOK', day_before_queued_at: null, thanks_queued_at: null, ...o });
  const c = person('a', { event_stop_token: 'STOP' });
  const at = d => new Date(d + 'T11:30:00Z');
  test('Newfoundland dates, even when the event is the next day in UTC', () => {
    expect(daysTo('2027-01-16T01:00:00Z', at('2027-01-14'))).toBe(1);
  });
  test('right email on the right day, yes only, once', () => {
    expect(dueToday(ev, inv(), c, at('2027-01-14'))).toBe('Event Reminder');
    expect(dueToday(ev, inv(), c, at('2027-01-15'))).toBeNull();
    expect(dueToday(ev, inv({ status: 'yes_plus_one' }), c, at('2027-01-16'))).toBe('Event Thank You');
    expect(dueToday(ev, inv(), c, at('2027-01-19'))).toBeNull();
    expect(dueToday(ev, inv({ status: 'no' }), c, at('2027-01-16'))).toBeNull();
    expect(dueToday(ev, inv({ thanks_queued_at: 'x' }), c, at('2027-01-16'))).toBeNull();
    expect(dueToday(ev, inv(), { ...c, event_invites_off: true }, at('2027-01-14'))).toBeNull();
  });
  test('the thank-you asks for nothing, and the reminder has the address and note', () => {
    const t = eventEmail('Event Thank You', ev, inv(), c, {});
    expect(t.body).not.toMatch(/refer|review|know anyone|buy|sell|market/i);
    const r = eventEmail('Event Reminder', { ...ev, note: 'Park behind the building' }, inv(), c, {});
    expect(r.body).toContain('Park behind the building'); expect(r.body).toContain('google.com/maps'); expect(r.body).toContain('1 Example St');
    expect(t.html + r.html).not.toMatch(/&amp;query|[—–]/);
  });
  test('queues to Approvals as Pending, and a second run adds nothing', async () => {
    const rows = [inv({ clients: c })], queued = [];
    const db = { from: t => {
      if (t === 'approval_queue') return { insert: async r => { queued.push(r); return { error: null }; } };
      const q = { _patch: null, _null: null, select: () => q, gte: () => q, lte: () => q, eq: () => q, in: () => q, is: (k) => { q._null = k; return q; }, update: p => { q._patch = p; return q; },
        then: res => {
          if (t === 'client_events') return res({ data: [ev], error: null });
          if (!q._patch) return res({ data: rows, error: null });
          if (rows[0][q._null]) return res({ data: [], error: null });
          Object.assign(rows[0], q._patch); return res({ data: [{ id: 'i1' }], error: null });
        } };
      return q;
    } };
    await queueEventEmails(db, new Map(), at('2027-01-14'));
    await queueEventEmails(db, new Map(), at('2027-01-14'));
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ status: 'Pending', approval_type: 'Event Reminder', client_email: 'a@example.com', related_id: 'i1' });
  });
});
