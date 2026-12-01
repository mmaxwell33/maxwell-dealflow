// tests/unit/today.test.js
//
// The Today screen rules (js/today.js). Loads the real file. Made-up data only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ctx = {};
runInNewContext(readFileSync(new URL('../../js/today.js', import.meta.url), 'utf8') + '\n;this.T = Today;', ctx);
const T = ctx.T;
const plain = v => JSON.parse(JSON.stringify(v));
const today = '2026-12-01'; // a Tuesday

describe('dates', () => {
  test('rolling 7-day window, today included', () => {
    expect(T.inWindow('2026-12-01', today)).toBe(true);
    expect(T.inWindow('2026-12-07', today)).toBe(true);
    expect(T.inWindow('2026-12-08', today)).toBe(false);
    expect(T.inWindow('2026-11-30', today)).toBe(false);
    expect(T.inWindow('2026-12-03T00:00:00+00:00', today)).toBe(true);
  });
  test('labels', () => {
    expect(T.dayLabel('2026-12-01', today)).toBe('Today');
    expect(T.dayLabel('2026-12-02', today)).toBe('Tomorrow');
    expect(T.dayLabel('2026-12-03', today)).toBe('Thu 3 Dec');
    expect(T.time12('17:30:00')).toBe('5:30 PM');
    expect(T.time12('')).toBe('');
  });
  test('ymd is the local date', () => {
    expect(T.ymd(new Date(2026, 11, 1, 23, 50))).toBe('2026-12-01');
  });
});

describe('deal deadlines', () => {
  const deal = (over) => ({ id: 'd1', client_name: '[Buyer Name]', property_address: '12 Example St', stage: 'Conditions', ...over });

  test('every kind in the window, sorted by date', () => {
    const items = plain(T.dealDeadlines([deal({
      financing_date: '2026-12-04', inspection_date: '2026-12-02', sale_condition_date: '2026-12-05',
      deposit_due_date: '2026-12-01T12:00:00+00:00', walkthrough_date: '2026-12-07', closing_date: '2026-12-07',
    })], today));
    expect(items.map(i => [i.date, i.label])).toEqual([
      ['2026-12-01', 'Deposit due'], ['2026-12-02', 'Inspection condition'], ['2026-12-04', 'Financing condition'],
      ['2026-12-05', 'Sale of their home'], ['2026-12-07', 'Closing'], ['2026-12-07', 'Walk-through']]);
  });
  test('cleared, skipped and paid ones are left out; blocked still shows', () => {
    const items = plain(T.dealDeadlines([deal({
      financing_date: '2026-12-02', financing_status: 'blocked',
      inspection_date: '2026-12-02', inspection_status: 'cleared',
      deposit_due_date: '2026-12-03', deposit_paid: true,
      walkthrough_date: '2026-12-04', walkthrough_skipped: true,
      sale_condition_date: '2026-12-05', sale_status: 'cleared',
    })], today));
    expect(items.map(i => i.label)).toEqual(['Financing condition']);
  });
  test('falls back to the *_deadline copy', () => {
    expect(plain(T.dealDeadlines([deal({ financing_deadline: '2026-12-03' })], today))[0].label).toBe('Financing condition');
  });
  test('closed, fallen-through and archived deals are left out', () => {
    const list = [deal({ stage: 'Closed', closing_date: today }), deal({ stage: 'Fell Through', closing_date: today }), deal({ archived_at: '2026-11-01', closing_date: today })];
    expect(T.dealDeadlines(list, today)).toHaveLength(0);
  });
});

describe('offer response times', () => {
  test('seller response due and irrevocable, open offers only', () => {
    const due = new Date(2026, 11, 2, 17, 0).toISOString();
    const items = plain(T.offerTimes([
      { id: 'o1', status: 'Submitted', client_name: 'A', seller_response_due: due, offer_terms: { irrevocable_date: '2026-12-03', irrevocable_time: '18:00' } },
      { id: 'o2', status: 'Accepted', client_name: 'B', offer_terms: { irrevocable_date: '2026-12-03' } },
      { id: 'o3', status: 'Submitted', client_name: 'C', offer_terms: { irrevocable_date: '2026-12-20' } },
    ], today));
    expect(items.map(i => [i.date, i.label, i.time, i.who])).toEqual([
      ['2026-12-02', 'Seller response due', '5:00 PM', 'A'],
      ['2026-12-03', 'Offer irrevocable until', '6:00 PM', 'A']]);
  });
});

