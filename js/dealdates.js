// js/dealdates.js
// One rule for suggested deal dates, plus the offer_terms shape (Smart Offer
// Builder, Step 2). Used by the acceptance modal (Pipeline.askAcceptanceDetails)
// and the deal checklist (DealChecklist.tasks); the offer form joins in Step 3.
//
// Suggested dates, counted from the acceptance date:
//   inspection   acceptance + inspection days            (default 7)
//   financing    acceptance + financing days             (default 10)
//   closing      acceptance + 21 days with no inspection, 28 with one;
//                a new build uses the builder's completion date
//   walk-through closing day
// A suggested date on a weekend or holiday moves to the next business day,
// with a plain note. A date Maxwell typed (closing_date in the terms, or any
// field he edits) is never moved: his edits always win.
//
// Holidays: NL's six statutory holidays plus the days banks and most law
// offices close (a closing cannot fund then): New Year's Day, Good Friday,
// Victoria Day, Memorial Day (July 1), Labour Day, Thanksgiving, Remembrance
// Day, Christmas Day, Boxing Day. One that lands on a weekend is also observed
// on the next free weekday.
//
// Dates are plain 'YYYY-MM-DD' calendar strings throughout, never UTC instants.
// The pure part (everything above the UI section) is unit tested in
// tests/unit/dealdates.test.js, which loads this exact file.

