// Maxwell DealFlow CRM — AI offer drop (AI flow, Part 1)
//
// Drop a signed offer on the Deals screen. The AI reads it and returns every
// value with the page it came from and a short quote. Maxwell checks them all
// on one screen (anything unsure is orange, "Please check"), then "Confirm
// deal" opens the usual Offer accepted step already filled in: commission,
// lawyer, lender and inspector, and the drafts it puts in Approvals.
//
// WHAT THE AI NEVER DOES: save, send or change anything by itself. Nothing is
// written to a deal until Maxwell taps Confirm deal and then Confirm & Send All.
//
// Dates follow js/dealdates.js. A deadline written as "within 10 days" becomes
// a date and moves off weekends and NL holidays like everywhere else. A date
// written in the contract is never moved: if it falls on a closed day it is
// flagged instead.
//
// Stored (migration 140, deal_extractions): each value, its page, a quote of
// at most 100 characters, and what Maxwell changed. Clauses keep a one-line
// summary and the page, never their wording.
//
// Pure rules (top half) are unit tested in tests/unit/aiflow.test.js.

const AIFlow = {

  MODEL: 'claude-opus-5',     // same reader model as the sell-side offer reader
  MAX_MB: 20,                 // request ceiling is 32 MB and base64 inflates ~33%
  QUOTE_MAX: 100,

  // [key, label, kind]. kind: text | money | date | yesno | days
  FIELDS: [
    ['buyers',           'Buyers',                  'text'],
    ['sellers',          'Sellers',                 'text'],
    ['property_address', 'Property',                'text'],
    ['mls_number',       'MLS® number',             'text'],
    ['price',            'Price',                   'money'],
    ['deposit',          'Deposit',                 'money'],
    ['deposit_due',      'Deposit due',             'date'],
    ['acceptance_date',  'Accepted on',             'date'],
    ['irrevocable',      'Irrevocable until',       'text'],
    ['inspection',       'Inspection condition',    'yesno'],
    ['inspection_days',  'Inspection days',         'days'],
    ['inspection_date',  'Inspection deadline',     'date'],
    ['financing',        'Financing condition',     'yesno'],
    ['financing_days',   'Financing days',          'days'],
    ['financing_date',   'Financing deadline',      'date'],
    ['sale_condition',   'Sale of buyer\'s home condition', 'yesno'],
    ['sale_date',        'Sale condition deadline', 'date'],
    ['other_conditions', 'Other conditions',        'text'],
    ['closing_date',     'Closing date',            'date'],
  ],

  REQUIRED: ['buyers', 'property_address', 'price', 'closing_date'],

  // ── Pure rules ────────────────────────────────────────────────────────────

  esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },

  kind(key) { return (AIFlow.FIELDS.find(f => f[0] === key) || [])[2] || 'text'; },
  label(key) { return (AIFlow.FIELDS.find(f => f[0] === key) || [])[1] || key; },

  // "$449,900.00" → 449900. null when it is not a clean amount.
  money(v) {
    const s = String(v ?? '').replace(/[$,\s]/g, '').replace(/CAD|CDN/gi, '');
    if (!s) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const n = Number(s);
    return n > 0 ? Math.round(n * 100) / 100 : null;
  },

  ymd(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
    if (!m) return '';
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? m[0] : '';
  },

  yes(v) { return /^(yes|y|true)$/i.test(String(v || '').trim()); },

  days(v) { const n = Number(String(v || '').trim()); return Number.isInteger(n) && n > 0 && n <= 365 ? n : null; },

  clampQuote(q) {
    const s = String(q || '').replace(/\s+/g, ' ').trim();
    return s.length > AIFlow.QUOTE_MAX ? s.slice(0, AIFlow.QUOTE_MAX - 1).trimEnd() + '…' : s;
  },

  splitNames(text) {
    return String(text || '').split(/\s*(?:,|;|&|\band\b|\n)\s*/i).map(s => s.trim()).filter(s => s.length > 1);
  },

  // Street addresses compared loosely: case, punctuation and common suffixes.
  normAddr(a) {
    const SUF = { street: 'st', crescent: 'cres', road: 'rd', avenue: 'ave', drive: 'dr', place: 'pl',
                  court: 'ct', lane: 'ln', boulevard: 'blvd', terrace: 'terr', heights: 'hts', close: 'cl' };
    return String(a || '').toLowerCase().split(',')[0]
      .replace(/[.#']/g, '').replace(/\s+/g, ' ').trim()
      .split(' ').map(w => SUF[w] || w).join(' ');
  },

  sameAddress(a, b) { const x = AIFlow.normAddr(a), y = AIFlow.normAddr(b); return !!x && x === y; },

  // Which saved client the buyers are. Returns { client, partner } where partner
  // is the second buyer's name (for the co-buyer), or client null.
  matchClient(buyersText, clients) {
    const names = AIFlow.splitNames(buyersText);
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
    for (const n of names) {
      const hit = (clients || []).find(c => c && !c.is_guest && norm(c.full_name) && norm(c.full_name) === norm(n));
      if (hit) return { client: hit, partner: names.find(x => norm(x) !== norm(n)) || '' };
    }
    return { client: null, partner: names[1] || '' };
  },

  // Raw reader output → rows the confirm screen shows. Every row:
  // { key, label, kind, value, shown, page, quote, sure, note }
  // shown = what the screen opened with (to count Maxwell's edits).
  normalize(raw, today) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const rows = AIFlow.FIELDS.map(([key, label, kind]) => {
      const f = r[key] && typeof r[key] === 'object' ? r[key] : { value: r[key] };
      let value = String(f.value ?? '').trim();
      if (kind === 'money') { const n = AIFlow.money(value); value = n != null ? String(n) : value; }
      if (kind === 'yesno') value = value ? (AIFlow.yes(value) ? 'yes' : 'no') : '';
      const page = Number.isInteger(f.page) && f.page > 0 ? f.page : 0;
      return { key, label, kind, value, page, quote: AIFlow.clampQuote(f.quote), sure: f.sure !== false, note: '' };
    });
    const by = Object.fromEntries(rows.map(x => [x.key, x]));
    const acc = AIFlow.ymd(by.acceptance_date.value) || today || '';

    // "Within N days of acceptance" → a date, moved off closed days.
    for (const c of ['inspection', 'financing']) {
      const dRow = by[c + '_date'], nRow = by[c + '_days'];
      if (!AIFlow.yes(by[c].value) || AIFlow.ymd(dRow.value)) continue;
      const n = AIFlow.days(nRow.value);
      if (n && acc && typeof DealDates !== 'undefined') {
        const r2 = DealDates.nextBusinessDay(DealDates.addDays(acc, n));
        dRow.value = r2.date || '';
        dRow.page = nRow.page; dRow.quote = nRow.quote; dRow.sure = nRow.sure;
        dRow.note = `${n} days after acceptance${r2.moved ? '. ' + r2.note : ''}`;
      }
    }
    rows.forEach(x => { x.shown = x.value; });
    return rows;
  },

  // After Maxwell changes a day count or the acceptance date, a deadline that
  // was worked out from "N days" follows. A deadline he typed himself is left
  // alone. The new date counts as part of his one edit, not a second one.
  rederive(rows, today) {
    const by = Object.fromEntries((rows || []).map(x => [x.key, x]));
    const acc = AIFlow.ymd(by.acceptance_date?.value) || today || '';
    for (const c of ['inspection', 'financing']) {
      const dRow = by[c + '_date'], nRow = by[c + '_days'];
      if (!dRow || !nRow || !dRow.note) continue;                       // not a worked-out date
      if (String(dRow.value) !== String(dRow.shown)) continue;           // typed over by Maxwell
      const n = AIFlow.days(nRow.value);
      if (!n || !acc || typeof DealDates === 'undefined') continue;
      const r = DealDates.nextBusinessDay(DealDates.addDays(acc, n));
      dRow.value = dRow.shown = r.date || '';
      dRow.note = `${n} days after acceptance${r.moved ? '. ' + r.note : ''}`;
    }
    return rows;
  },

  // Why a row needs checking, from the CURRENT values. Map key → reason.
  // An AI "not sure" stays until Maxwell edits that value.
  checks(rows, today) {
    const by = Object.fromEntries((rows || []).map(x => [x.key, x]));
    const v = k => String(by[k]?.value ?? '').trim();
    const out = {};
    const flag = (k, why) => { if (by[k] && !out[k]) out[k] = why; };

    for (const x of rows || []) {
      const val = String(x.value ?? '').trim();
      const edited = val !== String(x.shown ?? '').trim();
      if (!edited && val && x.sure === false) flag(x.key, 'The AI was not sure');
      // A condition that is not in the offer has no page to point to.
      if (!edited && val && !x.page && !(x.kind === 'yesno' && val === 'no')) flag(x.key, 'Page not found');
      if (val && x.kind === 'money' && AIFlow.money(val) == null) flag(x.key, 'Not a clear amount');
      if (val && x.kind === 'date' && !AIFlow.ymd(val)) flag(x.key, 'Not a valid date');
      if (val && x.kind === 'days' && !AIFlow.days(val)) flag(x.key, 'Not a number of days');
    }
    for (const k of AIFlow.REQUIRED) if (!v(k)) flag(k, 'Not found in the offer');

    const acc = AIFlow.ymd(v('acceptance_date')) || today || '';
    const close = AIFlow.ymd(v('closing_date'));
    // Contract dates are never moved; a closed day is flagged instead.
    for (const k of ['closing_date', 'deposit_due', 'sale_date', 'inspection_date', 'financing_date']) {
      const d = AIFlow.ymd(v(k));
      if (!d || typeof DealDates === 'undefined') continue;
      // A date worked out from "N days" was already moved to a business day.
      if (by[k].note && v(k) === String(by[k].shown ?? '').trim()) continue;
      const why = DealDates.closedReason(d);
      if (why) flag(k, why === 'weekend' ? 'Falls on a weekend' : `Falls on ${why}`);
    }
    for (const c of ['inspection', 'financing', 'sale']) {
      const on = c === 'sale' ? AIFlow.yes(v('sale_condition')) : AIFlow.yes(v(c));
      const k = c + '_date';
      const d = AIFlow.ymd(v(k));
      if (on && !d) flag(k, 'No deadline found');
      if (d && close && d > close) flag(k, 'After the closing date');
      if (d && acc && d < acc) flag(k, 'Before the acceptance date');
    }
    if (close && acc && close < acc) flag('closing_date', 'Before the acceptance date');
    const price = AIFlow.money(v('price')), dep = AIFlow.money(v('deposit'));
    if (price && dep && dep >= price) flag('deposit', 'Not less than the price');
    return out;
  },

  // How many values Maxwell changed from what the screen opened with.
  countEdits(rows) {
    return (rows || []).filter(x => String(x.value ?? '').trim() !== String(x.shown ?? '').trim()).length;
  },

  // The offer_terms shape the rest of the app reads (js/offerprep.js, dealdates).
  toTerms(rows) {
    const by = Object.fromEntries((rows || []).map(x => [x.key, String(x.value ?? '').trim()]));
    const t = {
      inspection: AIFlow.yes(by.inspection),
      financing: AIFlow.yes(by.financing),
      sale_of_property: AIFlow.yes(by.sale_condition),
      walkthrough: true,
    };
    const dep = AIFlow.money(by.deposit); if (dep) t.deposit_amount = dep;
    if (AIFlow.ymd(by.deposit_due)) t.deposit_due = by.deposit_due;
    if (AIFlow.ymd(by.closing_date)) t.closing_date = by.closing_date;
    if (t.inspection && AIFlow.days(by.inspection_days)) t.inspection_days = AIFlow.days(by.inspection_days);
    if (t.financing && AIFlow.days(by.financing_days)) t.financing_days = AIFlow.days(by.financing_days);
    if (t.sale_of_property && AIFlow.ymd(by.sale_date)) t.sale_date = by.sale_date;
    return t;
  },

  conditionsText(rows) {
    const by = Object.fromEntries((rows || []).map(x => [x.key, String(x.value ?? '').trim()]));
    const list = [];
    if (AIFlow.yes(by.financing)) list.push('Financing');
    if (AIFlow.yes(by.inspection)) list.push('Inspection');
    if (AIFlow.yes(by.sale_condition)) list.push('Sale of buyer\'s property');
    if (by.other_conditions) list.push(by.other_conditions);
    return list.join(', ');
  },

  // Dates for the Offer accepted step. ins / fin are null when there is no such condition.
  dealDates(rows) {
    const by = Object.fromEntries((rows || []).map(x => [x.key, String(x.value ?? '').trim()]));
    const d = k => AIFlow.ymd(by[k]) || '';
    return {
      ins: AIFlow.yes(by.inspection) ? d('inspection_date') : null,
      fin: AIFlow.yes(by.financing) ? d('financing_date') : null,
      close: d('closing_date'),
      walk: d('closing_date'),
      sale: AIFlow.yes(by.sale_condition) ? d('sale_date') : '',
    };
  },

  // What is stored: value, original, page, short quote, flag. No wording beyond the quote.
  stored(rows, flags) {
    return (rows || []).map(x => ({
      key: x.key, label: x.label, value: String(x.value ?? ''), original: String(x.shown ?? ''),
      page: x.page || 0, quote: AIFlow.clampQuote(x.quote), check: !!flags?.[x.key], reason: flags?.[x.key] || '',
    }));
  },

  clauses(raw) {
    return (Array.isArray(raw?.clauses) ? raw.clauses : [])
      .map(c => ({ summary: String(c?.summary || '').replace(/\s+/g, ' ').trim().slice(0, 160), page: Number.isInteger(c?.page) && c.page > 0 ? c.page : 0 }))
      .filter(c => c.summary).slice(0, 30);
  },

  // ── Reader schema ─────────────────────────────────────────────────────────
  schema() {
    const F = desc => ({
      type: 'object', additionalProperties: false,
      required: ['value', 'page', 'quote', 'sure'],
      properties: {
        value: { type: 'string', description: desc },
        page:  { type: 'integer', description: 'Page number (1 = first page) where the value appears. 0 if not found.' },
        quote: { type: 'string', description: 'The few words around the value exactly as written, under 100 characters. Empty if not found.' },
        sure:  { type: 'boolean', description: 'false if the value is hard to read, handwritten, crossed out, ambiguous, or you are not certain.' },
      },
    });
    const D = {
      buyers: 'Full name(s) of the buyer(s), separated by " and ".',
      sellers: 'Full name(s) of the seller(s), separated by " and ".',
      property_address: 'Civic address of the property including town and postal code if written.',
      mls_number: 'MLS number if written, else empty.',
      price: 'Purchase price, digits only (no $ or commas).',
      deposit: 'Deposit amount, digits only.',
      deposit_due: 'Date the deposit is due as YYYY-MM-DD, only if a calendar date is written. Else empty.',
      acceptance_date: 'Date of final acceptance (last signature or acceptance date) as YYYY-MM-DD.',
      irrevocable: 'Irrevocable date and time as written.',
      inspection: '"yes" if there is a home inspection condition, "no" if not.',
      inspection_days: 'If the inspection deadline is a number of days after acceptance, that number. Else empty.',
      inspection_date: 'Inspection condition deadline as YYYY-MM-DD only if a calendar date is written. Else empty.',
      financing: '"yes" if there is a financing / mortgage condition, "no" if not.',
      financing_days: 'If the financing deadline is a number of days after acceptance, that number. Else empty.',
      financing_date: 'Financing condition deadline as YYYY-MM-DD only if a calendar date is written. Else empty.',
      sale_condition: '"yes" if the offer is conditional on the sale of the buyer\'s property, "no" if not.',
      sale_date: 'Sale of property condition deadline as YYYY-MM-DD. Else empty.',
      other_conditions: 'Any other conditions in a few words each, comma separated (e.g. "Insurance, Condo documents review"). Empty if none.',
      closing_date: 'Completion / closing date as YYYY-MM-DD.',
    };
    const properties = {};
    for (const [k] of AIFlow.FIELDS) properties[k] = F(D[k]);
    properties.clauses = {
      type: 'array',
      description: 'Each added clause or schedule term, as a one-line plain summary (not the wording) and its page.',
      items: { type: 'object', additionalProperties: false, required: ['summary', 'page'],
        properties: { summary: { type: 'string' }, page: { type: 'integer' } } },
    };
    return { type: 'object', additionalProperties: false, required: [...AIFlow.FIELDS.map(f => f[0]), 'clauses'], properties };
  },

  // ── State ─────────────────────────────────────────────────────────────────
  rows: [], clauseList: [], file: null, filePath: null, fileName: '', offerId: null,
  extractionId: null, startedAt: null, error: '', _busy: false, _missing: false,

  // ── Drop zone (static markup in index.html calls these) ───────────────────
  dragOver(ev, on) {
    ev.preventDefault();
    const z = ev.currentTarget;
    z.style.borderColor = on ? 'var(--accent2)' : 'var(--border)';
    z.style.background = on ? 'rgba(124,124,255,0.08)' : 'transparent';
  },

  drop(ev) {
    AIFlow.dragOver(ev, false);
    const f = ev.dataTransfer?.files?.[0];
    if (f) AIFlow.start(f);
  },

  pick(input) {
    const f = input?.files?.[0];
    if (input) input.value = '';
    if (f) AIFlow.start(f);
  },

  // From an offer that already has its signed copy on file (js/offerflow.js).
  async fromOffer(offerId) {
    const o = (typeof Offers !== 'undefined' ? Offers.all : []).find(x => x.id === offerId);
    if (!o?.signed_doc_path) { App.toast('No signed copy on this offer yet', 'var(--yellow)'); return; }
    App.toast('Opening the signed copy...');
    const { data, error } = await db.storage.from('deal-docs').download(o.signed_doc_path);
    if (error || !data) { App.toast('Could not open the signed copy', 'var(--red)'); return; }
    const file = new File([data], o.signed_doc_name || 'Signed offer.pdf', { type: 'application/pdf' });
    AIFlow.start(file, { offerId, filePath: o.signed_doc_path });
  },

  async start(file, opts = {}) {
    const A = AIFlow;
    if (A._busy) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { App.toast('Drop the signed offer as a PDF', 'var(--yellow)'); return; }
    if (file.size > A.MAX_MB * 1024 * 1024) { App.toast(`${file.name} is over ${A.MAX_MB} MB`, 'var(--red)'); return; }
    A._busy = true;
    A.startedAt = new Date().toISOString();
    A.file = file; A.fileName = file.name; A.offerId = opts.offerId || null;
    A.filePath = opts.filePath || null; A.extractionId = null; A.error = '';
    A.rows = []; A.clauseList = [];

    App.openModal(`
      <div class="modal-title">🤖 Reading the signed offer…</div>
      <div style="font-size:13px;color:var(--text2);line-height:1.6;">${A.esc(file.name)}<br>
        Finding the buyers, price, deposit, conditions, deadlines and closing date, and the page each one is on.</div>
      <div class="loading" style="margin-top:16px;"><div class="spinner"></div> This takes about 20 seconds…</div>`);

    try {
      // 1. Keep the file (private deal-docs bucket). Non-fatal.
      if (!A.filePath) {
        try {
          const user = await App.getAuthUser();
          const folder = user?.id || currentAgent.id;
          const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const path = `${folder}/ai-offers/${Date.now()}-${safe}`;
          const { error: upErr } = await db.storage.from('deal-docs').upload(path, file);
          if (!upErr) A.filePath = path;
        } catch (_) { /* reading still works without the stored copy */ }
      }

      // 2. Read it.
      const b64 = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1] || '');
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      const system =
        'You read signed residential real estate purchase offers (Newfoundland and Labrador, Canada) and return the terms as JSON. ' +
        'For every field give the value, the page it is on, a short quote of the words around it, and whether you are sure. ' +
        'Read only what the document says. If a field is not in the document, return an empty value, page 0 and an empty quote. ' +
        'Never guess, never carry a number from one field to another. Mark sure false for handwriting, crossed out or unclear text. ' +
        'For clauses give a one-line plain summary, never copy the wording.';
      const { data, error } = await db.functions.invoke('claude-chat', {
        body: {
          system, model: A.MODEL, max_tokens: 4000,
          output_config: { format: { type: 'json_schema', schema: A.schema() } },
          messages: [{ role: 'user', content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } },
            { type: 'text', text: 'Extract the terms of this signed offer.' },
          ] }],
        },
      });
      if (error) throw new Error(error.message || 'Reader unavailable');
      if (data?.error) throw new Error(data.error);
      let raw = null;
      try { raw = JSON.parse(String(data?.text || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch (_) { raw = null; }
      if (!raw) throw new Error('The reader did not return readable values.');
      const today = typeof DealDates !== 'undefined' ? DealDates.today() : '';
      A.rows = A.normalize(raw, today);
      A.clauseList = A.clauses(raw);
    } catch (e) {
      // Never a dead end: the same screen opens empty to fill in by hand.
      console.warn('[AIFlow] read failed:', e?.message || e);
      A.error = e?.message || 'Could not read the document';
      A.rows = A.normalize({}, typeof DealDates !== 'undefined' ? DealDates.today() : '');
    } finally {
      A._busy = false;
    }

    await A.saveExtraction('read');
    A.render();
  },

  async saveExtraction(status, extra = {}) {
    const A = AIFlow;
    if (A._missing) return;
    // Never throws: a failed save must not stop the confirm screen opening.
    try {
    const today = typeof DealDates !== 'undefined' ? DealDates.today() : '';
    const user = await App.getAuthUser().catch(() => null);
    const agentId = user?.id || (typeof currentAgent !== 'undefined' && currentAgent?.id);
    if (!agentId) return;
    const row = {
      agent_id: agentId, offer_id: A.offerId ? String(A.offerId) : null,
      file_path: A.filePath, file_name: A.fileName, model: A.MODEL,
      fields: [...A.stored(A.rows, A.checks(A.rows, today)), ...A.clauseList.map(c => ({ key: 'clause', label: 'Clause', value: c.summary, page: c.page }))],
      edits: A.countEdits(A.rows), status, started_at: A.startedAt,
      updated_at: new Date().toISOString(), ...extra,
    };
    try {
      const q = A.extractionId
        ? db.from('deal_extractions').update(row).eq('id', A.extractionId).select('id').single()
        : db.from('deal_extractions').insert(row).select('id').single();
      const { data, error } = await q;
      if (error) { if (/deal_extractions|relation|schema cache/i.test(error.message || '')) A._missing = true; console.warn('[AIFlow] save skipped:', error.message); return; }
      A.extractionId = data?.id || A.extractionId;
    } catch (e) { console.warn('[AIFlow] save skipped:', e?.message || e); }
    } catch (e) { console.warn('[AIFlow] save skipped:', e?.message || e); }
  },

  // ── Confirm screen ────────────────────────────────────────────────────────
  render() {
    const A = AIFlow, e = A.esc;
    const today = typeof DealDates !== 'undefined' ? DealDates.today() : '';
    const flags = A.checks(A.rows, today);
    const nFlags = Object.keys(flags).length;
    const clients = (typeof Clients !== 'undefined' ? Clients.all : []) || [];
    const by = Object.fromEntries(A.rows.map(x => [x.key, x]));
    const match = A.matchClient(by.buyers?.value, clients);
    if (A._clientChoice === undefined) A._clientChoice = match.client ? match.client.id : 'new';

    const input = x => {
      const id = `aif-${x.key}`;
      const on = `oninput="AIFlow.edit('${x.key}', this.value)" onchange="AIFlow.edit('${x.key}', this.value, true)"`;
      if (x.kind === 'yesno') return `<select class="form-input" id="${id}" ${on}>
          <option value="" ${!x.value ? 'selected' : ''}>Not stated</option>
          <option value="yes" ${x.value === 'yes' ? 'selected' : ''}>Yes</option>
          <option value="no" ${x.value === 'no' ? 'selected' : ''}>No</option></select>`;
      const type = x.kind === 'date' && (!x.value || A.ymd(x.value)) ? 'date' : 'text';
      return `<input class="form-input" id="${id}" type="${type}" value="${e(x.value)}" ${on} ${x.kind === 'money' || x.kind === 'days' ? 'inputmode="decimal"' : ''}>`;
    };

    const rowHtml = x => {
      const why = flags[x.key];
      const tag = x.page ? `<button type="button" onclick="AIFlow.showQuote('${x.key}')" title="Show where this was found" style="font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:10px;border:1px solid var(--accent2);background:transparent;color:var(--accent2);cursor:pointer;">p.${x.page}</button>` : '';
      return `<div id="aif-row-${x.key}" style="padding:8px 10px;border-radius:8px;margin-bottom:6px;border:1px solid ${why ? 'var(--yellow)' : 'var(--border)'};background:${why ? 'rgba(245,158,11,0.08)' : 'var(--surface)'};">
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
          <span style="font-size:11px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;flex:1;">${e(x.label)}</span>${tag}
        </div>
        ${input(x)}
        ${x.note ? `<div style="font-size:11px;color:var(--text2);margin-top:3px;">${e(x.note)}</div>` : ''}
        ${why ? `<div style="font-size:11.5px;font-weight:700;color:var(--yellow);margin-top:3px;">⚠️ Please check: ${e(why)}</div>` : ''}
        <div id="aif-q-${x.key}" style="display:none;font-size:11.5px;color:var(--text2);margin-top:4px;font-style:italic;">Page ${x.page}: "${e(x.quote)}"</div>
      </div>`;
    };

    // Hide day counts once a deadline date is filled; hide condition rows when there is no condition.
    const visible = A.rows.filter(x => {
      if (x.key === 'inspection_days' || x.key === 'inspection_date') return by.inspection.value === 'yes';
      if (x.key === 'financing_days' || x.key === 'financing_date') return by.financing.value === 'yes';
      if (x.key === 'sale_date') return by.sale_condition.value === 'yes';
      return true;
    });

    const clientOpts = clients.filter(c => !c.is_guest)
      .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
      .map(c => `<option value="${e(c.id)}" ${A._clientChoice === c.id ? 'selected' : ''}>${e(c.full_name)}</option>`).join('');

    App.openModal(`
      <div class="modal-title">🤖 Check what the AI read</div>
      <div style="font-size:12.5px;color:var(--text2);margin-bottom:10px;line-height:1.5;">
        ${e(A.fileName)}. Tap a <strong>p.</strong> tag to see the words it read. Change anything that is wrong. Nothing is saved to a deal until you confirm.
      </div>
      ${A.error ? `<div style="background:rgba(239,68,68,.1);border:1px solid var(--red);border-radius:8px;padding:10px;font-size:12.5px;margin-bottom:10px;">⚠️ ${e(A.error)} You can fill it in by hand below.</div>` : ''}
      ${nFlags ? `<div style="background:rgba(245,158,11,.12);border:1px solid var(--yellow);border-radius:8px;padding:8px 10px;font-size:12.5px;font-weight:700;color:var(--text);margin-bottom:10px;">⚠️ ${nFlags} value${nFlags === 1 ? '' : 's'} to check, shown in orange.</div>` : `<div style="font-size:12.5px;color:var(--green);font-weight:700;margin-bottom:10px;">✓ Nothing flagged. Still give it a quick look.</div>`}
      ${A._missing ? `<div style="font-size:11.5px;color:var(--yellow);margin-bottom:8px;">Migration 140 is not applied yet, so the source pages are not being kept.</div>` : ''}

      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin:4px 0 6px;">👤 Client</div>
      <select class="form-input" id="aif-client" onchange="AIFlow._clientChoice=this.value;AIFlow.render()" style="margin-bottom:6px;">
        <option value="new" ${A._clientChoice === 'new' ? 'selected' : ''}>➕ New client from this offer</option>${clientOpts}
      </select>
      ${A._clientChoice === 'new' ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px;">
        <input class="form-input" id="aif-new-email" placeholder="Client email (for the drafts)" value="${e(A._newEmail || '')}" oninput="AIFlow._newEmail=this.value">
        <input class="form-input" id="aif-new-phone" placeholder="Phone (optional)" value="${e(A._newPhone || '')}" oninput="AIFlow._newPhone=this.value"></div>` : ''}
      ${match.partner ? `<div style="font-size:11.5px;color:var(--text2);margin-bottom:10px;">Second buyer <strong>${e(match.partner)}</strong> is saved as their partner.</div>` : '<div style="margin-bottom:10px;"></div>'}

      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin:4px 0 6px;">📄 The offer</div>
      ${visible.map(rowHtml).join('')}

      ${A.clauseList.length ? `<div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin:12px 0 6px;">📝 Clauses (summaries)</div>
        ${A.clauseList.map(c => `<div style="font-size:12.5px;padding:5px 0;border-bottom:1px solid var(--border);">${e(c.summary)}${c.page ? ` <span style="font-size:10.5px;color:var(--accent2);font-weight:700;">p.${c.page}</span>` : ''}</div>`).join('')}` : ''}

      <div style="font-size:11.5px;color:var(--text2);margin:12px 0 8px;line-height:1.5;">Next you choose the commission and who gets the lawyer, lender and inspector emails. Every email waits in Approvals for your tap.</div>
      <div id="aif-msg" style="font-size:12.5px;text-align:center;margin-bottom:8px;"></div>
      <div style="display:grid;grid-template-columns:2fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="AIFlow.confirm()">✅ Confirm deal</button>
        <button class="btn btn-outline" onclick="AIFlow.cancel()">Cancel</button>
      </div>`);
  },

  showQuote(key) {
    const el = document.getElementById('aif-q-' + key);
    if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none';
  },

  // Typing updates the value; leaving the field (or a select) re-checks the flags.
  edit(key, value, recheck = false) {
    const A = AIFlow;
    const x = A.rows.find(r => r.key === key);
    if (!x) return;
    x.value = String(value ?? '');
    if (recheck && (/_days$/.test(key) || key === 'acceptance_date')) {
      A.rederive(A.rows, typeof DealDates !== 'undefined' ? DealDates.today() : '');
    }
    if (recheck || x.kind === 'yesno') {
      const scroll = document.getElementById('modal-body')?.scrollTop;
      A.render();
      const b = document.getElementById('modal-body'); if (b && scroll != null) b.scrollTop = scroll;
    }
  },

  async cancel() {
    const A = AIFlow;
    await A.saveExtraction('abandoned');
    A._clientChoice = undefined; A._newEmail = ''; A._newPhone = '';
    App.closeModal();
  },

  msg(t, c) { const m = document.getElementById('aif-msg'); if (m) { m.style.color = c || 'var(--text2)'; m.textContent = t; } },

  async confirm() {
    const A = AIFlow;
    const today = typeof DealDates !== 'undefined' ? DealDates.today() : '';
    const by = Object.fromEntries(A.rows.map(x => [x.key, String(x.value ?? '').trim()]));
    const missing = A.REQUIRED.filter(k => !by[k] || (k === 'price' && !A.money(by[k])) || (k === 'closing_date' && !A.ymd(by[k])));
    if (missing.length) { A.msg('⚠️ Fill in: ' + missing.map(A.label).join(', '), 'var(--red)'); return; }
    A.msg('Working…');

    try {
      // Same address already a live deal? Stop before making a second one.
      const { data: dupes } = await db.from('pipeline').select('id, property_address, status, stage').eq('agent_id', currentAgent.id);
      const dupe = (dupes || []).find(d => A.sameAddress(d.property_address, by.property_address) && d.status !== 'Archived' && d.stage !== 'Fell Through');
      if (dupe && !A._dupeOk) { A._dupeOk = true; A.msg('⚠️ A deal for this address already exists. Tap Confirm deal again to make another anyway.', 'var(--yellow)'); return; }

      // 1. Client
      const names = A.splitNames(by.buyers);
      let client = null;
      if (A._clientChoice && A._clientChoice !== 'new') {
        client = (Clients.all || []).find(c => c.id === A._clientChoice) || null;
      }
      if (!client) {
        const { data, error } = await db.from('clients').insert({
          agent_id: currentAgent.id, full_name: names[0] || by.buyers,
          email: (A._newEmail || '').trim(), phone: (A._newPhone || '').trim(),
          stage: 'Accepted', client_type: 'buyer', status: 'Active',
        }).select().single();
        if (error) throw new Error('Could not create the client: ' + error.message);
        client = data;
        if (typeof Clients !== 'undefined') Clients.load();
      }
      const partner = names.find(n => n.toLowerCase() !== String(client.full_name || '').toLowerCase());
      if (partner && typeof CoBuyer !== 'undefined') {
        const existing = await CoBuyer.get(client.id);
        if (!existing) await CoBuyer.save(client.id, { name: partner });
      }

      // 2. Offer: reuse the one already in Offers for this address, else record it.
      const terms = typeof DealDates !== 'undefined' ? DealDates.cleanTerms(A.toTerms(A.rows)) : A.toTerms(A.rows);
      const conditions = A.conditionsText(A.rows);
      const dates = A.dealDates(A.rows);
      let offer = null;
      if (A.offerId) offer = (Offers.all || []).find(o => o.id === A.offerId) || null;
      if (!offer) {
        const { data: mine } = await db.from('offers').select('*').eq('agent_id', currentAgent.id).eq('client_id', client.id);
        offer = (mine || []).find(o => A.sameAddress(o.property_address, by.property_address) && o.status !== 'Rejected') || null;
      }
      const patch = {
        offer_amount: A.money(by.price), status: 'Accepted', conditions, offer_terms: terms,
        mls_number: by.mls_number || null,
        ...(dates.sale ? { sale_condition_date: dates.sale } : {}),
        ...(A.filePath ? { signed_doc_path: A.filePath, signed_doc_name: A.fileName } : {}),
        updated_at: new Date().toISOString(),
      };
      if (offer) {
        const { data, error } = await db.from('offers').update(patch).eq('id', offer.id).select().single();
        if (error) throw new Error('Could not update the offer: ' + error.message);
        offer = data;
      } else {
        const { data, error } = await db.from('offers').insert({
          ...patch, offer_id: 'OFFER-' + Date.now(), agent_id: currentAgent.id, client_id: client.id,
          property_address: by.property_address, offer_date: A.ymd(by.acceptance_date) || today,
          agent_notes: 'Recorded from the signed offer (AI offer drop).', followup_notified: false,
        }).select().single();
        if (error) throw new Error('Could not record the offer: ' + error.message);
        offer = data;
      }
      await db.from('clients').update({ stage: 'Accepted' }).eq('id', client.id);

      // 3. Keep the record of what was read and changed.
      await A.saveExtraction('confirmed', { offer_id: String(offer.id), client_id: client.id, confirmed_at: new Date().toISOString() });
      try {
        const mins = Math.max(0, Math.round((Date.now() - new Date(A.startedAt).getTime()) / 60000));
        await App.logActivity('AI_OFFER_CONFIRMED', client.full_name, client.email,
          `AI offer drop: ${by.property_address}. ${mins} min from drop to confirm, ${A.countEdits(A.rows)} value(s) edited.`, client.id);
      } catch (_) {}

      // 4. The usual Offer accepted step, filled in from the offer.
      A._clientChoice = undefined; A._newEmail = ''; A._newPhone = ''; A._dupeOk = false;
      await Pipeline.askAcceptanceDetails(offer, client);
      A.fillAcceptance(dates);
    } catch (e) {
      A.msg('⚠️ ' + (e.message || e), 'var(--red)');
    }
  },

  // Put the offer's dates into the Offer accepted step (ids from offers.js).
  fillAcceptance(dates) {
    const set = (id, v) => {
      const el = document.getElementById(id);
      if (!el || v == null) return;
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('ad-closing', dates.close);
    set('ad-walkthrough', dates.walk);
    if (dates.ins === null) set('ad-inspection-skip', true); else set('ad-inspection', dates.ins);
    set('ad-financing', dates.fin || '');   // no financing condition: no financing date
    if (dates.sale) set('ad-sale', dates.sale);
    const box = document.getElementById('ad-msg');
    if (box) { box.style.color = 'var(--green)'; box.textContent = 'Dates filled in from the signed offer. Check them, then Confirm & Send All.'; }
  },
};

if (typeof window !== 'undefined') window.AIFlow = AIFlow;
