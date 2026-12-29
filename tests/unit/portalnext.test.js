import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { mayOpen, mayUpload, isPdf, safeName } from '../../supabase/functions/portal-docs/portaldocrules.js';
const ctx = {};
runInNewContext(readFileSync('js/portalnext.js', 'utf8') + '\n;this.X = PortalNext;', ctx);
const P = ctx.X, T = '2027-03-10';
const deal = o => ({ v: 2, role: 'client', side: 'buy', stage: 'Conditions', closing_date: '2027-04-30', documents: [], ...o });

describe('what happens next: one step, one date', () => {
  it('the soonest open step comes first, closing last', () => {
    const n = P.next(deal({ financing_deadline: '2027-03-20', inspection_deadline: '2027-03-15' }), T);
    expect(n).toMatchObject({ title: 'Your home inspection', date: '2027-03-15' });
    expect(P.next(deal({ financing_deadline: '2027-03-20', inspection_deadline: '2027-03-15', inspection_done: true }), T).date).toBe('2027-03-20');
    expect(P.next(deal({ financing_deadline: '2027-03-20', financing_done: true }), T).title).toBe('Closing day');
  });
  it('a date that has passed is never called done or late', () => {
    const n = P.next(deal({ financing_deadline: '2027-03-01' }), T);
    expect(n).toMatchObject({ title: 'Confirming the financing', past: true, act: null });
    expect(P.boxHTML(deal({ financing_deadline: '2027-03-01' }), T)).not.toMatch(/late|overdue|complete/i);
  });
  it('each role reads its own step', () => {
    expect(P.next(deal({ role: 'mortgage_broker', financing_deadline: '2027-03-20' }), T)).toMatchObject({ title: 'Confirm the financing', act: 'upload' });
    expect(P.next(deal({ role: 'mortgage_broker', financing_deadline: '2027-03-20', financing_done: true }), T).title).toBe('Closing day');
    expect(P.next(deal({ role: 'inspector', inspection_deadline: '2027-03-15' }), T)).toMatchObject({ title: 'Complete the inspection', act: 'call' });
    expect(P.next(deal({ role: 'inspector', inspection_done: true }), T).title).toBe('The inspection is complete');
    expect(P.next(deal({ role: 'lawyer', financing_deadline: '2027-03-20' }), T).title).toBe('Conditions are still open');
    expect(P.next(deal({ role: 'lawyer' }), T).act).toBe(null);
    expect(P.next(deal({ role: 'lawyer', documents: [{ id: 'x' }] }), T).act).toBe('docs');
    expect(P.next(deal({ side: 'sell', financing_deadline: '2027-03-20' }), T).title).toBe("The buyer's financing");
  });
  it('finished and collapsed deals', () => {
    expect(P.next(deal({ stage: 'Closed' }), T).title).toMatch(/Welcome home/);
    expect(P.next(deal({ stage: 'Fell Through', financing_deadline: '2027-03-20' }), T).title).toMatch(/not going ahead/);
  });
  it('a new build says where the build is until closing is near', () => {
    expect(P.next(deal({}), T, 'Construction').title).toBe('Your build: construction');
    expect(P.next(deal({ closing_date: '2027-03-15' }), T, 'Possession').title).toBe('Closing day');
  });
  it('counts plain calendar days across the clock change', () => {
    expect(P.when('2027-03-15', '2027-03-13')).toBe('In 2 days');
    expect(P.when('2027-03-14', '2027-03-13')).toBe('Tomorrow');
  });
});

describe('page pieces', () => {
  it('only a lender gets an upload box, only on an open deal', () => {
    expect(P.uploadHTML(deal({ role: 'mortgage_broker' }))).toMatch(/pn-file/);
    for (const role of ['client', 'lawyer', 'inspector']) expect(P.uploadHTML(deal({ role }))).toBe('');
    expect(P.uploadHTML(deal({ role: 'mortgage_broker', stage: 'Closed' }))).toBe('');
  });
  it('no documents, no documents card', () => expect(P.docsHTML(deal({}))).toBe(''));
  it('typed text cannot become page code', () => {
    const h = P.docsHTML(deal({ documents: [{ id: 'x', doc_type: 'other', file_name: '<img onerror=1>' }] })) + P.accessHTML(deal({ role: 'inspector', access_notes: '<script>' })) + P.contactsHTML(deal({ agent_name: '<i>' }));
    expect(h).not.toMatch(/<img|<script|<i>/);
  });
  it('phone numbers survive extra words', () => {
    expect(P.tel('Ann, 709-555-0100 ext 4')).toBe('7095550100');
    expect(P.tel('+1 (709) 555-0100')).toBe('17095550100');
    expect(P.tel('ann@example.com')).toBe('');
  });
  it('no long dashes on the page', () => expect(readFileSync('js/portalnext.js', 'utf8')).not.toMatch(/[\u2013\u2014]/));
});

describe('portal-docs rules', () => {
  const s = { pipeline_id: 'a', role: 'lawyer' }, d = { pipeline_id: 'a', file_path: 'p', share_on_link: true, visible_to_roles: ['lawyer'] };
  it('opens only a document that is on, for this deal, for this role', () => {
    expect(mayOpen(s, d)).toBe(true);
    expect(mayOpen(s, { ...d, share_on_link: false })).toBe(false);
    expect(mayOpen(s, { ...d, pipeline_id: 'b' })).toBe(false);
    expect(mayOpen({ ...s, role: 'inspector' }, d)).toBe(false);
    expect(mayOpen(s, null)).toBe(false);
  });
  it('only a lender uploads, only a real PDF', () => {
    expect(mayUpload({ role: 'mortgage_broker' }, { stage: 'Conditions' })).toBe(true);
    expect(mayUpload({ role: 'client' }, { stage: 'Conditions' })).toBe(false);
    expect(mayUpload({ role: 'mortgage_broker' }, { stage: 'Closed' })).toBe(false);
    expect(isPdf(new TextEncoder().encode('%PDF-1.7'))).toBe(true);
    expect(isPdf(new TextEncoder().encode('<html>'))).toBe(false);
    expect(safeName('../../a<b>.pdf')).toBe('ab.pdf');
    expect(safeName('')).toBe('document.pdf');
  });
});
