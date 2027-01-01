import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const ctx = {};
for (const f of ['sharerules', 'sharecard', 'share']) runInNewContext(readFileSync(`js/${f}.js`, 'utf8'), ctx);
runInNewContext('this.R = ShareRules; this.C = ShareCard; this.S = Share;', ctx);
const { R, C, S } = ctx, T = '2027-03-10';
const settings = { name: 'Sam Sample', phone: '709-555-0100', email: 'sam@example.com', brokerage: 'eXp Realty' };
const deal = o => ({ id: 'd', client_name: 'Ava Quill and Ben Quill', offer_amount: 412345, property_address: "12 Sample Street, St. John's, NL", stage: 'Conditions', deal_side: 'buy', acceptance_date: '2027-03-05', ...o });
const post = o => { const c = { type: 'accepted', settings, city: "St. John's", mls: '1234567', brokerage: 'Harbour Homes', brokeragePhone: '709-555-0199', real: 'They waited for the right one.', yesDate: '2027-03-09', yesHow: 'Email', today: T, hasPhoto: true, fromDeal: true, stage: 'Conditions', open: true, side: 'buy', ...o }; return { ...c, caption: o?.caption ?? S.caption(c) }; };
const ALL = { photo_ok: true, listing_ok: true, closed_self: true };
const failing = (c, t = ALL) => Array.from(R.check(c, t)).filter(i => !i.done).map(i => i.id);

describe('save stays off until every check is done', () => {
  it('a finished post is ready', () => { expect(failing(post())).toEqual([]); expect(R.ready(R.check(post(), ALL))).toBe(true); });
  it('any one thing missing keeps it off', () => {
    const cases = { photo: { hasPhoto: false }, mls: { mls: '' }, listing: { brokeragePhone: '' }, yes: { yesHow: '' }, blank: { real: '' } };
    for (const [id, o] of Object.entries(cases)) expect(failing(post(o))).toEqual([id]);
    for (const id of ['photo_ok', 'listing_ok']) expect(failing(post(), { ...ALL, [id]: false })).toEqual([id]);
    expect(failing(post({ yesDate: '2027-03-11' }))).toEqual(['yes']);
    expect(failing(post({ caption: 'Nice.' }))).toEqual(['brokerage', 'mls', 'listing']);
    expect(R.ready([])).toBe(false);
  });
  it('his own listing does not need another brokerage', () => {
    const c = post({ mine: true, brokerage: '', brokeragePhone: '' });
    expect(failing(c, { photo_ok: true })).toEqual([]);
    expect(c.caption).not.toMatch(/Listed by/);
  });
  it('a home that was not on MLS needs no number', () => expect(failing(post({ noMls: true, mls: '', brokerage: '' }))).toEqual([]));
  it('a tick cannot override something DealFlow can see is missing', () => expect(failing(post({ mls: '' }), { ...ALL, mls: true })).toEqual(['mls']));
});

describe('never Sold while conditions are open', () => {
  it('sold in an accepted caption blocks the save', () => {
    expect(failing(post({ caption: post().caption + '\nJust SOLD!' }))).toEqual(['honest']);
    expect(post().caption).not.toMatch(R.SOLD);
    expect(C.TITLES.accepted.join(' ')).not.toMatch(/sold/i);
  });
  it('a closed post is blocked until the deal is closed', () => {
    expect(failing(post({ type: 'closed' }))).toEqual(['closed']);
    expect(failing(post({ type: 'closed', stage: 'Closed', open: false }))).toEqual([]);
    expect(failing(post({ type: 'closed', fromDeal: false }), { photo_ok: true, listing_ok: true })).toEqual(['closed_self']);
  });
});

describe('claims', () => {
  it('asks for proof, and a source settles it', () => {
    for (const w of ['#1 agent', 'the top team', 'Best street', 'most homes']) expect(failing(post({ caption: post().caption + '\n' + w }))).toEqual(['claim']);
    expect(failing(post({ caption: post().caption + '\nTop 10 in 2026.\nSource: eXp Realty awards list' }))).toEqual([]);
    expect(failing(post({ caption: post().caption + '\nStop by, almost there, #10' }))).toEqual([]);
  });
});

