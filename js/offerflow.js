// js/offerflow.js
// Smart Offer Builder, Step 4: the review screen before an offer is saved, the
// Offer Prep Sheet, the "Sent through SkySlope" / "Signed" records, and the
// signed-copy upload.
//
// WHAT THIS IS NOT: DealFlow never writes, fills, sends or signs an offer.
// Maxwell writes every offer in WEBForms and signs it in SkySlope; SkySlope
// keeps the official signed file. Here:
//   - the review screen checks his own values before they are saved;
//   - the Prep Sheet lines up those values (and his approved clause wording,
//     never the form's own text) in WEBForms order, each with a Copy button;
//   - "Sent" and "Signed" record dates (shown on the client portal timeline
//     once the deal exists, migration 134);
//   - the signed copy he uploads is a working copy in the private deal-docs
//     bucket, and the client email it triggers is only a DRAFT in Approvals.
//
// The pure rules (top half) are unit tested in tests/unit/offerflow.test.js.

const OfferFlow = {

  // ── Pure rules ────────────────────────────────────────────────────────────

  // What must be filled before an offer is saved. form: { clientId, address,
  // amount }, t: offer terms. Returns [{ key, label }] still missing.
  missing(form, t) {
    const f = form || {}, tt = t || {};
    const out = [];
    const need = (ok, key, label) => { if (!ok) out.push({ key, label }); };
    need(!!f.clientId, 'client', 'Client');
    need(!!String(f.address || '').trim(), 'address', 'Property address');
    need(Number(f.amount) > 0, 'amount', 'Offer price');
    need(Number(tt.deposit_amount) > 0, 'deposit_amount', 'Deposit amount');
    need(!!tt.irrevocable_date, 'irrevocable_date', 'Irrevocable date');
    need(!!tt.irrevocable_time, 'irrevocable_time', 'Irrevocable time');
    need(!!tt.closing_date, 'closing_date', 'Closing date');
    if (tt.inspection) need(Number(tt.inspection_days) > 0, 'inspection_days', 'Inspection days');
    if (tt.financing) need(Number(tt.financing_days) > 0, 'financing_days', 'Financing days');
    if (tt.sale_of_property) need(!!tt.sale_date, 'sale_date', 'Sale condition date');
    return out;
  },

  money(n) {
    const v = Number(n);
    return Number.isFinite(v) && v > 0 ? '$' + v.toLocaleString('en-CA', { maximumFractionDigits: 2 }) : '';
  },

  // 'YYYY-MM-DD' to 'Tue 1 Dec 2026'; '' when missing
  day(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    if (!m) return '';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
    const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${wd} ${d.getUTCDate()} ${mo} ${m[1]}`;
  },

  // '17:00' to '5:00 PM'
  time(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (!m) return '';
    const h = +m[1];
    return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
  },

  // Numbered clauses, ready to paste: "1. ...\n2. ...", extra clause last
  clausesNumbered(texts, extra) {
    const all = [...(texts || []).map(s => String(s || '').trim()).filter(Boolean)];
    if (String(extra || '').trim()) all.push(String(extra).trim());
    return all.map((s, i) => `${i + 1}. ${s}`).join('\n');
  },

  // The Offer Prep Sheet lines, in the order Maxwell fills WEBForms.
  // ctx: { buyers: [names], address, mls, price, terms, clauseTexts: [strings] }
  // Returns [{ n, label, value }]; value '' means not set.
  prepRows(ctx) {
    const c = ctx || {}, t = c.terms || {};
    const conds = [];
    if (t.inspection) conds.push(`Inspection: ${t.inspection_days} days`);
    if (t.financing) conds.push(`Financing: ${t.financing_days} days`);
    if (t.sale_of_property) conds.push(`Sale of buyer's property: by ${OfferFlow.day(t.sale_date) || '[date]'}`);
    const appliances = (typeof OfferPrep !== 'undefined') ? OfferPrep.applianceList(t) : '';
    const irr = [OfferFlow.day(t.irrevocable_date), OfferFlow.time(t.irrevocable_time)].filter(Boolean).join(', ');
    return [
      { n: 1, label: 'Buyer(s)', value: (c.buyers || []).filter(Boolean).join(' and ') },
      { n: 2, label: 'Property address', value: [c.address, c.mls ? `MLS ${c.mls}` : ''].filter(Boolean).join(' · ') },
      { n: 3, label: 'Purchase price', value: OfferFlow.money(c.price) },
      { n: 4, label: 'Deposit', value: [OfferFlow.money(t.deposit_amount), t.deposit_due ? `due ${OfferFlow.day(t.deposit_due)}` : ''].filter(Boolean).join(', ') },
      { n: 5, label: 'Irrevocable until', value: irr },
      { n: 6, label: 'Closing date', value: OfferFlow.day(t.closing_date) },
      { n: 7, label: 'Appliances included', value: appliances || (t.is_new_build && !t.builder_includes_appliances ? 'None (new build)' : '') },
      { n: 8, label: 'Exclusions', value: t.exclusions || '' },
      { n: 9, label: 'Conditions', value: conds.length ? conds.join('; ') : 'None' },
      { n: 10, label: 'Clauses', value: OfferFlow.clausesNumbered(c.clauseTexts, t.extra_clause_text) },
    ];
  },

  // The client's draft email after the signed copy is uploaded. Plain text,
  // no signature (added at queue time). ctx: { firstName, address, terms,
  // defaults } where defaults are the Settings day counts.
  signedEmail(ctx) {
    const c = ctx || {}, t = c.terms || {};
    const lines = [];
    const irr = [OfferFlow.day(t.irrevocable_date), OfferFlow.time(t.irrevocable_time)].filter(Boolean).join(' at ');
    if (irr) lines.push(`• The sellers have until ${irr} to respond.`);
    const conds = [];
    if (t.financing) conds.push(`financing within ${t.financing_days} days`);
    if (t.inspection) conds.push(`the home inspection within ${t.inspection_days} days`);
    if (t.sale_of_property && t.sale_date) conds.push(`the sale of your home by ${OfferFlow.day(t.sale_date)}`);
    if (conds.length) lines.push(`• If it is accepted, we will have ${conds.join(', ').replace(/, ([^,]*)$/, ' and $1')} of acceptance.`);
    if (t.closing_date) lines.push(`• Closing is planned for ${OfferFlow.day(t.closing_date)}.`);
    const subject = `Your signed offer for ${c.address || 'the property'}`;
    const body = [
      `Hi ${c.firstName || 'there'},`,
      '',
      `Your offer on ${c.address || 'the property'} is signed and has been presented. A copy is attached for your records.`,
      ...(lines.length ? ['', 'What happens next:', ...lines] : []),
      '',
      'I will be in touch as soon as I hear back.',
    ].join('\n');
    return { subject, body };
  },

  // ── UI: the review screen on Record Offer ──────────────────────────────────
  // "Review" replaces Save Offer. The form is hidden and a summary shown; Save
  // stays disabled while anything required is blank. Back returns to the form.
  review() {
    const form = document.getElementById('modal-body');
    if (!form || typeof OfferPrep === 'undefined' || !OfferPrep._terms) return Offers.save();
    const t = OfferPrep.collect();
    const g = id => document.getElementById(id);
    const clientSel = g('of-client');
    const f = { clientId: clientSel?.value, address: g('of-address')?.value, amount: g('of-amount')?.value };
    const miss = OfferFlow.missing(f, t);
    const missKeys = new Set(miss.map(m => m.key));
    const auto = OfferPrep._auto || new Set();
    const isAutoInput = id => { const el = g(id); return !!(el && (el.dataset.auto === '1' || el.style.borderColor)); };
    const e = OfferPrep.esc;
    const row = (label, value, key, isAuto) => {
      const red = missKeys.has(key);
      return `<div class="ofr-row${red ? ' red' : ''}${!red && isAuto ? ' auto' : ''}">
        <span class="ofr-l">${label}</span>
        <span class="ofr-v">${red ? 'Required' : e(value || 'Not set')}${!red && isAuto ? ' <em>filled for you</em>' : ''}</span></div>`;
    };
    const clientName = clientSel?.selectedOptions?.[0]?.textContent || '';
    const conds = OfferPrep.conditionsText(t) || 'None';
    const clauses = OfferPrep.clauseRows(OfferPrep._clauses, t, OfferPrep._overrides).filter(r => r.ticked);
    const html = `
      <div id="of-review">
        <div class="modal-title">Review offer</div>
        <div class="op-sub" style="margin-bottom:10px;">Check every value before saving. Highlighted values were filled for you. You will still write and sign the offer in WEBForms and SkySlope.</div>
        ${row('Client', clientSel?.value ? clientName : '', 'client', false)}
        ${row('Property address', f.address, 'address', isAutoInput('of-address'))}
        ${row('MLS number', g('of-mls')?.value, 'mls', isAutoInput('of-mls'))}
        ${row('Offer price', OfferFlow.money(f.amount), 'amount', false)}
        ${row('Deposit', [OfferFlow.money(t.deposit_amount), t.deposit_due ? 'due ' + OfferFlow.day(t.deposit_due) : ''].filter(Boolean).join(', '), 'deposit_amount', false)}
        ${row('Irrevocable date', OfferFlow.day(t.irrevocable_date), 'irrevocable_date', false)}
        ${row('Irrevocable time', OfferFlow.time(t.irrevocable_time), 'irrevocable_time', false)}
        ${row('Closing date', OfferFlow.day(t.closing_date), 'closing_date', auto.has('closing_date'))}
        ${row('Type', t.is_new_build ? 'New build' : 'Resale', 'type', auto.has('is_new_build'))}
        ${row('Conditions', conds, missKeys.has('inspection_days') ? 'inspection_days' : missKeys.has('financing_days') ? 'financing_days' : 'conditions', auto.has('inspection') && auto.has('financing'))}
        ${t.sale_of_property ? row('Sale condition date', OfferFlow.day(t.sale_date), 'sale_date', false) : ''}
        ${row('Appliances', OfferPrep.applianceList(t) || 'None', 'appliances', auto.has('appliances'))}
        ${row('Also', [t.survey_rpr && 'Survey / RPR', t.walkthrough && 'Walk-through', t.garbage_bins_stay && 'Garbage bins stay'].filter(Boolean).join(', ') || 'None', 'also', auto.has('survey_rpr') && auto.has('walkthrough') && auto.has('garbage_bins_stay'))}
        ${row('Clauses', clauses.length ? clauses.map((r, i) => `${i + 1}. ${r.clause.title}`).join('  ') : 'None', 'clauses', false)}
        ${t.extra_clause_text ? row('Extra clause', t.extra_clause_text, 'extra', false) : ''}
        ${miss.length ? `<div class="ofr-warn">Fill in ${miss.length} required value${miss.length === 1 ? '' : 's'} to save: ${miss.map(m => e(m.label)).join(', ')}.</div>` : ''}
        <div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;margin-top:12px;">
          <button class="btn btn-outline" onclick="OfferFlow.backToForm()">Back</button>
          <button class="btn btn-primary" ${miss.length ? 'disabled title="Fill in the required values first"' : ''} onclick="OfferFlow.saveReviewed()">Save Offer</button>
        </div>
        <div id="of-review-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
      </div>`;
    // Hide the form's own children, show the review in their place
    OfferFlow._hidden = [...form.children].filter(ch => ch.style.display !== 'none');
    OfferFlow._hidden.forEach(ch => { ch.dataset.ofHide = '1'; ch.style.display = 'none'; });
    form.insertAdjacentHTML('beforeend', html);
    form.scrollTop = 0;
  },

  backToForm() {
    document.getElementById('of-review')?.remove();
    document.querySelectorAll('[data-of-hide="1"]').forEach(ch => { ch.style.display = ''; delete ch.dataset.ofHide; });
  },

  async saveReviewed() {
    // Offers.save reads the (hidden) form and writes its status into
    // #of-status-msg; mirror it on the review screen.
    const btns = document.querySelectorAll('#of-review button');
    btns.forEach(b => { b.disabled = true; });
    const msg = document.getElementById('of-review-msg');
    if (msg) msg.textContent = 'Saving...';
    await Offers.save();
    const status = document.getElementById('of-status-msg')?.textContent;
    if (msg && status && status !== 'Saving...') { msg.textContent = status; btns.forEach(b => { b.disabled = false; }); }
  },

  // ── UI: block on the offer window (Offers.openDetail) ──────────────────────
  detailBlock(o) {
    if (!o) return '';
    const e = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const id = e(o.id);
    const sent = o.sent_skyslope_at, signed = o.signed_at;
    return `
      <div class="ofd-box">
        <div class="ofd-title">WEBForms and SkySlope</div>
        <div class="op-sub" style="margin-bottom:8px;">Write the offer in WEBForms and sign it in SkySlope. These buttons only keep your record.</div>
        <div class="ofd-grid">
          <button class="btn btn-outline btn-sm" onclick="OfferFlow.prepSheet('${id}')">📋 Offer Prep Sheet</button>
          <button class="btn btn-outline btn-sm" onclick="OfferFlow.markDate('${id}','sent_skyslope_at')">📨 ${sent ? 'Sent ' + e(OfferFlow.day(sent)) : 'Sent through SkySlope'}</button>
          <button class="btn btn-outline btn-sm" onclick="OfferFlow.markDate('${id}','signed_at')">✍️ ${signed ? 'Signed ' + e(OfferFlow.day(signed)) : 'Signed'}</button>
          ${o.signed_doc_path
            ? `<button class="btn btn-outline btn-sm" onclick="OfferFlow.viewSigned('${id}')">📄 Signed copy</button>`
            : `<button class="btn btn-outline btn-sm" onclick="document.getElementById('ofd-file-${id}').click()">⬆️ Upload signed copy</button>`}
        </div>
        <input type="file" id="ofd-file-${id}" accept=".pdf,application/pdf" style="display:none" onchange="OfferFlow.uploadSigned('${id}', this)">
        ${o.signed_doc_path && o.status !== 'Accepted' && typeof AIFlow !== 'undefined'
          ? `<button class="btn btn-sm" style="margin-top:8px;width:100%;background:var(--accent);color:#fff;" onclick="AIFlow.fromOffer('${id}')">🤖 Build the deal from this signed copy</button>` : ''}
        ${o.signed_doc_path ? `<div class="op-sub" style="margin-top:6px;">Working copy on file: ${e(o.signed_doc_name || 'signed offer')}. SkySlope keeps the official file.
          <a href="#" onclick="event.preventDefault();document.getElementById('ofd-file-${id}').click()">Replace</a></div>` : ''}
      </div>`;
  },

  _offer(id) { return (Offers.all || []).find(x => x.id === id); },

  markDate(id, field) {
    const o = OfferFlow._offer(id);
    if (!o) return;
    const label = field === 'signed_at' ? 'Signed on' : 'Sent through SkySlope on';
    const cur = o[field] || (typeof DealDates !== 'undefined' ? DealDates.today() : '');
    App.openModal(`
      <div class="modal-title">${label}</div>
      <div class="form-group"><input class="form-input" id="ofd-date" type="date" value="${cur}"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="OfferFlow.saveDate('${id}','${field}')">Save</button>
        ${o[field] ? `<button class="btn btn-outline" onclick="OfferFlow.saveDate('${id}','${field}',true)">Clear</button>`
                   : `<button class="btn btn-outline" onclick="Offers.openDetail('${id}')">Cancel</button>`}
      </div>
      <div id="ofd-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>`);
  },

  async saveDate(id, field, clear = false) {
    const val = clear ? null : (document.getElementById('ofd-date')?.value || null);
    const { error } = await db.from('offers').update({ [field]: val, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) {
      const m = document.getElementById('ofd-msg');
      if (m) { m.style.color = 'var(--red)'; m.textContent = /sent_skyslope_at|signed_at/.test(error.message || '') ? 'Could not save: migration 134 has not been applied yet.' : 'Could not save: ' + error.message; }
      return;
    }
    const o = OfferFlow._offer(id);
    if (o) o[field] = val;
    Offers.openDetail(id);
  },

  async uploadSigned(id, input) {
    const file = input?.files?.[0];
    if (input) input.value = '';
    const o = OfferFlow._offer(id);
    if (!file || !o) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { App.toast('Choose the signed offer as a PDF', 'var(--yellow)'); return; }
    if (file.size > 20 * 1024 * 1024) { App.toast(`${file.name} is over 20 MB`, 'var(--red)'); return; }
    App.toast('Saving the signed copy...');
    const user = await App.getAuthUser();
    const folder = user?.id || currentAgent.id;   // storage rule: first folder = auth.uid()
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${folder}/offers/${o.id}/${Date.now()}-${safe}`;
    const { error: upErr } = await db.storage.from('deal-docs').upload(path, file);
    if (upErr) { App.toast('Could not save the file: ' + (upErr.message || 'denied'), 'var(--red)'); return; }
    const patch = { signed_doc_path: path, signed_doc_name: file.name, updated_at: new Date().toISOString() };
    if (!o.signed_at) patch.signed_at = typeof DealDates !== 'undefined' ? DealDates.today() : new Date().toISOString().slice(0, 10);
    const { error } = await db.from('offers').update(patch).eq('id', o.id);
    if (error) {
      App.toast(/signed_doc_path/.test(error.message || '') ? 'Saved the file, but migration 134 has not been applied yet.' : 'Could not record it: ' + error.message, 'var(--red)');
      return;
    }
    Object.assign(o, patch);
    await OfferFlow._queueClientDraft(o, file);
    Offers.openDetail(o.id);
  },

  // One DRAFT email to the client in Approvals, with the signed copy attached.
  // Nothing is sent until Maxwell approves it. The lawyer is NOT emailed here:
  // that happens on acceptance (and is held until financing when chosen).
  async _queueClientDraft(o, file) {
    let client = (typeof Clients !== 'undefined' ? Clients.all : []).find(c => c.id === o.client_id) || null;
    // The client list may not be loaded (or may be stale): read the row
    if ((!client || !client.email) && o.client_id) {
      const { data } = await db.from('clients').select('id, full_name, email, linked_client_id, cc_on_emails').eq('id', o.client_id).maybeSingle();
      if (data) client = { ...(client || {}), ...data };
    }
    const email = client?.email;
    if (!email || typeof Notify === 'undefined') { App.toast('Signed copy saved. No client email on file, so no draft was made.', 'var(--yellow)'); return; }
    const t = o.offer_terms || {};
    const firstName = String(client.full_name || o.client_name || '').trim().split(/\s+/)[0];
    const { subject, body } = OfferFlow.signedEmail({ firstName, address: o.property_address, terms: t });
    const sig = typeof EmailFormat !== 'undefined' ? `\n\n${EmailFormat.signaturePlain(currentAgent)}` : '';
    const b64 = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] || '');
      r.onerror = rej;
      r.readAsDataURL(file);
    });
    // A couple buying together: copy the co-buyer, the same way the lawyer email does
    let cc = null;
    if (typeof CoBuyer !== 'undefined' && CoBuyer.attach && CoBuyer.cc) {
      try { cc = CoBuyer.cc(null, await CoBuyer.attach(client, client.id)); } catch (_) { cc = null; }
    }
    await Notify.queue('Signed Offer 📨', client.id, client.full_name, email, subject, body + sig, o.id,
      null, null, cc, [{ filename: file.name, mime_type: 'application/pdf', data: b64 }]);
    App.toast('Signed copy saved. A draft for the client is waiting in Approvals.', 'var(--green)');
  },

  async viewSigned(id) {
    const o = OfferFlow._offer(id);
    if (!o?.signed_doc_path) return;
    const { data, error } = await db.storage.from('deal-docs').createSignedUrl(o.signed_doc_path, 300);
    if (error || !data?.signedUrl) { App.toast('Could not open the file', 'var(--red)'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  },

  // ── UI: Offer Prep Sheet ───────────────────────────────────────────────────
  async prepSheet(id) {
    const o = OfferFlow._offer(id);
    if (!o) return;
    const t = o.offer_terms || {};
    const client = (typeof Clients !== 'undefined' ? Clients.all : []).find(c => c.id === o.client_id);
    const buyers = [client?.full_name || o.client_name];
    if (typeof CoBuyer !== 'undefined' && CoBuyer.get && o.client_id) {
      try { const p = await CoBuyer.get(o.client_id); if (p?.name) buyers.push(p.name); } catch (_) { /* optional */ }
    }
    let clauseTexts = [];
    const keys = t.selected_clause_ids || [];
    if (keys.length) {
      const { data } = await db.from('offer_clauses').select('key, body, sort_order').eq('agent_id', currentAgent.id).in('key', keys);
      const vals = typeof OfferPrep !== 'undefined' ? OfferPrep.placeholderValues(t) : {};
      clauseTexts = (data || []).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
        .map(c => typeof OfferPrep !== 'undefined' ? OfferPrep.fillPlaceholders(c.body, vals) : c.body);
    }
    const rows = OfferFlow.prepRows({ buyers, address: o.property_address, mls: o.mls_number, price: o.offer_amount, terms: t, clauseTexts });
    OfferFlow._prep = rows;
    const e = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    App.openModal(`
      <div class="modal-title">Offer Prep Sheet</div>
      <div class="op-sub" style="margin-bottom:10px;">Your values in WEBForms order. Copy each into WEBForms. Seller details you type there. This is not the offer form.</div>
      ${!Object.keys(t).length ? `<div class="ofr-warn" style="margin-bottom:10px;">This offer was recorded before offer terms existed, so only the basics are here.</div>` : ''}
      ${rows.map((r, i) => `
        <div class="ofp-row">
          <div class="ofp-l">${r.n}. ${r.label}</div>
          <div class="ofp-v">${r.value ? e(r.value).replace(/\n/g, '<br>') : '<span style="color:var(--text3);">Not set</span>'}</div>
          ${r.value ? `<button class="btn btn-outline btn-sm" onclick="OfferFlow.copy(${i}, this)">${r.n === 10 ? 'Copy all clauses' : 'Copy'}</button>` : '<span></span>'}
        </div>`).join('')}
      <button class="btn btn-outline btn-block" style="margin-top:12px;" onclick="Offers.openDetail('${e(o.id)}')">Back to offer</button>`);
  },

  async copy(i, btn) {
    const r = (OfferFlow._prep || [])[i];
    if (!r) return;
    try {
      await navigator.clipboard.writeText(r.value);
      if (btn) { const was = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = was; }, 1200); }
    } catch (_) { App.toast('Could not copy. Select the text and copy it by hand.', 'var(--yellow)'); }
  },
};

if (typeof window !== 'undefined') window.OfferFlow = OfferFlow;