const DealDates = {
  DEFAULTS: {
    inspection_days: 7,
    financing_days: 10,
    closing_days_no_inspection: 21,
    closing_days_with_inspection: 28,
  },

  // ── Calendar helpers ──────────────────────────────────────────────────────
  ymd(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    // Reject impossible dates like 2026-02-31
    return d.getUTCMonth() === +m[2] - 1 ? `${m[1]}-${m[2]}-${m[3]}` : null;
  },

  addDays(base, n) {
    const s = DealDates.ymd(base);
    if (!s) return null;
    const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n));
    return d.toISOString().slice(0, 10);
  },

  // 0 = Sunday ... 6 = Saturday, from the calendar date itself
  weekday(s) {
    return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay();
  },

  // 'Sat 12 Dec'
  fmtShort(s) {
    const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)));
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
    const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${wd} ${d.getUTCDate()} ${mo}`;
  },

  // Today on this device as 'YYYY-MM-DD' (local, not UTC)
  today(now = new Date()) {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  },

  // Easter Sunday (Gregorian, anonymous algorithm) as 'YYYY-MM-DD'
  easter(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  },

  // nth weekday (0=Sun..6=Sat) of a month, e.g. first Monday of September
  _nthWeekday(year, month, wd, n) {
    const first = `${year}-${String(month).padStart(2, '0')}-01`;
    const offset = (wd - DealDates.weekday(first) + 7) % 7;
    return DealDates.addDays(first, offset + 7 * (n - 1));
  },

  _holidayCache: {},

  // { 'YYYY-MM-DD': 'Holiday name' } for a year, observed days included
  holidays(year) {
    if (DealDates._holidayCache[year]) return DealDates._holidayCache[year];
    const fixed = [
      [`${year}-01-01`, "New Year's Day"],
      [`${year}-07-01`, 'Memorial Day'],
      [`${year}-11-11`, 'Remembrance Day'],
      [`${year}-12-25`, 'Christmas Day'],
      [`${year}-12-26`, 'Boxing Day'],
    ];
    // Victoria Day: the Monday before 25 May
    const may24 = `${year}-05-24`;
    const victoria = DealDates.addDays(may24, -((DealDates.weekday(may24) + 6) % 7));
    const moving = [
      [DealDates.addDays(DealDates.easter(year), -2), 'Good Friday'],
      [victoria, 'Victoria Day'],
      [DealDates._nthWeekday(year, 9, 1, 1), 'Labour Day'],
      [DealDates._nthWeekday(year, 10, 1, 2), 'Thanksgiving'],
    ];
    const map = {};
    for (const [d, n] of [...fixed, ...moving]) map[d] = n;
    // Weekend holidays are also observed on the next free weekday, in date
    // order, so Christmas on Saturday is Monday and Boxing Day Tuesday.
    for (const [d, n] of fixed) {
      if (DealDates.weekday(d) % 6 !== 0) continue;
      let o = DealDates.addDays(d, 1);
      while (DealDates.weekday(o) % 6 === 0 || map[o]) o = DealDates.addDays(o, 1);
      map[o] = `${n}, observed`;
    }
    DealDates._holidayCache[year] = map;
    return map;
  },

  // Why a day is not a business day ('weekend' or the holiday name), or null
  closedReason(s) {
    const d = DealDates.ymd(s);
    if (!d) return null;
    if (DealDates.weekday(d) % 6 === 0) return 'weekend';
    return DealDates.holidays(+d.slice(0, 4))[d] || null;
  },

  // A suggested date moved to the next business day: { date, moved, note }
  nextBusinessDay(s) {
    const start = DealDates.ymd(s);
    if (!start) return { date: null, moved: false, note: '' };
    const reason = DealDates.closedReason(start);
    if (!reason) return { date: start, moved: false, note: '' };
    let d = start;
    while (DealDates.closedReason(d)) d = DealDates.addDays(d, 1);
    return { date: d, moved: true, note: `Moved from ${DealDates.fmtShort(start)} (${reason})` };
  },

  // A date Maxwell chose is kept, with a warning if it is a closed day
  _kept(s, label) {
    const d = DealDates.ymd(s);
    const reason = d && DealDates.closedReason(d);
    return { date: d, moved: false, note: reason ? `${label}${label ? ', ' : ''}falls on a ${reason === 'weekend' ? 'weekend' : reason}` : label };
  },

  // ── Defaults ──────────────────────────────────────────────────────────────
  // Merge an agent's saved numbers (agents.deal_date_defaults) over the
  // built-in ones. Anything missing or out of range falls back.
  normDefaults(raw) {
    const out = { ...DealDates.DEFAULTS };
    const src = raw && typeof raw === 'object' ? raw : {};
    for (const k of Object.keys(out)) {
      const n = Number(src[k]);
      if (src[k] != null && src[k] !== '' && Number.isInteger(n) && n >= 1 && n <= 180) out[k] = n;
    }
    return out;
  },

  defaultsFor(agent) {
    return DealDates.normDefaults(agent && agent.deal_date_defaults);
  },

  // ── offer_terms shape ─────────────────────────────────────────────────────
  // Keeps only the known fields, with the right types. Yes/no answers stay
  // missing when unanswered (not false), so "not asked" never reads as "no".
  cleanTerms(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    const bool = v => (v === true || v === 'true' || v === 'yes' || v === 1 || v === '1') ? true
      : (v === false || v === 'false' || v === 'no' || v === 0 || v === '0') ? false : undefined;
    const int = (v, lo, hi) => { const n = Number(v); return (v !== '' && v != null && Number.isInteger(n) && n >= lo && n <= hi) ? n : undefined; };
    const money = v => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return (v !== '' && v != null && Number.isFinite(n) && n >= 0) ? Math.round(n * 100) / 100 : undefined; };
    const text = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : undefined; };
    const time = v => { const m = /^(\d{1,2}):(\d{2})/.exec(String(v || '')); return m && +m[1] < 24 && +m[2] < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : undefined; };

    for (const k of ['inspection', 'financing', 'sale_of_property', 'survey_rpr', 'walkthrough',
                     'garbage_bins_stay', 'is_new_build', 'builder_includes_appliances']) {
      const b = bool(r[k]); if (b !== undefined) out[k] = b;
    }
    for (const k of ['inspection_days', 'financing_days']) {
      const n = int(r[k], 1, 365); if (n !== undefined) out[k] = n;
    }
    const dep = money(r.deposit_amount); if (dep !== undefined) out.deposit_amount = dep;
    for (const k of ['deposit_due', 'irrevocable_date', 'sale_date', 'closing_date', 'completion_date']) {
      const d = DealDates.ymd(r[k]); if (d) out[k] = d;
    }
    const t = time(r.irrevocable_time); if (t) out.irrevocable_time = t;
    const ex = text(r.exclusions, 2000); if (ex) out.exclusions = ex;
    const extra = text(r.extra_clause_text, 4000); if (extra) out.extra_clause_text = extra;
    if (Array.isArray(r.appliances)) {
      const list = r.appliances
        .map(a => ({ item: text(a && a.item, 60), count: int(a && a.count, 1, 20) || 1 }))
        .filter(a => a.item);
      if (list.length) out.appliances = list;
    }
    // Read off the MLS sheet on the offer form, used by Make a post
    if (r.home && typeof r.home === 'object') {
      const home = {};
      for (const k of ['bedrooms', 'bathrooms', 'square_feet', 'listing_brokerage', 'listing_brokerage_phone']) { const v = text(r.home[k], 120); if (v) home[k] = v; }
      if (Object.keys(home).length) out.home = home;
    }
    if (Array.isArray(r.selected_clause_ids)) {
      const ids = [...new Set(r.selected_clause_ids.map(x => text(x, 80)).filter(Boolean))].slice(0, 50);
      if (ids.length) out.selected_clause_ids = ids;
    }
    return out;
  },

  // ── The rule ──────────────────────────────────────────────────────────────
  // Returns { acceptance, inspection, financing, closing, walkthrough, sale },
  // each { date, moved, note, skipped? }, or null without a valid acceptance.
  suggest(acceptance, terms, defaults) {
    const acc = DealDates.ymd(acceptance);
    if (!acc) return null;
    const t = DealDates.cleanTerms(terms);
    const d = DealDates.normDefaults(defaults);
    const hasInspection = t.inspection !== false;
    const hasFinancing = t.financing !== false;
    const skipped = { date: null, moved: false, note: '', skipped: true };

    const byDays = n => {
      const r = DealDates.nextBusinessDay(DealDates.addDays(acc, n));
      if (!r.note) r.note = `${n} days after acceptance`;
      return r;
    };
    const inspection = hasInspection
      ? byDays(t.inspection_days || d.inspection_days)
      : { ...skipped, note: 'No inspection' };
    const financing = hasFinancing
      ? byDays(t.financing_days || d.financing_days)
      : { ...skipped, note: 'No financing condition' };

    let closing;
    if (t.closing_date) {
      closing = DealDates._kept(t.closing_date, '');
    } else if (t.is_new_build && t.completion_date) {
      closing = DealDates._kept(t.completion_date, "Builder's completion date");
    } else {
      const days = hasInspection ? d.closing_days_with_inspection : d.closing_days_no_inspection;
      closing = DealDates.nextBusinessDay(DealDates.addDays(acc, days));
      const why = `${days} days after acceptance (${hasInspection ? 'with' : 'no'} inspection)`;
      closing.note = [t.is_new_build ? 'No completion date from the builder yet' : '', closing.note || why]
        .filter(Boolean).join('. ');
    }

    const walkthrough = t.walkthrough === false
      ? { ...skipped, note: 'No walk-through' }
      : { date: closing.date, moved: false, note: 'Closing day' };

    const sale = t.sale_of_property ? DealDates._kept(t.sale_date, '') : { date: null, moved: false, note: '' };

    return { acceptance: acc, inspection, financing, closing, walkthrough, sale };
  },

  // ── UI: acceptance modal ──────────────────────────────────────────────────
  // Called by Pipeline.askAcceptanceDetails right after the modal opens, with
  // the suggestion it used for the field values. Adds the notes, and keeps the
  // walk-through on closing day and the closing on the 21/28 rule while those
  // fields are untouched. Anything Maxwell types is left alone.
  bindAcceptanceModal(sug, terms, defaults) {
    if (typeof document === 'undefined' || !sug) return;
    const $ = id => document.getElementById(id);
    const note = (id, text) => {
      const input = $(id);
      if (!input) return;
      let el = $(id + '-note');
      if (!el) {
        el = document.createElement('div');
        el.id = id + '-note';
        el.style.cssText = 'font-size:10.5px;color:var(--text3);margin-top:3px;line-height:1.4;';
        input.insertAdjacentElement('afterend', el);
      }
      el.textContent = text || '';
    };
    const fields = { 'ad-inspection': 'inspection', 'ad-financing': 'financing', 'ad-closing': 'closing', 'ad-walkthrough': 'walkthrough' };
    for (const [id, key] of Object.entries(fields)) {
      note(id, sug[key] && sug[key].note);
      const input = $(id);
      if (input) input.addEventListener('input', () => { input.dataset.touched = '1'; note(id, ''); });
    }
    if (sug.inspection.skipped && $('ad-inspection-skip')) $('ad-inspection-skip').checked = true;
    if (sug.walkthrough.skipped && $('ad-walkthrough-skip')) $('ad-walkthrough-skip').checked = true;
    if (sug.sale.date && $('ad-sale') && !$('ad-sale').value) $('ad-sale').value = sug.sale.date;

    const followClosing = () => {
      const w = $('ad-walkthrough'), c = $('ad-closing');
      if (w && c && !w.dataset.touched && c.value) { w.value = c.value; note('ad-walkthrough', 'Closing day'); }
    };
    if ($('ad-closing')) $('ad-closing').addEventListener('input', followClosing);

    // Ticking "Skip inspection" changes the 21 / 28 day closing, unless the
    // closing date has been typed by hand.
    const ct = DealDates.cleanTerms(terms);
    const closingIsFixed = !!(ct.closing_date || (ct.is_new_build && ct.completion_date));
    const skip = $('ad-inspection-skip');
    if (skip) skip.addEventListener('change', () => {
      const again = DealDates.suggest(sug.acceptance, { ...ct, inspection: !skip.checked }, defaults);
      if (!again) return;
      // Unticking Skip on an empty inspection box fills in the suggestion
      const ins = $('ad-inspection');
      if (ins && !skip.checked && !ins.value && again.inspection.date) {
        ins.value = again.inspection.date;
        note('ad-inspection', again.inspection.note);
      }
      const c = $('ad-closing');
      if (closingIsFixed || !c || c.dataset.touched) return;
      c.value = again.closing.date;
      note('ad-closing', again.closing.note);
      followClosing();
    });
  },

  // ── UI: Settings card ─────────────────────────────────────────────────────
  renderSettings() {
    const el = typeof document !== 'undefined' && document.getElementById('settings-deal-dates');
    if (!el) return;
    const d = DealDates.defaultsFor(typeof currentAgent !== 'undefined' ? currentAgent : null);
    const field = (id, label, val, hint) => `
      <div>
        <label class="form-label" for="${id}">${label}</label>
        <input class="form-input" id="${id}" type="number" min="1" max="180" step="1" value="${val}">
        <div style="font-size:11px;color:var(--text2);margin-top:4px;">${hint}</div>
      </div>`;
    el.innerHTML = `
      <div class="settings-card-title">📅 Deal date defaults</div>
      <div class="settings-card-sub">Used to suggest dates when an offer is accepted. You can always change any date on the deal. Weekends and holidays move to the next business day.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px;">
        ${field('dd-inspection', 'Inspection (days after acceptance)', d.inspection_days, 'Usually 7')}
        ${field('dd-financing', 'Financing (days after acceptance)', d.financing_days, 'Usually 10')}
        ${field('dd-close-no', 'Closing with no inspection (days)', d.closing_days_no_inspection, 'About 3 weeks')}
        ${field('dd-close-with', 'Closing with an inspection (days)', d.closing_days_with_inspection, 'About 4 weeks')}
      </div>
      <div style="font-size:11px;color:var(--text2);margin-top:10px;">New builds use the builder's completion date. The walk-through is set to closing day.</div>
      <button class="btn btn-primary" style="margin-top:16px;min-width:140px;" onclick="DealDates.saveSettings()">Save Date Defaults</button>
      <div id="dd-msg" style="font-size:13px;margin-top:8px;"></div>`;
  },

  async saveSettings() {
    const msg = document.getElementById('dd-msg');
    const read = id => Number(document.getElementById(id)?.value);
    const vals = {
      inspection_days: read('dd-inspection'),
      financing_days: read('dd-financing'),
      closing_days_no_inspection: read('dd-close-no'),
      closing_days_with_inspection: read('dd-close-with'),
    };
    const bad = Object.values(vals).some(n => !Number.isInteger(n) || n < 1 || n > 180);
    if (bad) { if (msg) { msg.style.color = 'var(--red)'; msg.textContent = 'Each number must be a whole number of days from 1 to 180.'; } return; }
    const { error } = await db.from('agents').update({ deal_date_defaults: vals }).eq('id', currentAgent.id);
    if (error) {
      const missing = /deal_date_defaults/.test(error.message || '');
      if (msg) { msg.style.color = 'var(--red)'; msg.textContent = missing ? 'Could not save: migration 132 has not been applied to the database yet.' : 'Could not save: ' + error.message; }
      return;
    }
    currentAgent.deal_date_defaults = vals;
    if (msg) { msg.style.color = 'var(--green)'; msg.textContent = 'Saved. New acceptances will use these days.'; }
  },
};

if (typeof window !== 'undefined') window.DealDates = DealDates;