describe('client name and price never appear unless typed', () => {
  const sec = S.secrets(deal());
  it('every suggested caption is clean, short on emojis, with no lists or long dashes', () => {
    for (const type of ['accepted', 'closed', 'listed', 'thanks']) for (const side of ['buy', 'sell']) for (const ix of [0, 1]) {
      const t = post({ type, side, ix, real: '', address: deal().property_address }).caption;
      expect(Array.from(S.leaks(t, sec))).toEqual([]);
      expect(t).not.toMatch(/[\u2013\u2014]|^\s*[-*•]/m);
      expect(t).not.toMatch(/12 Sample/);
      expect((t.replace(/®/g, '').match(/\p{Extended_Pictographic}/gu) || []).length).toBeLessThanOrEqual(3);
      expect(t).not.toMatch(R.CLAIM);
    }
  });
  it('the picture never carries them, but it does carry the MLS number', () => {
    const w = JSON.stringify(C.words({ type: 'accepted', address: deal().property_address, city: "St. John's", beds: 3, baths: 2, sqft: '1800', mls: '1234567', settings }));
    expect(w).not.toMatch(/Quill|412/);
    expect(w).toContain('MLS® #1234567');
    expect(w).toMatch(/12 Sample Street/); expect(w).toMatch(/1,800 SQ FT/);
  });
  it('the caption writer is not sent them, even from what he typed', () => {
    const p = S.prompt(post({ real: 'Ava and Ben Quill got it for $412,345', settings: { ...settings, caption_rules: 'Never mention Quill' } }), sec);
    expect(JSON.stringify(p)).not.toMatch(/Ava|Quill|412/);
  });
  it('what comes back is refused if it breaks a rule', () => {
    const go = (headline, line, o) => S.accept(JSON.stringify({ headline, lines: [line] }), post({ address: deal().property_address, ...o }), sec);
    expect(go('OFFER ACCEPTED!', 'So happy for them.')).toBe('OFFER ACCEPTED!\n\nSo happy for them.');
    for (const bad of ['Congrats Ava!', 'Got it for $400,000', 'Only 412,345', 'SOLD in a day', 'The best clients', 'Financing is done', 'See 12 Sample Street']) expect(go('YES!', bad)).toBe('');
    expect(S.accept('not json', post(), sec)).toBe('');
    expect(go('NEWS', 'Good things \u2014 finally')).not.toMatch(/\u2014/);
  });
  it('a word that only contains a name is fine', () => expect(Array.from(S.leaks('Available now', S.secrets({ client_name: 'Ava Quill' })))).toEqual([]));
});

describe('the quiet line on a deal', () => {
  it('shows after Accepted and after Closed, once each', () => {
    expect(S.waiting(deal(), [], T)).toBe('accepted');
    expect(S.waiting(deal(), [{ pipeline_id: 'd', post_type: 'accepted', status: 'saved' }], T)).toBe(null);
    expect(S.waiting(deal(), [{ pipeline_id: 'd', post_type: 'accepted', status: 'draft' }], T)).toBe('accepted');
    expect(S.waiting(deal({ stage: 'Closed', closing_date: '2027-03-09' }), [{ pipeline_id: 'd', post_type: 'accepted', status: 'saved' }], T)).toBe('closed');
  });
  it('not for old, archived or collapsed deals', () => {
    expect(S.waiting(deal({ acceptance_date: '2026-12-01' }), [], T)).toBe(null);
    expect(S.waiting(deal({ archived_at: 'x' }), [], T)).toBe(null);
    expect(S.waiting(deal({ stage: 'Fell Through' }), [], T)).toBe(null);
  });
  it('My listing only when he is the listing agent', () => {
    expect(Array.from(S.typesFor(deal()))).not.toContain('listed');
    expect(Array.from(S.typesFor(deal({ deal_side: 'sell' })))).toContain('listed');
  });
});

it('the suggested line is counted from real viewings, never rounded up', () => {
  const v = n => Array.from({ length: n }, () => ({ viewing_status: 'Completed' }));
  expect(S.suggestion(deal(), [...v(7), { viewing_status: 'Cancelled' }])).toMatch(/looked at 7 homes/);
  expect(S.suggestion(deal(), v(2))).toBe('');
  expect(S.suggestion(deal({ deal_side: 'sell' }), v(9))).toBe('');
});
it('a photo always covers its space at any position and zoom', () => {
  for (const [w, h] of [[4000, 3000], [900, 1600]]) for (const s of ['post', 'story']) for (const f of [0, .5, 1]) for (const z of [1, 2]) {
    const H = C.photoH(s), b = C.coverBox(w, h, 1080, H, z, f, f);
    expect(b.x).toBeLessThanOrEqual(0.01); expect(b.y).toBeLessThanOrEqual(0.01);
    expect(b.x + b.dw).toBeGreaterThanOrEqual(1079.99); expect(b.y + b.dh).toBeGreaterThanOrEqual(H - .01);
  }
});
it('no posting to social media, fonts present, plain dashes', () => {
  const src = ['share', 'sharerules', 'sharecard'].map(f => readFileSync(`js/${f}.js`, 'utf8')).join('');
  expect(src).not.toMatch(/graph\.facebook|instagram\.com|[\u2013\u2014]/);
  for (const [, , f] of C.FONTS) expect(existsSync(`fonts/${f}.woff2`)).toBe(true);
});

describe('saving on a phone', () => {
  const phone = share => { const c = { matchMedia: () => ({ matches: true }), navigator: { canShare: () => true, share } }; for (const f of ['sharerules', 'sharecard', 'share']) runInNewContext(readFileSync(`js/${f}.js`, 'utf8'), c); return runInNewContext('Share', c); };
  const no = name => async () => { throw Object.assign(new Error(name), { name }); };
  it('uses the share sheet, and never says saved when it was not', async () => {
    expect(await phone(async () => {}).deliver([])).toBe('sheet');
    expect(await phone(no('AbortError')).deliver([])).toBe('cancelled');
    expect(await phone(no('NotAllowedError')).deliver([])).toBe('again');
    await expect(phone(no('DataError')).deliver([])).rejects.toThrow();
  });
});
