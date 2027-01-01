// js/offerprep.js
// "Offer terms (for your WEBForms entry)": the check-off block on the Record
// Offer form, and the Offer clauses editor in Settings (Smart Offer Builder,
// Step 3).
//
// WHAT THIS IS NOT: DealFlow never writes or fills the offer form and never
// collects signatures. Maxwell writes every offer in WEBForms and signs it in
// SkySlope. This block only records his answers on the offer row
// (offers.offer_terms, shape kept by DealDates.cleanTerms) and lines up his
// own clause wording, so the values are typed once.
//
// Clauses come from offer_clauses (migration 133). Only APPROVED clauses show
// on the offer form; drafts wait in Settings until he approves the wording.
// A clause is ticked by its trigger (e.g. the Walk-through chip ticks the
// walk-through clause); he can untick or tick any clause by hand.
//
// The pure rules (top half) are unit tested in tests/unit/offerprep.test.js,
// which loads this exact file.

const OfferPrep = {
  APPLIANCES: ['Fridge', 'Stove', 'Dishwasher', 'Microwave', 'Washer', 'Dryer'],
  DEFAULT_APPLIANCES: ['Fridge', 'Stove', 'Dishwasher', 'Washer', 'Dryer'],
  TRIGGERS: {
    appliances: 'Appliances chip',
    walkthrough: 'Walk-through chip',
    survey_rpr: 'Survey / RPR chip',
    garbage_bins_stay: 'Garbage bins chip',
    always: 'Every offer',
    manual: 'Only when I tick it',
  },

  // ── Pure rules ────────────────────────────────────────────────────────────

  // Starting answers for a new offer: Maxwell's usual offer. seed.isNewBuild
  // comes from the viewing; days from Settings (DealDates defaults).
  defaultTerms(seed, defaults) {
    const d = defaults || { inspection_days: 7, financing_days: 10 };
    return {
      is_new_build: !!(seed && seed.isNewBuild),
      inspection: true, inspection_days: d.inspection_days,
      financing: true, financing_days: d.financing_days,
      sale_of_property: false,
      survey_rpr: true, walkthrough: true, garbage_bins_stay: true,
      builder_includes_appliances: false,
      appliances: OfferPrep.DEFAULT_APPLIANCES.map(item => ({ item, count: 1 })),
    };
  },

  // Appliances are hidden for new builds unless the builder includes them
  appliancesShown(t) {
    return !t || !t.is_new_build || !!t.builder_includes_appliances;
  },

  // "fridge, stove, dishwasher (2) and dryer" for [appliance_list]
  applianceList(t) {
    if (!t || !OfferPrep.appliancesShown(t) || !Array.isArray(t.appliances)) return '';
    const names = t.appliances
      .filter(a => a && String(a.item || '').trim())
      .map(a => {
        const raw = String(a.item).trim();
        const name = OfferPrep.APPLIANCES.includes(raw) ? raw.toLowerCase() : raw;
        const n = Number(a.count) || 1;
        return n > 1 ? `${name} (${n})` : name;
      });
    if (names.length <= 1) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  },

  // The short text kept in offers.conditions, which older screens and emails
  // still read: "Inspection (7 days), Financing (10 days)"
  conditionsText(t) {
    if (!t) return '';
    const parts = [];
    if (t.inspection) parts.push(`Inspection (${t.inspection_days || 7} days)`);
    if (t.financing) parts.push(`Financing (${t.financing_days || 10} days)`);
    if (t.sale_of_property) parts.push("Sale of buyer's property");
    return parts.join(', ');
  },

  // Values for [placeholders]. Unknown or empty ones stay visible as [name],
  // so a gap is never silent.
  placeholderValues(t) {
    const v = { appliance_list: OfferPrep.applianceList(t) };
    if (t && t.closing_date) v.closing_date = t.closing_date;
    if (t && t.deposit_amount != null) v.deposit_amount = '$' + Number(t.deposit_amount).toLocaleString('en-CA');
    if (t && t.exclusions) v.exclusions = t.exclusions;
    return v;
  },

  fillPlaceholders(body, values) {
    return String(body || '').replace(/\[([a-z_]+)\]/g, (m, k) => {
      const val = values && values[k];
      return (val != null && String(val).trim() !== '') ? String(val) : m;
    });
  },

  // Is this clause offered on a buy-side offer with these terms?
  clauseApplies(c, t) {
    if (!c || c.status !== 'approved') return false;
    if (c.applies_to === 'all' || c.applies_to === 'buy') return true;
    if (c.applies_to === 'new_build') return !!(t && t.is_new_build);
    return false;
  },

  // Would its trigger tick it?
  autoTicked(c, t) {
    const tt = t || {};
    switch (c && c.trigger) {
      case 'appliances': return OfferPrep.appliancesShown(tt) && OfferPrep.applianceList(tt) !== '';
      case 'walkthrough': return tt.walkthrough === true;
      case 'survey_rpr': return tt.survey_rpr === true;
      case 'garbage_bins_stay': return tt.garbage_bins_stay === true;
      case 'always': return true;
      default: return !!(c && c.default_on);
    }
  },

  // Clauses for the form: [{ clause, ticked, text }] in order. overrides is
  // { clauseId: true|false } from hand ticks.
  clauseRows(clauses, t, overrides) {
    const o = overrides || {};
    const vals = OfferPrep.placeholderValues(t);
    return (clauses || [])
      .filter(c => OfferPrep.clauseApplies(c, t))
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
      .map(c => ({
        clause: c,
        ticked: (c.id in o) ? !!o[c.id] : OfferPrep.autoTicked(c, t),
        text: OfferPrep.fillPlaceholders(c.body, vals),
      }));
  },

  // The base date for the suggested closing: the irrevocable date if set (the
  // earliest it could be accepted), else the offer date.
  closingBase(t, offerDate) {
    return (t && t.irrevocable_date) || offerDate || null;
  },

  // ── UI: the Terms block on the Record Offer form ───────────────────────────
  _terms: null,
  _clauses: [],
  _overrides: {},
  _closingTouched: false,
  _coBuyer: null,
  // Keys still holding a value DealFlow filled in (defaults, the viewing, the
  // suggested closing). The review screen marks these "filled for you"; a key
  // leaves the set as soon as Maxwell changes it.
  _auto: new Set(),
  _touch(key) { OfferPrep._auto.delete(key); },

  esc(s) { return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); },

  // Called by Offers._showForm after the modal opens.
  async mount(seed, clientId) {
    const defaults = typeof DealDates !== 'undefined' ? DealDates.defaultsFor(currentAgent) : null;
    OfferPrep._terms = OfferPrep.defaultTerms(seed, defaults);
    OfferPrep._overrides = {};
    OfferPrep._closingTouched = false;
    OfferPrep._auto = new Set(['inspection', 'inspection_days', 'financing', 'financing_days', 'appliances',
      'survey_rpr', 'walkthrough', 'garbage_bins_stay', 'closing_date', ...(seed && seed.isNewBuild != null ? ['is_new_build'] : [])]);
    // Form fields carried in from the viewing count as filled for you until edited
    for (const id of ['of-address', 'of-mls', 'of-listprice']) {
      const el = document.getElementById(id);
      if (el && el.value) {
        el.dataset.auto = '1';
        el.addEventListener('input', () => { delete el.dataset.auto; el.style.borderColor = ''; el.style.background = ''; }, { once: true });
      }
    }
    OfferPrep._clauses = [];
    OfferPrep._coBuyer = null;
    OfferPrep.suggestClosing();
    OfferPrep.render();
    const sel = document.getElementById('of-client');
    if (sel) sel.addEventListener('change', () => OfferPrep.loadCoBuyer(sel.value));
    const od = document.getElementById('of-date');
    if (od) od.addEventListener('input', () => { OfferPrep.suggestClosing(); OfferPrep.render(); });
    // Clauses and co-buyer arrive after the first draw; both are optional.
    try {
      const { data, error } = await db.from('offer_clauses').select('*')
        .eq('agent_id', currentAgent.id).eq('status', 'approved').order('sort_order');
      if (!error) OfferPrep._clauses = data || [];
    } catch (_) { /* migration 133 not run yet: no clauses */ }
    await OfferPrep.loadCoBuyer(clientId);
    OfferPrep.render();
  },

  async loadCoBuyer(clientId) {
    OfferPrep._coBuyer = null;
    if (clientId && typeof CoBuyer !== 'undefined' && CoBuyer.get) {
      try { OfferPrep._coBuyer = await CoBuyer.get(clientId); } catch (_) { /* optional */ }
    }
    const el = document.getElementById('of-cobuyer');
    if (el) el.innerHTML = OfferPrep._coBuyerHtml();
  },

  _coBuyerHtml() {
    const n = OfferPrep._coBuyer && OfferPrep._coBuyer.name;
    return n ? `Co-buyer: <strong style="color:var(--text1);">${OfferPrep.esc(n)}</strong>` : '';
  },

  suggestClosing() {
    if (OfferPrep._closingTouched || typeof DealDates === 'undefined') return;
    const t = OfferPrep._terms;
    const base = OfferPrep.closingBase(t, document.getElementById('of-date')?.value || DealDates.today());
    const s = DealDates.suggest(base, { ...t, closing_date: undefined }, DealDates.defaultsFor(currentAgent));
    if (s) { t.closing_date = s.closing.date; OfferPrep._closingNote = s.closing.note; }
  },

  // Chip and field handlers. Toggles re-draw; typing does not (keeps focus).
  toggle(key) {
    const t = OfferPrep._terms;
    t[key] = !t[key];
    OfferPrep._touch(key);
    if (['inspection', 'is_new_build'].includes(key)) OfferPrep.suggestClosing();
    OfferPrep.render();
  },
  setType(isNewBuild) {
    OfferPrep._terms.is_new_build = !!isNewBuild;
    OfferPrep._touch('is_new_build');
    OfferPrep.suggestClosing();
    OfferPrep.render();
  },
  setField(key, value, redraw = false) {
    const t = OfferPrep._terms;
    OfferPrep._touch(key);
    if (key === 'closing_date') OfferPrep._closingTouched = true;
    if (['inspection_days', 'financing_days'].includes(key)) value = parseInt(value, 10) || undefined;
    t[key] = value === '' ? undefined : value;
    if (key === 'inspection_days' || key === 'irrevocable_date') OfferPrep.suggestClosing();
    if (redraw) OfferPrep.render();
    else OfferPrep._renderClauses();
  },
  toggleAppliance(item) {
    const t = OfferPrep._terms;
    const list = t.appliances || (t.appliances = []);
    OfferPrep._touch('appliances');
    const i = list.findIndex(a => a.item === item);
    if (i >= 0) list.splice(i, 1); else list.push({ item, count: 1 });
    OfferPrep.render();
  },
  stepAppliance(item, delta) {
    const a = (OfferPrep._terms.appliances || []).find(x => x.item === item);
    if (!a) return;
    OfferPrep._touch('appliances');
    a.count = Math.max(1, Math.min(20, (a.count || 1) + delta));
    OfferPrep.render();
  },
  addOtherAppliance() {
    const input = document.getElementById('of-appl-other');
    const name = String(input?.value || '').trim().slice(0, 60);
    if (!name) return;
    OfferPrep._touch('appliances');
    const list = OfferPrep._terms.appliances || (OfferPrep._terms.appliances = []);
    if (!list.some(a => a.item.toLowerCase() === name.toLowerCase())) list.push({ item: name, count: 1 });
    OfferPrep.render();
  },
  // Borrow the MLS reader (js/mlsdrop.js) for an offer that did not start
  // from a viewing. Nothing is saved: the fields are filled and highlighted.
  readMls(ev) {
    const file = ev.target?.files?.[0];
    ev.target.value = '';
    if (!file || typeof MLSDrop === 'undefined') return;
    MLSDrop._fill = OfferPrep.fillFromMls;
    MLSDrop.intake([file]);
  },
  fillFromMls(x) {
    const set = (id, val) => {
      if (!val) return;
      const el = document.getElementById(id);
      if (!el) return;
      el.value = val;
      el.style.borderColor = 'var(--success)';
      el.style.background = 'rgba(22,163,74,0.07)';
    };
    const digits = v => String(v || '').replace(/[^0-9]/g, '');
    set('of-address', x.property_address);
    set('of-mls', digits(x.mls_number));
    set('of-listprice', digits(x.list_price));
    // Size and listing office travel with the offer, ready for Make a post
    if (typeof MLSDrop !== 'undefined') OfferPrep._terms.home = MLSDrop.home(x);
    // The sheet is not filed with an offer (only bookings keep it)
    if (typeof MLSDrop !== 'undefined') setTimeout(() => { MLSDrop._file = null; MLSDrop._read = false; }, 0);
    if (x.property_type === 'new_build' || x.property_type === 'existing_home') {
      OfferPrep._terms.is_new_build = x.property_type === 'new_build';
      OfferPrep.suggestClosing();
      const msg = document.getElementById('mls-msg')?.innerHTML;
      OfferPrep.render();
      const box = document.getElementById('mls-msg');
      if (box && msg) box.innerHTML = msg;
    }
  },

  tickClause(id, on) {
    OfferPrep._overrides[id] = !!on;
    OfferPrep._renderClauses();
  },

  // What Offers.save stores in offers.offer_terms
  collect() {
    const t = { ...OfferPrep._terms };
    if (!OfferPrep.appliancesShown(t)) delete t.appliances;
    // Store only what applies: no days for a condition that is off, no
    // builder flag on a resale, no sale date without the sale condition.
    if (!t.inspection) delete t.inspection_days;
    if (!t.financing) delete t.financing_days;
    if (!t.is_new_build) delete t.builder_includes_appliances;
    if (!t.sale_of_property) delete t.sale_date;
    t.selected_clause_ids = OfferPrep.clauseRows(OfferPrep._clauses, t, OfferPrep._overrides)
      .filter(r => r.ticked).map(r => r.clause.key || r.clause.id);
    return typeof DealDates !== 'undefined' ? DealDates.cleanTerms(t) : t;
  },

  render() {
    const el = document.getElementById('of-terms');
    if (!el || !OfferPrep._terms) return;
    const t = OfferPrep._terms;
    const e = OfferPrep.esc;
    const chip = (on, label, onclick, title = '') => `
      <button type="button" class="op-chip${on ? ' on' : ''}" onclick="${onclick}" ${title ? `title="${e(title)}"` : ''}
        aria-pressed="${on ? 'true' : 'false'}">${on ? '✓ ' : ''}${label}</button>`;
    const days = (key, val) => `<input class="op-days" type="number" min="1" max="60" value="${e(val || '')}"
        onclick="event.stopPropagation()" oninput="OfferPrep.setField('${key}', this.value)" aria-label="days"> days`;
    const appl = OfferPrep.appliancesShown(t);
    const owned = new Map((t.appliances || []).map(a => [a.item, a]));
    const allItems = [...OfferPrep.APPLIANCES, ...[...owned.keys()].filter(k => !OfferPrep.APPLIANCES.includes(k))];

    el.innerHTML = `
      <div class="op-head">Offer terms <span>(for your WEBForms entry)</span></div>
      <div class="op-sub">For your records. Write the offer in WEBForms and sign it in SkySlope.</div>
      <div id="of-cobuyer" class="op-sub" style="margin-top:2px;">${OfferPrep._coBuyerHtml()}</div>
      ${typeof MLSDrop !== 'undefined' ? `
        <div class="op-sub" style="margin-top:6px;">
          <button type="button" class="op-chip" onclick="document.getElementById('of-mls-file').click()">📄 Read MLS sheet</button>
          <input type="file" id="of-mls-file" accept="application/pdf,image/jpeg,image/png,image/webp" style="display:none" onchange="OfferPrep.readMls(event)">
          <span>fills the address, MLS number, price and type</span>
        </div>
        <div id="mls-msg" style="margin-top:6px;"></div>` : ''}

      <div class="op-row">
        ${chip(!t.is_new_build, 'Resale', 'OfferPrep.setType(false)')}
        ${chip(t.is_new_build, 'New build', 'OfferPrep.setType(true)')}
      </div>

      <div class="op-grid">
        <label>Deposit $<input class="form-input" type="number" min="0" step="100" value="${e(t.deposit_amount ?? '')}"
          oninput="OfferPrep.setField('deposit_amount', this.value)"></label>
        <label>Deposit due<input class="form-input" type="date" value="${e(t.deposit_due || '')}"
          oninput="OfferPrep.setField('deposit_due', this.value)"></label>
        <label>Irrevocable until<input class="form-input" type="date" value="${e(t.irrevocable_date || '')}"
          onchange="OfferPrep.setField('irrevocable_date', this.value, true)"></label>
        <label>Time<input class="form-input" type="time" value="${e(t.irrevocable_time || '')}"
          oninput="OfferPrep.setField('irrevocable_time', this.value)"></label>
      </div>

      <div class="op-label">Conditions</div>
      <div class="op-row">
        <span class="op-chip${t.inspection ? ' on' : ''}" role="button" tabindex="0" onclick="OfferPrep.toggle('inspection')">${t.inspection ? '✓ ' : ''}Inspection${t.inspection ? ' ' + days('inspection_days', t.inspection_days) : ''}</span>
        <span class="op-chip${t.financing ? ' on' : ''}" role="button" tabindex="0" onclick="OfferPrep.toggle('financing')">${t.financing ? '✓ ' : ''}Financing${t.financing ? ' ' + days('financing_days', t.financing_days) : ''}</span>
        ${chip(t.sale_of_property, "Sale of my client's property", "OfferPrep.toggle('sale_of_property')")}
      </div>
      ${t.sale_of_property ? `<div class="op-grid" style="grid-template-columns:1fr;"><label>Sale condition date<input class="form-input" type="date" value="${e(t.sale_date || '')}"
          oninput="OfferPrep.setField('sale_date', this.value)"></label></div>` : ''}

      ${t.is_new_build ? `<div class="op-row">${chip(t.builder_includes_appliances, 'Builder includes appliances', "OfferPrep.toggle('builder_includes_appliances')")}</div>` : ''}
      ${appl ? `
        <div class="op-label">Appliances included</div>
        <div class="op-row">
          ${allItems.map(item => {
            const a = owned.get(item);
            return a
              ? `<span class="op-chip on"><span role="button" tabindex="0" onclick="OfferPrep.toggleAppliance('${e(item)}')">✓ ${e(item)}</span>
                   <button type="button" class="op-step" onclick="OfferPrep.stepAppliance('${e(item)}',-1)" aria-label="fewer">−</button>${a.count}<button type="button" class="op-step" onclick="OfferPrep.stepAppliance('${e(item)}',1)" aria-label="more">+</button></span>`
              : chip(false, e(item), `OfferPrep.toggleAppliance('${e(item)}')`);
          }).join('')}
          <span class="op-other"><input id="of-appl-other" class="form-input" placeholder="Other" maxlength="60"
            onkeydown="if(event.key==='Enter'){event.preventDefault();OfferPrep.addOtherAppliance();}"><button type="button" class="op-step" onclick="OfferPrep.addOtherAppliance()" aria-label="add">+</button></span>
        </div>` : ''}

      <div class="op-label">Also</div>
      <div class="op-row">
        ${chip(t.survey_rpr, 'Survey / RPR', "OfferPrep.toggle('survey_rpr')")}
        ${chip(t.walkthrough, 'Walk-through', "OfferPrep.toggle('walkthrough')")}
        ${chip(t.garbage_bins_stay, 'Garbage bins stay', "OfferPrep.toggle('garbage_bins_stay')")}
      </div>

      <div class="op-grid" style="grid-template-columns:1fr;">
        <label>Closing date<input class="form-input" type="date" value="${e(t.closing_date || '')}"
          oninput="OfferPrep.setField('closing_date', this.value)"></label>
        ${!OfferPrep._closingTouched && OfferPrep._closingNote ? `<div class="op-sub">Suggested: ${e(OfferPrep._closingNote)}, if accepted ${t.irrevocable_date ? 'by the irrevocable date' : 'on the offer date'}.</div>` : ''}
        <label>Extra clause<textarea class="form-input" rows="2" placeholder="Anything else for this offer"
          oninput="OfferPrep.setField('extra_clause_text', this.value)">${e(t.extra_clause_text || '')}</textarea></label>
      </div>

      <div id="of-clauses"></div>`;
    OfferPrep._renderClauses();
  },

  _renderClauses() {
    const el = document.getElementById('of-clauses');
    if (!el) return;
    const rows = OfferPrep.clauseRows(OfferPrep._clauses, OfferPrep._terms, OfferPrep._overrides);
    if (!rows.length) {
      el.innerHTML = `<div class="op-sub" style="margin-top:8px;">No approved clauses yet. Approve your clause wording in Settings, Offer clauses.</div>`;
      return;
    }
    const e = OfferPrep.esc;
    el.innerHTML = `<div class="op-label">Your clauses</div>` + rows.map(r => `
      <label class="op-clause">
        <input type="checkbox" ${r.ticked ? 'checked' : ''} onchange="OfferPrep.tickClause('${e(r.clause.id)}', this.checked)">
        <span><strong>${e(r.clause.title)}</strong><br>${e(r.text).replace(/\[([a-z_]+)\]/g, '<mark>[$1]</mark>')}</span>
      </label>`).join('');
  },

  // ── UI: Settings, Offer clauses ────────────────────────────────────────────
  async renderSettings() {
    const el = typeof document !== 'undefined' && document.getElementById('settings-offer-clauses');
    if (!el || !currentAgent?.id) return;
    const e = OfferPrep.esc;
    const { data, error } = await db.from('offer_clauses').select('*')
      .eq('agent_id', currentAgent.id).order('sort_order');
    const head = `
      <div class="settings-card-title">📝 Offer clauses</div>
      <div class="settings-card-sub">Your own wording, lined up for your WEBForms entry. DealFlow does not write or sign offers. Only approved clauses show on the offer form. Placeholders like [appliance_list] are filled from the offer.</div>`;
    if (error) {
      el.innerHTML = head + `<div style="font-size:13px;color:var(--text2);margin-top:12px;">Offer clauses need migration 133 in the database first.</div>`;
      return;
    }
    const opts = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${e(v)}</option>`).join('');
    const status = { draft: 'Draft (not used yet)', approved: 'Approved', retired: 'Retired' };
    const applies = { buy: 'Buyer offers', new_build: 'New builds only', all: 'All offers', sell: 'Seller side' };
    const row = c => `
      <div class="op-set-row" data-id="${e(c.id)}">
        <div style="display:grid;grid-template-columns:1fr 90px;gap:8px;">
          <input class="form-input" data-f="title" value="${e(c.title)}" placeholder="Title">
          <input class="form-input" data-f="sort_order" type="number" value="${e(c.sort_order)}" title="Order">
        </div>
        <textarea class="form-input" data-f="body" rows="3" style="margin-top:6px;">${e(c.body)}</textarea>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;margin-top:6px;align-items:center;">
          <select class="form-input form-select" data-f="trigger" title="Ticked by">${opts(OfferPrep.TRIGGERS, c.trigger)}</select>
          <select class="form-input form-select" data-f="applies_to" title="Used on">${opts(applies, c.applies_to)}</select>
          <select class="form-input form-select" data-f="status" title="Status">${opts(status, c.status)}</select>
          <button class="btn btn-primary btn-sm" onclick="OfferPrep.saveClause('${e(c.id)}')">Save</button>
        </div>
        <div class="op-set-msg" style="font-size:12px;margin-top:4px;"></div>
      </div>`;
    el.innerHTML = head + `
      <div style="margin-top:12px;">${(data || []).map(row).join('') || '<div class="op-sub">No clauses yet.</div>'}</div>
      <button class="btn btn-outline" style="margin-top:12px;" onclick="OfferPrep.addClause()">+ Add a clause</button>`;
  },

  async saveClause(id) {
    const box = document.querySelector(`.op-set-row[data-id="${CSS.escape(id)}"]`);
    if (!box) return;
    const val = f => box.querySelector(`[data-f="${f}"]`)?.value ?? '';
    const msg = box.querySelector('.op-set-msg');
    const patch = {
      title: val('title').trim(), body: val('body').trim(),
      trigger: val('trigger'), applies_to: val('applies_to'), status: val('status'),
      sort_order: parseInt(val('sort_order'), 10) || 0, updated_at: new Date().toISOString(),
    };
    if (!patch.title || !patch.body) { msg.style.color = 'var(--red)'; msg.textContent = 'A clause needs a title and wording.'; return; }
    const { error } = await db.from('offer_clauses').update(patch).eq('id', id).eq('agent_id', currentAgent.id);
    msg.style.color = error ? 'var(--red)' : 'var(--green)';
    msg.textContent = error ? 'Could not save: ' + error.message : (patch.status === 'approved' ? 'Saved. It now shows on the offer form.' : 'Saved.');
  },

  async addClause() {
    const key = 'clause_' + Date.now().toString(36);
    const { error } = await db.from('offer_clauses').insert({
      agent_id: currentAgent.id, key, title: 'New clause', body: 'Your wording here.',
      applies_to: 'buy', trigger: 'manual', default_on: false, status: 'draft', sort_order: 99,
    });
    if (error) { App.toast('Could not add: ' + error.message, 'var(--red)'); return; }
    OfferPrep.renderSettings();
  },
};

if (typeof window !== 'undefined') window.OfferPrep = OfferPrep;
