// js/dealyear.js
// Which calendar year a deal counts in, and the year buttons on Pipeline and
// Commissions. January to December, by closing date. The eXp cap is NOT this:
// it runs from Maxwell's anniversary (May 1) and lives in Commission.capYearFor.
//
// The pick is never saved. Every visit opens on the year it is today, so the
// screens move to a new year by themselves each January 1.

const DealYear = {
  picked: null,                       // null = this year, 'all', or 2026, 2025...
  now() { return new Date().getFullYear(); },
  year() { return DealYear.picked || DealYear.now(); },
  of(date) { const m = /^(\d{4})-\d{2}/.exec(String(date || '')); return m ? +m[1] : null; },

  // Money counts in the year a deal closes. One still open past its date, or
  // with no date yet, can only close from now on, so it is never in a past year.
  commission(c, now = DealYear.now()) {
    const y = DealYear.of(c.close_date), open = !['Paid', 'Closed', 'Archived'].includes(c.status);
    return open ? Math.max(y || now, now) : y || DealYear.of(c.created_at) || now;
  },
  // An open deal is always in this year's pipeline, even one that closes in a
  // later year: it must never drop out of sight. A collapsed deal planned for a
  // later year stays in this one.
  pipeline(d, now = DealYear.now()) {
    if (!['Closed', 'Done', 'Fell Through', 'Withdrawn'].includes(d.stage)) return now;
    const y = DealYear.of(d.closing_date) || DealYear.of(d.acceptance_date) || DealYear.of(d.created_at) || now;
    return d.stage === 'Closed' || d.stage === 'Done' ? y : Math.min(y, now);
  },
  only(list, yearOf) { const y = DealYear.year(); return y === 'all' ? list || [] : (list || []).filter(x => yearOf(x) === y); },

  bar(list, yearOf) {
    const years = [...new Set([DealYear.now(), ...(DealYear.picked && DealYear.picked !== 'all' ? [DealYear.picked] : []), ...(list || []).map(x => yearOf(x))])].sort((a, b) => b - a), on = DealYear.year();
    const chip = (v, label) => `<button type="button" class="cl-chip" aria-pressed="${v === on}" onclick="DealYear.pick(${v === 'all' ? "'all'" : v})">${label}</button>`;
    return `<div class="pl-filter-row" role="group" aria-label="Year">${years.map(y => chip(y, y)).join('')}${chip('all', 'All years')}</div>`;
  },
  pick(y) {
    DealYear.picked = y === DealYear.now() ? null : y;
    if (typeof Pipeline !== 'undefined' && Pipeline.all?.length) Pipeline.render(Pipeline.all);
    if (typeof Commission !== 'undefined' && Commission.all?.length) { Commission.renderSummary(Commission.all); Commission.render(Commission.all); }
  },
};

if (typeof window !== 'undefined') window.DealYear = DealYear;
