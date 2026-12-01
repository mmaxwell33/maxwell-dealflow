// tests/unit/viewingtime.test.js
//
// Rules for when a viewing counts as finished, used by the
// check-completed-viewings edge function. Imports the real file: it is plain
// JavaScript shared by the function and these tests. Made-up sample data only.

import { describe, expect, test } from 'vitest';
import {
  parseTime, nlDateTime, nlToday, viewingEnd, hasUrgentDeadline,
  completionState, fmtTime12,
} from '../../supabase/functions/check-completed-viewings/viewingtime.js';

const iso = d => d.toISOString();

describe('parseTime', () => {
  test('reads HH:MM and HH:MM:SS (Postgres time columns)', () => {
    expect(parseTime('14:30')).toEqual([14, 30, 0]);
    expect(parseTime('14:30:15')).toEqual([14, 30, 15]);
    expect(parseTime('9:05')).toEqual([9, 5, 0]);
  });
  test('rejects missing or impossible times', () => {
    expect(parseTime(null)).toBeNull();
    expect(parseTime('')).toBeNull();
    expect(parseTime('25:00')).toBeNull();
    expect(parseTime('noon')).toBeNull();
  });
});

describe('nlDateTime: Newfoundland wall time to a real instant', () => {
  test('winter is UTC-3:30', () => {
    expect(iso(nlDateTime('2026-12-01', '14:00:00'))).toBe('2026-12-01T17:30:00.000Z');
  });
  test('summer is UTC-2:30', () => {
    expect(iso(nlDateTime('2026-07-15', '14:00'))).toBe('2026-07-15T16:30:00.000Z');
  });
  test('the old bug: a Postgres time with seconds no longer breaks the date', () => {
    expect(Number.isNaN(nlDateTime('2026-12-01', '10:00:00').getTime())).toBe(false);
  });
  test('evening in NL is already the next day in UTC', () => {
    expect(iso(nlDateTime('2026-12-01', '22:00'))).toBe('2026-12-02T01:30:00.000Z');
  });
  test('day after the spring clock change (8 Mar 2026) uses summer time', () => {
    expect(iso(nlDateTime('2026-03-09', '10:00'))).toBe('2026-03-09T12:30:00.000Z');
  });
  test('day after the fall clock change (1 Nov 2026) uses winter time', () => {
    expect(iso(nlDateTime('2026-11-02', '10:00'))).toBe('2026-11-02T13:30:00.000Z');
  });
  test('bad date gives null', () => {
    expect(nlDateTime('not a date', '10:00')).toBeNull();
  });
});

describe('nlToday', () => {
  test('9 pm NL on 1 Dec is still 1 Dec in NL (already 2 Dec in UTC)', () => {
    expect(nlToday(new Date('2026-12-02T00:30:00Z'))).toBe('2026-12-01');
  });
});

describe('viewingEnd', () => {
  test('start plus saved duration', () => {
    const v = { viewing_date: '2026-12-01', viewing_time: '14:00:00', viewing_duration: 45 };
    expect(iso(viewingEnd(v))).toBe('2026-12-01T18:15:00.000Z');
  });
  test('30 minutes when no duration is saved (same as the app)', () => {
    const v = { viewing_date: '2026-12-01', viewing_time: '14:00:00' };
    expect(iso(viewingEnd(v))).toBe('2026-12-01T18:00:00.000Z');
  });
  test('no start time: end of that day in NL', () => {
    const v = { viewing_date: '2026-12-01', viewing_time: null };
    expect(iso(viewingEnd(v))).toBe('2026-12-02T03:29:59.000Z');
  });
  test('no date: null', () => {
    expect(viewingEnd({ viewing_time: '14:00' })).toBeNull();
  });
});

describe('completionState', () => {
  const v = { viewing_date: '2026-12-01', viewing_time: '14:00:00', viewing_duration: 30 };
  // ends 14:30 NL = 18:00Z, counts as finished after 14:35 NL = 18:05Z

  test('not due before the end plus 5 minutes', () => {
    expect(completionState(v, new Date('2026-12-01T18:04:00Z'))).toEqual({ due: false, urgent: false });
  });
  test('due after the end plus 5 minutes', () => {
    expect(completionState(v, new Date('2026-12-01T18:06:00Z'))).toEqual({ due: true, urgent: false });
  });
  test('the old UTC bug: 2:10 pm NL is not mistaken for after the viewing', () => {
    // read as UTC, a 14:00 viewing would have "ended" at 14:30Z = 11:00 NL
    expect(completionState(v, new Date('2026-12-01T17:40:00Z')).due).toBe(false);
  });
  test('offers due within 6 hours: no 5 minute buffer, flagged urgent', () => {
    const u = { ...v, offer_due_date: '2026-12-01', offer_due_time: '19:00:00' };
    expect(completionState(u, new Date('2026-12-01T18:01:00Z'))).toEqual({ due: true, urgent: true });
  });
  test('deadline already passed is not urgent', () => {
    const u = { ...v, offer_due_date: '2026-12-01', offer_due_time: '13:00' };
    expect(completionState(u, new Date('2026-12-01T18:01:00Z'))).toEqual({ due: false, urgent: false });
  });
  test('deadline more than 6 hours away is not urgent', () => {
    const u = { ...v, offer_due_date: '2026-12-02', offer_due_time: '17:00' };
    expect(hasUrgentDeadline(u, new Date('2026-12-01T18:01:00Z'))).toBe(false);
  });
  test('deadline date without a time means 11:59 pm', () => {
    const u = { ...v, offer_due_date: '2026-12-01', offer_due_time: null };
    // 23:59 NL = 03:29Z next day; at 22:00Z that is 5.5 h away
    expect(hasUrgentDeadline(u, new Date('2026-12-01T22:00:00Z'))).toBe(true);
  });
  test('missing date is never due', () => {
    expect(completionState({}, new Date())).toEqual({ due: false, urgent: false });
  });
});

describe('fmtTime12', () => {
  test('formats Postgres times for the push text', () => {
    expect(fmtTime12('17:00:00')).toBe('5:00 PM');
    expect(fmtTime12('00:15')).toBe('12:15 AM');
    expect(fmtTime12(null)).toBe('');
  });
});
