// viewingtime.js: when a viewing counts as finished (check-completed-viewings)
//
// Plain JavaScript, no Deno or browser APIs beyond Intl, so the edge function
// (index.ts) and the vitest tests (tests/unit/viewingtime.test.js) import this
// same file. There is no second copy to keep in step.
//
// Viewing dates and times are typed by Maxwell in Newfoundland time, but the
// edge function runs in UTC. Every wall-clock time is turned into a real
// instant through the America/St_Johns zone, which also handles the clock
// changes (UTC-3:30 in winter, UTC-2:30 in summer).
//
// The rules match Notify.checkCompletedViewings in js/notifications.js:
//   - a viewing ends at its start time plus viewing_duration (30 minutes when
//     not saved); with no start time it ends at 23:59:59 that day
//   - it counts as finished 5 minutes after it ends, or right when it ends if
//     an offer deadline is under 6 hours away (and not already passed)

export const NL_TZ = 'America/St_Johns';
export const DEFAULT_DURATION_MIN = 30;
export const BUFFER_MIN = 5;
export const URGENT_HOURS = 6;

// Offset of the zone from UTC at a given instant, in milliseconds
// (e.g. -3.5 h in winter for St. John's).
function zoneOffsetMs(instantMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instantMs));
  const get = t => Number(parts.find(p => p.type === t).value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

// "HH:MM" or "HH:MM:SS" → [h, m, s]; null when missing or not a time.
export function parseTime(t) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(t || '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]), s = Number(m[3] || 0);
  if (h > 23 || min > 59 || s > 59) return null;
  return [h, min, s];
}

// A Newfoundland wall-clock date and time → Date. null when the date is bad.
export function nlDateTime(dateStr, timeStr, timeZone = NL_TZ) {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  if (!d) return null;
  const [h, min, s] = parseTime(timeStr) || [0, 0, 0];
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h, min, s);
  // Two passes so a time near a clock change picks the offset in force then.
  let t = wall - zoneOffsetMs(wall, timeZone);
  t = wall - zoneOffsetMs(t, timeZone);
  return new Date(t);
}

// Today's date in Newfoundland as YYYY-MM-DD.
export function nlToday(now = new Date(), timeZone = NL_TZ) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

// When the viewing ends.
export function viewingEnd(v, timeZone = NL_TZ) {
  if (!v || !v.viewing_date) return null;
  if (!parseTime(v.viewing_time)) return nlDateTime(v.viewing_date, '23:59:59', timeZone);
  const start = nlDateTime(v.viewing_date, v.viewing_time, timeZone);
  if (!start) return null;
  const dur = Number(v.viewing_duration) > 0 ? Number(v.viewing_duration) : DEFAULT_DURATION_MIN;
  return new Date(start.getTime() + dur * 60000);
}

// Is an offer deadline under 6 hours away (and not passed)?
export function hasUrgentDeadline(v, now = new Date(), timeZone = NL_TZ) {
  if (!v || !v.offer_due_date) return false;
  const deadline = nlDateTime(v.offer_due_date, parseTime(v.offer_due_time) ? v.offer_due_time : '23:59', timeZone);
  if (!deadline) return false;
  const hours = (deadline.getTime() - now.getTime()) / 3600000;
  return hours > 0 && hours <= URGENT_HOURS;
}

// { due, urgent }: due = the viewing should now be marked Completed.
export function completionState(v, now = new Date(), timeZone = NL_TZ) {
  const end = viewingEnd(v, timeZone);
  if (!end) return { due: false, urgent: false };
  const urgent = hasUrgentDeadline(v, now, timeZone);
  const trigger = urgent ? end.getTime() : end.getTime() + BUFFER_MIN * 60000;
  return { due: now.getTime() > trigger, urgent };
}

// "17:00" or "17:00:00" → "5:00 PM"; '' when not a time.
export function fmtTime12(t) {
  const p = parseTime(t);
  if (!p) return '';
  const [h, m] = p;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