describe('home anniversaries', () => {
  test('one year or more, in the next 7 days, labelled with years', () => {
    const items = plain(T.anniversaries([
      { id: 'a', client_name: 'Jane', closing_date: '2024-12-03' },
      { id: 'b', client_name: 'Tom', closing_date: '2025-12-07' },
      { id: 'c', client_name: 'New', closing_date: '2026-12-02' },
      { id: 'd', client_name: 'Later', closing_date: '2023-12-20' },
    ], today));
    expect(items.map(i => [i.who, i.date, i.years])).toEqual([['Jane', '2026-12-03', 2], ['Tom', '2026-12-07', 1]]);
  });
  test('across the new year', () => {
    const items = plain(T.anniversaries([{ id: 'a', client_name: 'Jane', closing_date: '2025-01-02' }], '2026-12-29'));
    expect(items).toEqual([{ date: '2027-01-02', years: 2, dealId: 'a', who: 'Jane', address: '' }]);
  });
  test('29 February is remembered on 28 February in other years', () => {
    expect(plain(T.anniversaries([{ id: 'a', closing_date: '2024-02-29' }], '2027-02-25'))[0]).toMatchObject({ date: '2027-02-28', years: 3 });
    expect(plain(T.anniversaries([{ id: 'a', closing_date: '2024-02-29' }], '2028-02-25'))[0]).toMatchObject({ date: '2028-02-29', years: 4 });
  });
});

describe('emails to answer', () => {
  const known = ['client@example.com', 'Lawyer@Example.com'];
  test('known senders only, unanswered in the thread, newest first', () => {
    const received = [
      { id: 1, sender_email: 'client@example.com', sender_name: 'Client', subject: 'Question', gmail_thread_id: 't1', gmail_internal_date: '2026-11-30T10:00:00Z' },
      { id: 2, sender_email: 'news@shop.example', subject: 'Sale!', gmail_thread_id: 't2', gmail_internal_date: '2026-11-30T11:00:00Z' },
      { id: 3, sender_email: 'lawyer@example.com', sender_name: 'Lawyer', subject: 'Docs', gmail_thread_id: 't3', gmail_internal_date: '2026-11-29T09:00:00Z' },
      { id: 4, sender_email: 'client@example.com', subject: 'Answered', gmail_thread_id: 't4', gmail_internal_date: '2026-11-28T09:00:00Z' },
    ];
    const sent = [{ gmail_thread_id: 't4', gmail_internal_date: '2026-11-28T12:00:00Z' }];
    expect(plain(T.needsReply(received, sent, known)).map(r => r.subject)).toEqual(['Question', 'Docs']);
  });
  test('a reply BEFORE their latest message does not count', () => {
    const received = [{ id: 1, sender_email: 'client@example.com', subject: 'Follow-up', gmail_thread_id: 't1', gmail_internal_date: '2026-11-30T10:00:00Z' }];
    const sent = [{ gmail_thread_id: 't1', gmail_internal_date: '2026-11-29T10:00:00Z' }];
    expect(T.needsReply(received, sent, known)).toHaveLength(1);
  });
  test('one line per thread', () => {
    const received = [
      { id: 1, sender_email: 'client@example.com', subject: 'Re: A', gmail_thread_id: 't1', gmail_internal_date: '2026-11-30T10:00:00Z' },
      { id: 2, sender_email: 'client@example.com', subject: 'A', gmail_thread_id: 't1', gmail_internal_date: '2026-11-29T10:00:00Z' },
    ];
    expect(plain(T.needsReply(received, [], known)).map(r => r.subject)).toEqual(['Re: A']);
  });
});

describe('agenda', () => {
  test('viewings, showings and appointments by time; cancelled left out; no time last', () => {
    const items = plain(T.agenda(
      [{ viewing_time: '14:00:00', property_address: '12 Example St', clients: { full_name: 'Jane' } },
       { viewing_time: '09:00:00', property_address: 'X', viewing_status: 'Cancelled' }],
      [{ showing_time: '10:30', showing_agent: 'An Agent', brokerage: 'Sample Realty' }],
      [{ meeting_time: null, kind: 'appointment', location: 'Coffee shop', client_name: 'Tom' }]));
    expect(items.map(i => [i.time, i.kind])).toEqual([['10:30', 'Showing on your listing'], ['14:00:00', 'Viewing'], ['', 'Appointment']]);
  });
});
