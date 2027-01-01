// Maxwell DealFlow CRM — Offers & Pipeline Module
const Offers = {
  all: [],

  async load() {
    if (!currentAgent?.id) return;
    const { data } = await db.from('offers')
      .select('*, clients(full_name,email)')
      .eq('agent_id', currentAgent.id)
      .order('created_at', { ascending: false });
    Offers.all = data || [];

    // Detect orphan accepted offers — offer.status='Accepted' but NO pipeline row.
    // These happen when the dispatch modal got interrupted (refresh, navigate, etc.)
    // before Confirm & Send All was tapped.  Cache a Set of property addresses
    // that currently have a pipeline row so the UI can show a "Resume" affordance.
    Offers._pipelineAddresses = new Set();
    try {
      const { data: pRows } = await db.from('pipeline')
        .select('property_address')
        .eq('agent_id', currentAgent.id)
        .is('archived_at', null);
      (pRows || []).forEach(p => Offers._pipelineAddresses.add((p.property_address || '').trim().toLowerCase()));
    } catch (_) { /* non-fatal — orphan detection just shows for everyone */ }

    Offers.render(Offers.all);
    if (typeof PendingRequests !== 'undefined') PendingRequests.loadBadge();
  },

  // Returns true if an Accepted offer has no matching pipeline row
  isOrphanAccepted(o) {
    if (!o || o.status !== 'Accepted') return false;
    if (!Offers._pipelineAddresses) return false;
    const key = (o.property_address || '').trim().toLowerCase();
    return !Offers._pipelineAddresses.has(key);
  },

  // Re-open the dispatch modal for an Accepted offer that never made it to pipeline
  async resumeAcceptance(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) { App.toast('Offer not found', 'var(--red)'); return; }
    let client = null;
    if (o.client_id) {
      const { data } = await db.from('clients').select('*').eq('id', o.client_id).single();
      client = data;
    }
    if (!client) {
      // Build a minimal client object from what's on the offer
      client = { full_name: o.clients?.full_name || o.client_name, email: o.clients?.email || o.client_email, id: o.client_id || null };
    }
    App.toast('🔄 Resuming acceptance — finish + tap Confirm & Send All', 'var(--accent2)');
    Pipeline.askAcceptanceDetails(o, client);
  },

  filter(f, btn) {
    document.querySelectorAll('#screen-offers .btn').forEach(b => {
      b.className = b === btn ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    });
    const offersList   = document.getElementById('offers-list');
    const requestsList = document.getElementById('requests-list');
    if (f === 'requests') {
      if (offersList)   offersList.style.display   = 'none';
      if (requestsList) requestsList.style.display = 'block';
      PendingRequests.load();
      return;
    }
    if (offersList)   offersList.style.display   = 'block';
    if (requestsList) requestsList.style.display = 'none';
    const filtered = Offers.all.filter(o => {
      if (f === 'all') return true;
      if (f === 'submitted') return o.status === 'Submitted';
      if (f === 'accepted') return o.status === 'Accepted';
      if (f === 'pipeline') return ['Accepted','Conditions','Closing'].includes(o.status);
      return true;
    });
    Offers.render(filtered);
  },

  render(list) {
    const el = document.getElementById('offers-list');
    if (!list.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-icon">📄</div><div class="empty-text">No offers yet</div><div class="empty-sub">Tap + Offer to track an offer</div></div>`;
      return;
    }
    // Phase 2.B.3: map each status to a pill2 variant
    const statusPill = {
      Submitted: 'pill2-indigo',
      Accepted:  'pill2-green',
      Rejected:  'pill2-coral',
      Conditions:'pill2-amber',
      Closing:   'pill2-indigo'
    };
    el.innerHTML = list.map(o => {
      const isOrphan = Offers.isOrphanAccepted(o);
      // Inline resume affordance — shown directly on card so Maxwell sees it without opening detail
      const resumeBanner = isOrphan
        ? `<div style="margin-top:8px;padding:8px 10px;background:rgba(245,158,11,0.10);border:1px solid var(--yellow);border-radius:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;">
             <span style="color:var(--yellow);font-weight:600;">⚠️ Acceptance not finished — pipeline missing</span>
             <div style="display:flex;gap:6px;flex-shrink:0;">
               <button class="btn btn-sm" style="background:var(--yellow);color:#000;font-weight:700;padding:4px 10px;font-size:11px;" onclick="event.stopPropagation();Offers.resumeAcceptance('${o.id}')">🔄 Resume</button>
               <button class="btn btn-sm" style="background:var(--red);color:#fff;font-weight:700;padding:4px 9px;font-size:11px;" title="Delete this offer" onclick="event.stopPropagation();Offers.confirmDelete('${o.id}')">🗑️</button>
             </div>
           </div>`
        : '';
      return `
      <div class="card2" onclick="Offers.openDetail('${o.id}')" style="margin-bottom:10px;cursor:pointer;${isOrphan ? 'border-left:3px solid var(--yellow);' : ''}">
        <div class="card2-header" style="margin-bottom:6px;">
          <div class="card2-title" style="flex:1;margin-right:8px;">${o.property_address || '—'}</div>
          <span class="pill2 ${statusPill[o.status]||'pill2-neutral'}">${o.status}</span>
        </div>
        ${o.mls_number ? `<div style="font-size:11px;color:var(--text2);margin-bottom:4px;">MLS# ${App.esc(o.mls_number)}</div>` : ''}
        <div class="card2-sub" style="margin-bottom:8px;">👤 ${o.clients?.full_name||'—'}</div>
        <div style="display:flex;justify-content:space-between;font-size:13px;">
          <span style="color:var(--accent2);font-weight:700;">${App.fmtMoney(o.offer_amount)}</span>
          <span style="color:var(--text2);">${App.fmtDate(o.offer_date)}</span>
        </div>
        ${resumeBanner}
      </div>`;
    }).join('');
  },

  openAdd() {
    Offers._showForm(null, null);
  },

  // `seed` carries what is already known about the property, so an offer
  // prepared off a viewing does not make Maxwell re-key the address, the MLS
  // number and the price he read off the sheet ten minutes ago. Everything in
  // it is editable; it is a starting point, not a lock.
  openAddForClient(clientId, clientName, seed = null) {
    App.closeModal();
    setTimeout(() => Offers._showForm(clientId, clientName, seed), 300);
  },

  _showForm(clientId, clientName, seed = null) {
    // Local date, not UTC: after 8:30 pm in St. John's, toISOString() is
    // already tomorrow, which made the offer date default a day ahead.
    const _n = new Date();
    const today = `${_n.getFullYear()}-${String(_n.getMonth() + 1).padStart(2, '0')}-${String(_n.getDate()).padStart(2, '0')}`;
    // App.esc, NOT App.escAttr. escAttr escapes for a JavaScript string and
    // backslashes the apostrophe, which would put "St. John\'s NL" in the box
    // on most addresses in this city. This is an HTML attribute.
    const sv = k => App.esc(String((seed && seed[k] != null) ? seed[k] : ''));
    // Guests are labelled so the list can't be misread. A guest standing in for
    // a roster client (migration 097) shows who the offer will actually be
    // filed under, because picking them does NOT write the offer to them.
    const clientOptions = Clients.all.map(c => {
      const principal = c.is_guest && c.linked_client_id
        ? Clients.all.find(x => x.id === c.linked_client_id) : null;
      const tag = !c.is_guest ? ''
        : principal ? ` (guest, files under ${principal.full_name})` : ' (guest)';
      return `<option value="${c.id}" ${c.id===clientId?'selected':''}>${c.full_name}${tag}</option>`;
    }).join('');
    App.openModal(`
      <div class="modal-title">Record Offer</div>
      <div class="form-group">
        <label class="form-label">Client *</label>
        <select class="form-input form-select" id="of-client">
          <option value="">-- Select Client --</option>
          ${clientOptions}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Property Address *</label>
        <input class="form-input" id="of-address" placeholder="123 Main St, St. John's NL" value="${sv('address')}">
      </div>
      <div class="form-group">
        <label class="form-label">MLS Number <span style="color:var(--text2);font-weight:400;">(optional)</span></label>
        <input class="form-input" id="of-mls" placeholder="1284567" value="${sv('mls')}">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">List Price ($)</label>
          <input class="form-input" id="of-listprice" type="number" placeholder="399000" value="${sv('listPrice')}">
        </div>
        <div class="form-group">
          <label class="form-label">Offer Amount ($) *</label>
          <input class="form-input" id="of-amount" type="number" placeholder="390000">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Offer Date</label>
          <input class="form-input" id="of-date" type="date" value="${today}">
        </div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select class="form-input form-select" id="of-status">
            <option value="Submitted">Submitted</option>
            <option value="Accepted">Accepted ✅</option>
            <option value="Rejected">Rejected ❌</option>
            <option value="Conditions">Conditions</option>
          </select>
        </div>
      </div>
      <!-- Offer terms check-off (js/offerprep.js). Replaces the old free-text
           Conditions box and the Sale-of-home date: both now come from chips. -->
      <div id="of-terms" class="op-wrap"></div>
      <div class="form-group">
        <label class="form-label">Notes</label>
        <textarea class="form-input" id="of-notes" rows="2" placeholder="Agent notes..."></textarea>
      </div>
      <div class="form-group">
        <label class="form-label">⏰ When do you expect the seller to respond?</label>
        <input class="form-input" id="of-response-due" type="datetime-local">
        <div style="font-size:11px;color:var(--text2);margin-top:4px;">Optional — system will remind you at this time if no response is logged yet</div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">📄 Offer Letter <span style="color:var(--text2);font-weight:400;">(optional)</span></label>
          <input type="file" class="form-input" id="of-file-letter" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;">
        </div>
        <div class="form-group">
          <label class="form-label">🏦 Pre-Approval <span style="color:var(--text2);font-weight:400;">(optional)</span></label>
          <input type="file" class="form-input" id="of-file-preapp" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;">
        </div>
      </div>
      <div style="font-size:11px;color:var(--text2);margin-bottom:8px;">📁 Attached files are saved to this client's folder.</div>
      <button class="btn btn-primary btn-block" onclick="typeof OfferFlow !== 'undefined' ? OfferFlow.review() : Offers.save()">Review</button>
      <div id="of-status-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
    if (typeof OfferPrep !== 'undefined') OfferPrep.mount({ isNewBuild: seed?.propertyType === 'new_build' }, clientId);
  },

  async save() {
    // let, not const: a standing-in guest's offer is re-pointed at the client
    // they represent a few lines down.
    let clientId = document.getElementById('of-client').value;
    const address = document.getElementById('of-address').value.trim();
    const amount = document.getElementById('of-amount').value;
    if (!clientId || !address || !amount) {
      document.getElementById('of-status-msg').textContent = '⚠️ Client, address and amount required';
      return;
    }
    let client = Clients.all.find(c => c.id === clientId);

    // Standing-in guests (migration 097): the guest walked the property for
    // someone already on the roster, so the offer belongs to that person, not
    // to the guest. Redirect it before anything is written — the offer row,
    // the documents, the stage change and the email all follow clientId from
    // here down. The guest stays a guest and is copied on the mail instead
    // (see Notify.queue).
    if (client?.is_guest && client.linked_client_id) {
      const principal = Clients.all.find(c => c.id === client.linked_client_id);
      if (principal) {
        App.toast(`📄 Filing this offer under ${principal.full_name.split(' ')[0]}`);
        clientId = principal.id;
        client   = principal;
      }
    }

    const status = document.getElementById('of-status').value;
    const statusEl = document.getElementById('of-status-msg');
    statusEl.textContent = 'Saving...';

    const offerId = 'OFFER-' + Date.now();
    // Sale-of-property date (migration 113) is only sent when filled in, so an
    // offer without one still saves before that migration is run.
    // Offer terms from the check-off block (js/offerprep.js). The conditions
    // text and the sale date are built from the chips so older screens and
    // emails that read them keep working.
    const terms = (typeof OfferPrep !== 'undefined' && OfferPrep._terms) ? OfferPrep.collect() : null;
    const saleDate = terms && terms.sale_of_property ? (terms.sale_date || null) : null;
    const conditionsText = terms ? OfferPrep.conditionsText(terms) : '';
    const offerRow = {
      ...(saleDate ? { sale_condition_date: saleDate } : {}),
      ...(terms ? { offer_terms: terms, property_type: terms.is_new_build ? 'new_build' : 'existing_home' } : {}),
      offer_id: offerId,
      agent_id: currentAgent.id,
      client_id: clientId,
      property_address: address,
      mls_number: document.getElementById('of-mls')?.value.trim() || null,
      list_price: document.getElementById('of-listprice').value || null,
      offer_amount: amount,
      offer_date: document.getElementById('of-date').value,
      status: status,
      conditions: conditionsText,
      agent_notes: document.getElementById('of-notes').value.trim(),
      seller_response_due: document.getElementById('of-response-due')?.value ? new Date(document.getElementById('of-response-due').value).toISOString() : null,
      followup_notified: false
    };
    let { data, error } = await db.from('offers').insert(offerRow).select().single();
    // Migration 132 not run yet: save the offer without its terms rather than lose it.
    if (error && /offer_terms/.test(error.message || '')) {
      delete offerRow.offer_terms;
      ({ data, error } = await db.from('offers').insert(offerRow).select().single());
    }

    if (error) { statusEl.style.color='var(--red)'; statusEl.textContent = error.message; return; }

    // Phase 2b: file the offer letter + pre-approval into the client's folder,
    // tagged with the property. If the offer is rejected later, the letter gets
    // re-tagged "Offer Rejected" (see confirmRejection). Best-effort.
    const _letter = document.getElementById('of-file-letter')?.files?.[0];
    const _preapp = document.getElementById('of-file-preapp')?.files?.[0];
    if (_letter || _preapp) {
      const _u = await App.getAuthUser();
      const _uid = _u?.id || currentAgent.id;
      const letterStatus = status === 'Rejected' ? 'Offer Rejected' : status === 'Accepted' ? 'Accepted' : null;
      const fileToFolder = async (file, category, docStatus) => {
        if (!file) return;
        if (file.size > 20 * 1024 * 1024) { App.toast(`⚠️ ${file.name} over 20 MB — not saved to folder`, 'var(--yellow)'); return; }
        const safe = (file.name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `${_uid}/${clientId}/${Date.now()}-${safe}`;
        const { error: upErr } = await db.storage.from('client-docs').upload(path, file);
        if (upErr) { console.warn('[client folder] offer file skipped:', upErr.message || upErr); return; }
        await db.from('client_documents').insert({
          agent_id: _uid, client_id: clientId, category, source: 'offer',
          property_address: address, status: docStatus || null,
          file_path: path, file_name: file.name, file_size_bytes: file.size
        });
      };
      await fileToFolder(_letter, 'offer_letter', letterStatus);
      await fileToFolder(_preapp, 'preapproval', null);
    }

    await App.logActivity('OFFER_SUBMITTED', client?.full_name, client?.email,
      `Offer submitted: ${App.fmtMoney(amount)} on ${address}`, clientId);

    // Guest viewings (migration 088): writing an offer for someone settles the
    // question of whether they're a client. Promote silently so the roster and
    // consent record catch up without Maxwell having to remember the button.
    // A linked guest is deliberately excluded: the offer was just re-filed under
    // the client they stand in for, so there is nothing to promote.
    if (client?.is_guest && !client.linked_client_id && typeof Clients?.promoteGuest === 'function') {
      await Clients.promoteGuest(clientId, { silent: true });
    }

    // Update client stage
    if (client) {
      const stageMap = { Submitted:'Offers', Accepted:'Accepted', Conditions:'Conditions' };
      const newStage = stageMap[status];
      if (newStage) {
        await db.from('clients').update({ stage: newStage }).eq('id', clientId);
        Clients.load();
      }
    }

    // Queue notification emails for approval.
    // Note: do NOT call onOfferAccepted here even if status === 'Accepted' —
    // createFromOfferWithDates() (called via askAcceptanceDetails below) handles
    // that single source of truth. Calling it here would duplicate the email.
    if (typeof Notify !== "undefined" && client?.email) {
      await Notify.onOfferSubmitted(data, client);
    }

    // If accepted, ask for the closing details + commission, THEN create pipeline + commission row
    if (status === 'Accepted') {
      App.closeModal();
      Pipeline.askAcceptanceDetails(data, client);
      Offers.load(); App.loadOverview();
      return;
    }

    App.closeModal();
    App.toast('✅ Offer submitted!');
    Offers.load(); App.loadOverview();
  },

  async openDetail(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const statusColor = { Submitted:'var(--accent2)', Accepted:'var(--green)', Rejected:'var(--red)', Conditions:'var(--yellow)', Countered:'var(--purple)' };
    const isPending = ['Submitted','Conditions'].includes(o.status);
    // Countered offers ping-pong: whoever countered last is waiting on the other side.
    const lc = Offers.lastCounter(o);
    const lcMoney = lc.amount ? App.fmtMoney(lc.amount) : '';
    const lcAt = lcMoney ? ` at ${lcMoney}` : '';
    const lcOn = lcMoney ? ` ${lcMoney}` : ' the counter';
    App.openModal(`
      <div class="fw-800" style="font-size:16px;margin-bottom:2px;">${o.property_address}</div>
      ${o.mls_number ? `<div class="text-muted" style="font-size:12px;margin-bottom:2px;">MLS# ${App.esc(o.mls_number)}</div>` : ''}
      <div class="text-muted" style="font-size:13px;margin-bottom:14px;">👤 ${o.clients?.full_name||'—'}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">
        <div style="background:var(--bg);padding:10px;border-radius:8px;grid-column:1/-1;"><div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;">Offer Amount</div><div class="fw-800" style="font-size:22px;color:var(--green);">${App.fmtMoney(o.offer_amount)}</div></div>
        <div style="background:var(--bg);padding:8px;border-radius:8px;"><div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;">Status</div><div class="fw-700" style="color:${statusColor[o.status]||'var(--text2)'};">${o.status}</div></div>
        <div style="background:var(--bg);padding:8px;border-radius:8px;"><div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;">List Price</div><div class="fw-700">${App.fmtMoney(o.list_price)||'—'}</div></div>
        <div style="background:var(--bg);padding:8px;border-radius:8px;"><div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;">Offer Date</div><div class="fw-700">${App.fmtDate(o.offer_date)}</div></div>
      </div>
      ${o.conditions ? `<div style="background:var(--bg);border-radius:8px;padding:10px;margin-bottom:10px;"><div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:4px;">Conditions</div><div style="font-size:13px;">${App.esc(o.conditions)}</div></div>` : ''}
      ${o.agent_notes ? `<div style="background:var(--bg);border-radius:8px;padding:10px;margin-bottom:10px;"><div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:4px;">Notes</div><div style="font-size:13px;">${App.esc(o.agent_notes)}</div></div>` : ''}
      ${isPending ? `
      <div style="background:var(--bg2);border:2px solid var(--accent2);border-radius:10px;padding:14px;margin-bottom:10px;">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;">Seller Response?</div>
        ${o.seller_response_due ? `<div style="font-size:11px;color:var(--yellow);margin-bottom:10px;">⏰ Follow-up scheduled: <strong>${new Date(o.seller_response_due).toLocaleString()}</strong></div>` : ''}
        <div style="font-size:12px;color:var(--text2);margin-bottom:12px;">Select the seller's response to automatically notify your buyer:</div>
        <div style="display:grid;gap:8px;">
          <button class="btn btn-green" onclick="Offers.sellerAccepted('${o.id}')">✅ Seller Accepted — Offer is firm!</button>
          <button class="btn btn-outline" onclick="Offers.sellerCountered('${o.id}')" style="border-color:var(--purple);color:var(--purple);">🔄 Seller Countered — Enter counter amount</button>
          <button class="btn btn-red" onclick="Offers.sellerRejected('${o.id}')">❌ Seller Rejected — Notify buyer</button>
          <button class="btn btn-outline" onclick="Offers.snoozeFollowUp('${o.id}')" style="border-color:var(--yellow);color:var(--yellow);">⏳ Still Waiting — Set new reminder</button>
        </div>
      </div>` : o.status === 'Accepted' ? (
        Offers.isOrphanAccepted(o)
          ? `<div style="background:rgba(245,158,11,.1);border:2px solid var(--yellow);border-radius:10px;padding:14px;margin-bottom:10px;">
               <div style="font-size:13px;font-weight:700;color:var(--yellow);margin-bottom:6px;">⚠️ Acceptance not finished</div>
               <div style="font-size:12px;color:var(--text2);margin-bottom:10px;">This offer was marked Accepted but the dispatch modal didn't complete — no pipeline row exists yet.  Tap Resume to pick up where you left off (dates, documents, stakeholders).</div>
               <button class="btn btn-block" style="background:var(--yellow);color:#000;font-weight:700;" onclick="App.closeModal();Offers.resumeAcceptance('${o.id}')">🔄 Resume Acceptance</button>
             </div>`
          : `<div style="background:rgba(34,197,94,.1);border:1px solid var(--green);border-radius:10px;padding:12px;margin-bottom:10px;text-align:center;"><div style="font-size:20px;">🎉</div><div class="fw-700" style="color:var(--green);">Offer Accepted — Deal in Pipeline!</div></div>`
      ) : o.status === 'Rejected' ? `<div style="background:rgba(239,68,68,.1);border:1px solid var(--red);border-radius:10px;padding:12px;margin-bottom:10px;text-align:center;"><div class="fw-700" style="color:var(--red);">❌ Offer Rejected</div></div>` : o.status === 'Countered' ? `
      <div style="background:var(--bg2);border:2px solid var(--purple);border-radius:10px;padding:14px;margin-bottom:10px;">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;color:var(--purple);">🔄 ${lc.side === 'buyer' ? `Your buyer countered${lcAt} — what did the seller decide?` : `Seller countered${lcAt} — what does your buyer want to do?`}</div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:12px;">${lc.side === 'buyer' ? 'The ball is with the seller. Log their answer to move the deal forward.' : 'Your buyer can take this number, come back with their own, or walk away.'}</div>
        <div style="display:grid;gap:8px;">
          <button class="btn btn-green" onclick="Offers.counterAccepted('${o.id}')">✅ ${lc.side === 'buyer' ? 'Seller accepted' : 'Buyer accepted'}${lcOn} — finalize</button>
          <button class="btn btn-outline" style="border-color:var(--purple);color:var(--purple);" onclick="${lc.side === 'buyer' ? `Offers.sellerCountered('${o.id}')` : `Offers.buyerCountered('${o.id}')`}">🔄 ${lc.side === 'buyer' ? 'Seller countered back' : 'Buyer counters back'} — enter amount</button>
          <button class="btn btn-red" onclick="Offers.sellerRejected('${o.id}','${lc.side === 'buyer' ? 'seller' : 'buyer'}')">❌ ${lc.side === 'buyer' ? 'Seller rejected' : 'Buyer walked away'} — deal is off</button>
        </div>
      </div>` : ''}
      ${typeof OfferFlow !== 'undefined' ? OfferFlow.detailBlock(o) : ''}
      <div style="display:grid;grid-template-columns:1fr auto;gap:8px;margin-top:4px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Close</button>
        <button class="btn btn-outline" style="border-color:var(--red);color:var(--red);" onclick="Offers.confirmDelete('${o.id}')">🗑️ Delete</button>
      </div>
    `);
  },

  // Delete an offer outright — e.g. an orphan "Accepted — pipeline missing"
  // card, or a test offer. Cascades to any pipeline deal that shares the
  // address, removes queued emails, and drops the client back to Searching if
  // this was their only live deal/offer.
  confirmDelete(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const heavy = o.status === 'Accepted';
    App.openModal(`
      <div class="modal-title" style="color:var(--red);">🗑️ Delete Offer</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
        This permanently removes the offer${heavy ? ', any pipeline deal started from it, and its checklist / documents / commission' : ''}.
        ${heavy ? 'The client drops back to <strong>Searching</strong> unless they have another live deal. ' : ''}<strong style="color:var(--red);">This cannot be undone.</strong>
      </div>
      <div style="background:var(--bg);padding:10px 12px;border-radius:8px;margin-bottom:14px;font-size:13px;">
        <div class="fw-700">${App.esc(o.property_address || '—')}</div>
        <div style="color:var(--text2);">👤 ${App.esc(o.clients?.full_name || o.client_name || '—')} · ${App.fmtMoney(o.offer_amount)}</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-red" onclick="Offers.deleteOffer('${id}')">🗑️ Delete</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  async deleteOffer(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) { App.closeModal(); return; }
    // Delete password gate (if one is set in Settings).
    const ok = await App.requireDeletePin({
      title: 'Delete Offer',
      message: `Permanently delete the offer on ${o.property_address || 'this property'}? This cannot be undone.`
    });
    if (!ok) return;
    const safe = async (label, fn) => {
      try { await fn(); } catch (e) { console.warn(`[deleteOffer] ${label} skipped:`, e?.message || e); }
    };
    // Cascade-delete any pipeline deal spawned from this offer (same address).
    if (o.property_address) {
      try {
        const { data: pRows } = await db.from('pipeline').select('*')
          .eq('agent_id', currentAgent.id).eq('property_address', o.property_address);
        for (const p of (pRows || [])) {
          await Pipeline._cascadeChildren(p, { deleteOffer: false });
          await safe('pipeline', () => db.from('pipeline').delete().eq('id', p.id));
        }
      } catch (e) { console.warn('[deleteOffer] pipeline lookup skipped:', e?.message || e); }
    }
    // Queued / sent emails tied to this client.
    const email = o.client_email || o.clients?.email;
    if (email) {
      await safe('approval_queue', () => db.from('approval_queue').delete()
        .eq('agent_id', currentAgent.id).eq('client_email', email));
    }
    // The offer row itself — the only step whose error must surface.
    const { error } = await db.from('offers').delete().eq('id', id);
    if (error) { App.toast('⚠️ Delete failed: ' + (error.message || 'unknown'), 'var(--red)'); return; }
    // Drop the client back to Searching if nothing else is live.
    await Pipeline._resetClientStageIfClear(o.client_id, null);
    App.closeModal();
    App.toast('🗑️ Offer deleted');
    Offers.load();
    if (typeof Clients !== 'undefined' && Clients.load) Clients.load();
    if (App.loadOverview) App.loadOverview();
  },

  async sellerAccepted(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const client = Clients.all.find(c => c.id === o.client_id);
    await db.from('offers').update({ status: 'Accepted', updated_at: new Date().toISOString() }).eq('id', id);
    await db.from('clients').update({ stage: 'Accepted' }).eq('id', o.client_id);
    // Email is fired by createFromOfferWithDates after Maxwell confirms the
    // closing details. Calling it here would duplicate the client's congrats email.
    App.closeModal();
    Pipeline.askAcceptanceDetails(o, client);
    Offers.load(); Clients.load(); App.loadOverview();
  },

  // Who countered last, and at what price. The back-and-forth is recorded in
  // agent_notes as "Seller counter: $X" / "Buyer counter: $Y" lines, so the
  // last line tells us whose court the ball is in. Legacy rows wrote a bare
  // "Counter: $X", which was always the seller's number.
  lastCounter(o) {
    const hits = (o?.agent_notes || '').match(/(seller|buyer)?\s*counter:\s*\$?[\d.,]+/gi) || [];
    if (!hits.length) return { side: 'seller', amount: null };
    const last = hits[hits.length - 1];
    const amt = parseFloat(last.replace(/^.*?counter:\s*/i, '').replace(/[^\d.]/g, ''));
    return { side: /buyer/i.test(last) ? 'buyer' : 'seller', amount: isNaN(amt) ? null : amt };
  },

  // One side took the other's last counter. Confirm the final price (prefilled
  // from the last counter stored in agent_notes), then flow into the SAME
  // accepted sequence as a directly-accepted offer.
  counterAccepted(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const lc = Offers.lastCounter(o);
    const amt = lc.amount || o.offer_amount;
    App.openModal(`
      <div class="modal-title">✅ ${lc.side === 'buyer' ? 'Seller' : 'Buyer'} accepted the counter</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">Confirm the final accepted price on <strong>${App.esc(o.property_address)}</strong>, then we'll start the paperwork.</div>
      <div class="form-group">
        <label class="form-label">Final accepted amount ($) *</label>
        <input class="form-input" id="counter-final-amt" type="number" value="${amt || ''}">
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-green" onclick="Offers.counterFinalize('${id}')">Accept & start paperwork</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  async counterFinalize(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const amt = parseFloat(document.getElementById('counter-final-amt')?.value);
    if (!amt || isNaN(amt)) { App.toast('⚠️ Enter the final amount', 'var(--red)'); return; }
    const client = Clients.all.find(c => c.id === o.client_id);
    await db.from('offers').update({ offer_amount: amt, status: 'Accepted', updated_at: new Date().toISOString() }).eq('id', id);
    await db.from('clients').update({ stage: 'Accepted' }).eq('id', o.client_id);
    App.closeModal();
    // Identical accepted sequence (dates -> documents -> pipeline) as sellerAccepted,
    // using the confirmed counter price.
    Pipeline.askAcceptanceDetails({ ...o, offer_amount: amt, status: 'Accepted' }, client);
    Offers.load(); Clients.load(); App.loadOverview();
  },

  sellerCountered(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    App.openModal(`
      <div class="modal-title">🔄 Seller Countered</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">Your buyer is at <strong>${App.fmtMoney(Offers.lastCounter(o).side === 'buyer' ? Offers.lastCounter(o).amount : o.offer_amount)}</strong> on ${o.property_address}</div>
      <div class="form-group">
        <label class="form-label">Seller's Counter Amount ($) *</label>
        <input class="form-input" id="counter-amount" type="number" placeholder="e.g. 385000">
      </div>
      <div class="form-group">
        <label class="form-label">Message to buyer (optional)</label>
        <textarea class="form-input" id="counter-msg" rows="3" placeholder="e.g. Seller is firm on closing date of May 15..."></textarea>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Offers.confirmCounter('${id}')">Queue Notification</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  async confirmCounter(id) {
    const o = Offers.all.find(x => x.id === id);
    const counterAmount = document.getElementById('counter-amount')?.value;
    const msg = document.getElementById('counter-msg')?.value?.trim();
    if (!counterAmount) { App.toast('⚠️ Enter counter amount', 'var(--red)'); return; }
    const client = Clients.all.find(c => c.id === o.client_id);
    await db.from('offers').update({ status: 'Countered', agent_notes: (o.agent_notes||'') + `\nSeller counter: ${App.fmtMoney(counterAmount)}`, updated_at: new Date().toISOString() }).eq('id', id);
    if (typeof Notify !== "undefined" && client?.email) await Notify.onOfferCountered(o, client, counterAmount, msg);
    App.closeModal();
    App.toast('📬 Counter offer notification queued in Approvals!');
    Offers.load();
  },

  // Your buyer's answer to the seller's counter is another number. Logged on
  // the offer and the ball goes back to the seller. No client email here: the
  // number came from the client, so there is nothing to tell them.
  buyerCountered(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const lc = Offers.lastCounter(o);
    App.openModal(`
      <div class="modal-title">🔄 Buyer Counters Back</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">Seller is at <strong>${App.fmtMoney(lc.amount || o.offer_amount)}</strong> on ${o.property_address}</div>
      <div class="form-group">
        <label class="form-label">Your buyer's counter amount ($) *</label>
        <input class="form-input" id="buyer-counter-amount" type="number" placeholder="e.g. 452000">
      </div>
      <div class="form-group">
        <label class="form-label">Note for your own record (optional)</label>
        <textarea class="form-input" id="buyer-counter-msg" rows="2" placeholder="e.g. Buyer will hold at this number, wants closing moved to Oct 15"></textarea>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Offers.confirmBuyerCounter('${id}')">Log counter</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  async confirmBuyerCounter(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const amt = document.getElementById('buyer-counter-amount')?.value;
    const msg = document.getElementById('buyer-counter-msg')?.value?.trim();
    if (!amt) { App.toast('⚠️ Enter your buyer\'s counter amount', 'var(--red)'); return; }
    await db.from('offers').update({
      status: 'Countered',
      agent_notes: (o.agent_notes||'') + `\nBuyer counter: ${App.fmtMoney(amt)}${msg ? ` (${msg})` : ''}`,
      updated_at: new Date().toISOString()
    }).eq('id', id);
    App.closeModal();
    App.toast('🔄 Buyer counter logged. Waiting on the seller.');
    Offers.load();
  },

  async sellerRejected(id, who = 'seller') {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const walked = who === 'buyer';   // your own buyer pulled out, the seller did not say no
    App.openModal(`
      <div class="modal-title">❌ ${walked ? 'Buyer Walked Away' : 'Seller Rejected Offer'}</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">${o.property_address} — ${App.fmtMoney(o.offer_amount)}</div>
      ${walked ? `<div style="font-size:12px;color:var(--text2);margin-bottom:12px;">Your buyer is stepping away from this one, so no "the seller declined" email goes out. Log what they want to do next and this offer closes off.</div>` : `
      <div class="form-group">
        <label class="form-label">Message to buyer (optional)</label>
        <textarea class="form-input" id="reject-msg" rows="3" placeholder="e.g. Seller accepted another offer..."></textarea>
      </div>`}
      <div class="form-group">
        <label class="form-label">What is this client looking to do next?</label>
        <select class="form-input" id="reject-next" onchange="Offers.rejectNextToggle()">
          <option value="">Keep looking (standard wording)</option>
          <option value="new_build">Considering a new build</option>
          <option value="another_property">Another property they mentioned</option>
          <option value="try_again">Stay on this home in case it comes back</option>
          <option value="revisit_budget">Revisit budget / criteria first</option>
          <option value="pause">Pause the search for now</option>
        </select>
      </div>
      <div class="form-group" id="reject-next-addr-wrap" style="display:none;">
        <label class="form-label" id="reject-next-addr-label">Address or community</label>
        <input class="form-input" id="reject-next-addr" placeholder="e.g. Blackmarsh Meadows, Lot 14, Paradise NL">
      </div>
      <div class="form-group">
        <label class="form-label">Your note to the client (optional)</label>
        <textarea class="form-input" id="reject-next-notes" rows="2" placeholder="Added to the email under the next step, in your own words"></textarea>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-red" onclick="Offers.confirmRejection('${id}','${who}')">${walked ? 'Close this offer' : 'Queue Notification'}</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  // Only the two next-step choices that name a property need an address box.
  rejectNextToggle() {
    const kind = document.getElementById('reject-next')?.value || '';
    const wrap = document.getElementById('reject-next-addr-wrap');
    const label = document.getElementById('reject-next-addr-label');
    if (!wrap) return;
    const needsAddr = kind === 'new_build' || kind === 'another_property';
    wrap.style.display = needsAddr ? '' : 'none';
    if (label) label.textContent = kind === 'new_build' ? 'Build address or community' : 'Property address';
  },

  async confirmRejection(id, who = 'seller') {
    const o = Offers.all.find(x => x.id === id);
    const walked = who === 'buyer';
    const msg = document.getElementById('reject-msg')?.value?.trim();
    const nextStep = {
      kind: document.getElementById('reject-next')?.value || '',
      address: document.getElementById('reject-next-addr')?.value?.trim() || '',
      notes: document.getElementById('reject-next-notes')?.value?.trim() || '',
    };
    const client = Clients.all.find(c => c.id === o.client_id);
    // Log the next step on the offer so the plan survives outside the email.
    const stepLabel = { new_build:'New build', another_property:'Another property', try_again:'Watching this home', revisit_budget:'Revisit budget/criteria', pause:'Search paused' }[nextStep.kind];
    const stepNote = stepLabel
      ? `\nNext step: ${stepLabel}${nextStep.address ? ` — ${nextStep.address}` : ''}${nextStep.notes ? ` (${nextStep.notes})` : ''}`
      : '';
    await db.from('offers').update({
      status: 'Rejected',
      ...(stepNote ? { agent_notes: (o.agent_notes || '') + stepNote } : {}),
      updated_at: new Date().toISOString()
    }).eq('id', id);
    await db.from('clients').update({ stage: 'Searching' }).eq('id', o.client_id);
    // Phase 2c: re-tag this property's offer letter in the client folder as rejected.
    if (o?.client_id && o?.property_address) {
      try {
        await db.from('client_documents')
          .update({ status: 'Offer Rejected' })
          .eq('client_id', o.client_id).eq('category', 'offer_letter')
          .eq('property_address', o.property_address);
      } catch (e) { console.warn('[client folder] reject re-tag skipped:', e?.message || e); }
    }
    // Only the seller declining warrants the "your offer was not accepted"
    // email. If the buyer walked, that email would misstate what happened.
    if (!walked && typeof Notify !== "undefined" && client?.email) await Notify.onOfferRejected(o, client, msg, nextStep);
    App.closeModal();
    App.toast(walked ? '✅ Offer closed off. Client stage reset to Searching.' : '📬 Rejection notification queued. Client stage reset to Searching.');
    Offers.load(); Clients.load();
  },

  async updateStatus(id, status) {
    const o = Offers.all.find(x => x.id === id);
    await db.from('offers').update({ status, updated_at: new Date().toISOString() }).eq('id', id);
    if (status === 'Accepted' && o) {
      const client = Clients.all.find(c => c.id === o.client_id);
      await db.from('clients').update({ stage: 'Accepted' }).eq('id', o.client_id);
      // This is the "quick mark accepted" path that does NOT go through
      // askAcceptanceDetails → createFromOfferWithDates. It needs its own
      // single email call. (The full-flow paths fire from createFromOfferWithDates.)
      await Pipeline.createFromOffer(o, client);
      if (typeof Notify !== "undefined" && client?.email) await Notify.onOfferAccepted(o, client);
      App.toast('🎉 Accepted! Pipeline entry created.');
    } else {
      App.toast(`Offer marked ${status}`);
    }
    App.closeModal();
    Offers.load(); Clients.load(); Pipeline.load(); App.loadOverview();
  },

  // ── SELLER FOLLOW-UP AUTOMATION ───────────────────────────────────────────
  async checkFollowUps() {
    if (!currentAgent?.id) return;
    try {
      const now = new Date().toISOString();
      const { data } = await db.from('offers')
        .select('id, property_address, offer_amount, clients(full_name)')
        .eq('agent_id', currentAgent.id)
        .in('status', ['Submitted', 'Conditions'])
        .eq('followup_notified', false)
        .lte('seller_response_due', now)
        .not('seller_response_due', 'is', null);
      if (!data?.length) return;
      for (const o of data) {
        App.pushNotify(
          `⏰ Seller Response Due`,
          `${o.property_address || 'Offer'} — Did the seller respond? Tap to log: Accepted, Countered, or Rejected`,
          'offers'
        );
        App.toast(`⏰ Follow-up: ${o.property_address} — open offer to log seller response`, 'var(--yellow)');
        await db.from('offers').update({ followup_notified: true }).eq('id', o.id);
        const local = Offers.all.find(x => x.id === o.id);
        if (local) local.followup_notified = true;
      }
    } catch(e) {}
  },

  snoozeFollowUp(id) {
    const o = Offers.all.find(x => x.id === id);
    if (!o) return;
    const now = new Date();
    const plus1h  = new Date(now.getTime() + 1 * 60 * 60 * 1000).toISOString().slice(0,16);
    const plus2h  = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0,16);
    const plus4h  = new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString().slice(0,16);
    const tomorrow = new Date(now.getTime() + 20 * 60 * 60 * 1000).toISOString().slice(0,16);
    App.openModal(`
      <div class="modal-title">⏳ Still Waiting — Set Reminder</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">📍 ${App.esc(o.property_address)}</div>
      <div style="display:grid;gap:8px;margin-bottom:14px;">
        <button class="btn btn-outline" onclick="Offers.saveSnooze('${id}','${plus1h}')" style="text-align:left;">⏰ In 1 hour</button>
        <button class="btn btn-outline" onclick="Offers.saveSnooze('${id}','${plus2h}')" style="text-align:left;">⏰ In 2 hours</button>
        <button class="btn btn-outline" onclick="Offers.saveSnooze('${id}','${plus4h}')" style="text-align:left;">⏰ In 4 hours</button>
        <button class="btn btn-outline" onclick="Offers.saveSnooze('${id}','${tomorrow}')" style="text-align:left;">🌅 Tomorrow morning</button>
      </div>
      <div class="form-group">
        <label class="form-label">Or pick a specific time</label>
        <input class="form-input" id="snooze-time" type="datetime-local" value="${plus2h}">
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Offers.saveSnooze('${id}',document.getElementById('snooze-time').value)">Set Reminder</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  async saveSnooze(id, datetime) {
    if (!datetime) { App.toast('⚠️ Pick a time first', 'var(--red)'); return; }
    await db.from('offers').update({
      seller_response_due: new Date(datetime).toISOString(),
      followup_notified: false,
      updated_at: new Date().toISOString()
    }).eq('id', id);
    const local = Offers.all.find(x => x.id === id);
    if (local) { local.seller_response_due = new Date(datetime).toISOString(); local.followup_notified = false; }
    App.closeModal();
    App.toast(`⏰ Reminder set for ${new Date(datetime).toLocaleString()}`, 'var(--yellow)');
    setTimeout(() => Offers.openDetail(id), 300);
  }
};

// A SELLER_STAGES list used to sit here, twelve listing-lifecycle labels waiting
// for a "seller-side detail view" that was never built. It has been removed
// rather than wired up, because wiring it up would have been the wrong fix:
//
//   • Its first eight stages (lead, CMA, agreement, prep, active, showings,
//     offer received, negotiating) all happen BEFORE a pipeline row exists. A
//     sell-side deal is only created when the seller accepts an offer.
//   • That lifecycle is already tracked, on the listing itself, by
//     listings.listing_status and the 7-stage bar on the Listings board.
//   • Pipeline stages are deliberately coarse (Accepted → Conditions → Closing
//     → Closed) and are load-bearing: the stage filter, the clients.stage sync
//     map in updateStage, and the overview counts all key off those exact
//     strings. Feeding twelve different labels into that dropdown would have
//     broken all three.
//
// The listing tracks the road to an offer. The pipeline tracks the road to a
// closing. Two different journeys, and they each already have their own stages.

// ── PIPELINE ──
const Pipeline = {
  all: [],
  currentFilter: 'all',  // 'all' | 'existing_home' | 'new_build'
  currentSideFilter: 'all',  // seller-side feature: 'all' | 'buy' | 'sell'
  // Show/hide a card's secondary actions. Keeps the card down to the few
  // decisions that move the deal, with the rest one tap away.
  toggleMore(id) {
    const box = document.getElementById('pl-more-' + id);
    const btn = document.getElementById('pl-more-btn-' + id);
    if (!box) return;
    const open = box.style.display === 'none' || !box.style.display;
    box.style.display = open ? 'flex' : 'none';
    if (btn) btn.textContent = open ? '⌃ Less' : '⋯ More';
  },

  // Cards render collapsed: name, address, status badge and the progress bar.
  // Everything that needs a decision (dates, money, buttons) sits behind the
  // drop arrow so a pipeline of seven deals reads as a list, not a wall.
  _openDeals: new Set(),
  toggleDeal(id) {
    const body = document.getElementById('pl-body-' + id);
    if (!body) return;
    const open = body.style.display === 'none';
    body.style.display = open ? 'block' : 'none';
    if (open) Pipeline._openDeals.add(id); else Pipeline._openDeals.delete(id);
    const sum = document.getElementById('pl-sum-' + id);
    if (sum) sum.style.display = open ? 'none' : 'flex';
    const chev = document.getElementById('pl-chev-' + id);
    if (chev) chev.classList.toggle('open', open);
  },

  currentStageFilter: 'all', // PR #28: 'all' | 'Accepted' | 'Conditions' | 'Closing' | 'Closed' | 'Fell Through'

  setFilter(key) {
    Pipeline.currentFilter = key;
    Pipeline._savePrefs();
    Pipeline.render(Pipeline.all);
  },

  // seller-side feature: filter pipeline by deal_side (buy vs sell).
  setSideFilter(key) {
    Pipeline.currentSideFilter = key;
    Pipeline._savePrefs();
    Pipeline.render(Pipeline.all);
  },

  // PR #28: stage filter (primary "where are my deals" axis)
  setStageFilter(key) {
    Pipeline.currentStageFilter = key;
    Pipeline._savePrefs();
    Pipeline.render(Pipeline.all);
  },

  // Reset all three filter axes to 'all' in one call. Used by the empty-state
  // "Clear all filters" button when a filter combination yields zero results.
  clearFilters() {
    Pipeline.currentFilter      = 'all';
    Pipeline.currentSideFilter  = 'all';
    Pipeline.currentStageFilter = 'all';
    Pipeline._savePrefs();
    Pipeline.render(Pipeline.all);
  },

  // PR #28: persist all three filters in localStorage so the view survives reload.
  // Key: mdf-pipeline-view = {"type":"all","side":"all","stage":"all"}
  _loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem('mdf-pipeline-view') || 'null');
      if (raw && typeof raw === 'object') {
        if (typeof raw.type  === 'string') Pipeline.currentFilter      = raw.type;
        if (typeof raw.side  === 'string') Pipeline.currentSideFilter  = raw.side;
        if (typeof raw.stage === 'string') Pipeline.currentStageFilter = raw.stage;
      }
    } catch (_) {}
  },
  _savePrefs() {
    try {
      localStorage.setItem('mdf-pipeline-view', JSON.stringify({
        type:  Pipeline.currentFilter,
        side:  Pipeline.currentSideFilter,
        stage: Pipeline.currentStageFilter,
      }));
    } catch (_) {}
  },

  // ── Status-ticker cooldown state machine ─────────────────────────────
  // The ticker should only flash on screen a few times per day (so it's
  // attention-grabbing without being noise). Each "appearance" is 2 cycles
  // of the marquee animation (~90s). After it shows, it goes silent for
  // a cooldown period that grows: 30 min → 1.5 hr → 5 hr → 8 hr.
  // Max 5 appearances per day. State persists in localStorage so quickly
  // switching tabs and coming back doesn't bypass the cooldown. New day
  // (date change) resets the counter.
  shouldShowTicker() {
    try {
      const today = new Date().toISOString().slice(0, 10);
      let state = JSON.parse(localStorage.getItem('df-ticker-state') || 'null');
      if (!state || state.date !== today) {
        state = { date: today, showCount: 0, nextShowAt: null };
      }
      // Already used today's allotment?
      if (state.showCount >= 5) return false;
      // In cooldown?
      if (state.nextShowAt && new Date(state.nextShowAt).getTime() > Date.now()) return false;

      // Time to show. Advance counter, set next cooldown.
      const cooldownsMin = [30, 90, 300, 480];  // gap before show 2, 3, 4, 5
      const cdMin = cooldownsMin[state.showCount];
      state.showCount += 1;
      state.nextShowAt = (state.showCount < 5)
        ? new Date(Date.now() + (cdMin || 480) * 60 * 1000).toISOString()
        : null;
      localStorage.setItem('df-ticker-state', JSON.stringify(state));
      return true;
    } catch (e) {
      return true;  // fail open so the ticker still works if localStorage breaks
    }
  },

  async load() {
    if (!currentAgent?.id) return;
    Pipeline._loadPrefs(); // PR #28: restore saved filter state before first render
    const { data } = await db.from('pipeline')
      .select('*').eq('agent_id', currentAgent.id)
      .is('archived_at', null)
      .order('created_at', { ascending: false });
    Pipeline.all = data || [];

    // Self-heal existing deals: any deal still sitting at 'Accepted' that
    // carries conditions (a financing or inspection date) belongs in the
    // Conditions stage — advance it so every screen reflects the real phase.
    // Firm/clean deals with no such dates stay at Accepted. Only writes the
    // deals that actually need moving; steady state writes nothing.
    for (const d of Pipeline.all.filter(x => x.stage === 'Accepted' &&
        (x.financing_date || x.inspection_date || x.financing_deadline || x.inspection_deadline))) {
      try {
        await db.from('pipeline').update({ stage: 'Conditions', updated_at: new Date().toISOString() }).eq('id', d.id);
        d.stage = 'Conditions';
        if (d.client_id) await db.from('clients').update({ stage: 'Conditions' }).eq('id', d.client_id);
      } catch (e) { console.warn('[auto-conditions] skipped', d.id, e?.message || e); }
    }

    // Fetch deal_stakeholders for ALL deals in this load — used by the
    // per-card stakeholder strip + status badges.
    Pipeline._stakeholdersByPipelineId = {};
    if (Pipeline.all.length) {
      const pipelineIds = Pipeline.all.map(d => d.id);
      const { data: stakes } = await db.from('deal_stakeholders')
        .select('id, pipeline_id, role, name, email, completed_at, last_accessed, revoked_at')
        .in('pipeline_id', pipelineIds)
        .is('revoked_at', null)
        .neq('role', 'client');  // skip the client row — already represented elsewhere
      (stakes || []).forEach(s => {
        if (!Pipeline._stakeholdersByPipelineId[s.pipeline_id]) {
          Pipeline._stakeholdersByPipelineId[s.pipeline_id] = [];
        }
        Pipeline._stakeholdersByPipelineId[s.pipeline_id].push(s);
      });
    }

    // Lawyer emails parked until financing clears (Pipeline.holdLawyerEmail).
    Pipeline._heldByDeal = {};
    if (Pipeline.all.length) {
      const { data: held } = await db.from('approval_queue')
        .select('id, related_id, context_data')
        .eq('status', 'Held')
        .in('related_id', Pipeline.all.map(d => d.id));
      (held || []).forEach(h => {
        (Pipeline._heldByDeal[h.related_id] = Pipeline._heldByDeal[h.related_id] || []).push(h);
      });
    }

    // Fetch linked new_builds rows for any new-build pipeline rows.
    // Used by the status-ticker on new-build cards (and any other
    // build-aware UI we add later).
    Pipeline._buildsByName = {};
    const buildClientNames = Pipeline.all
      .filter(d => d.deal_type === 'new_build' && d.client_name)
      .map(d => d.client_name);
    if (buildClientNames.length) {
      const { data: builds } = await db.from('new_builds')
        .select('id, client_name, builder_name, pipeline_milestones, current_stage')
        .eq('agent_id', currentAgent.id)
        .in('client_name', buildClientNames);
      (builds || []).forEach(b => { Pipeline._buildsByName[b.client_name] = b; });
    }

    // Fetch a lightweight deal_documents index for ALL deals — powers the
    // per-card "📎 on file" pills so the agent sees at a glance which deals
    // (and conditions) are backed by paper. Ids + type only; open via viewDoc.
    Pipeline._docsByDeal = {};
    if (Pipeline.all.length) {
      const pipelineIds = Pipeline.all.map(d => d.id);
      const { data: docs } = await db.from('deal_documents')
        .select('id, pipeline_id, doc_type, file_name')
        .in('pipeline_id', pipelineIds)
        .order('created_at', { ascending: false });
      (docs || []).forEach(doc => {
        if (!Pipeline._docsByDeal[doc.pipeline_id]) Pipeline._docsByDeal[doc.pipeline_id] = [];
        Pipeline._docsByDeal[doc.pipeline_id].push(doc);
      });
    }

    // Amendment index. Moving a financing / inspection deadline and moving the
    // closing date are the same kind of act — an amendment to the agreement —
    // so both logs feed one timeline the card can count and open. Best-effort:
    // a database without migration 090 yet simply reports no amendments.
    Pipeline._amendmentsByDeal = {};
    if (Pipeline.all.length) {
      const pipelineIds = Pipeline.all.map(d => d.id);
      const [condRes, reschRes] = await Promise.all([
        db.from('deal_condition_events')
          .select('id, pipeline_id, condition, action, reason, notes, date_from, date_to, created_at')
          .in('pipeline_id', pipelineIds).eq('action', 'extend')
          .order('created_at', { ascending: false })
          .then(r => r, () => ({ data: [] })),
        db.from('pipeline_reschedules')
          .select('id, pipeline_id, date_from, date_to, reason, notes, created_at')
          .in('pipeline_id', pipelineIds)
          .order('created_at', { ascending: false })
          .then(r => r, () => ({ data: [] }))
      ]);
      const add = (row, kind) => {
        if (!Pipeline._amendmentsByDeal[row.pipeline_id]) Pipeline._amendmentsByDeal[row.pipeline_id] = [];
        Pipeline._amendmentsByDeal[row.pipeline_id].push(Object.assign({ kind }, row));
      };
      (condRes?.data  || []).forEach(r => add(r, r.condition));
      (reschRes?.data || []).forEach(r => add(r, 'closing'));
      Object.values(Pipeline._amendmentsByDeal).forEach(list =>
        list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)));
    }

    if (typeof DealFile !== 'undefined') await DealFile.load(Pipeline.all);
    if (typeof Share !== 'undefined') await Share.loadAll();

    Pipeline.render(Pipeline.all);
  },

  // Build status messages — keyed off the first incomplete major stage
  // in pipeline_milestones. Used by the marquee ticker on new-build cards.
  buildStatusMessage(d, build) {
    const firstName = (d?.client_name || '').split(' ')[0] || 'there';
    const pm = build?.pipeline_milestones || {};
    const stageOrder = ['pre_construction','financing','construction','conditions','possession'];

    // Find the first incomplete stage (the one we're "currently in")
    let currentKey = null;
    for (const key of stageOrder) {
      if (!pm[key]?.done) { currentKey = key; break; }
    }
    if (!currentKey) {
      return `🎉 Build complete — congrats and welcome home, ${firstName}!`;
    }
    const messages = {
      pre_construction: `📋 Pre-construction underway — finalizing plans, paperwork, and design selections. I'll keep you posted as items get checked off.`,
      financing:        `🏦 Financing in progress — once everything is approved your agent will notify you.`,
      construction:     `🏗️ Construction in motion — I'll update you as foundation, framing, drywall, and finishes get done.`,
      conditions:       `📑 Closing prep underway — inspection, conditions, and final paperwork being handled. Almost there.`,
      possession:       `🔑 Final stretch — final walkthrough and key handover coming up. You're almost home.`
    };
    return messages[currentKey];
  },

  // Compute % of build steps complete from pipeline_milestones JSONB.
  // Used by the progress bar on new-build pipeline cards.
  buildPercent(build) {
    const pm = build?.pipeline_milestones || {};
    let done = 0, total = 0;
    ['pre_construction','financing','construction','conditions','possession'].forEach(stageKey => {
      const stage = pm[stageKey] || {};
      const steps = stage.steps || {};
      Object.values(steps).forEach(stepDone => {
        total++;
        if (stepDone) done++;
      });
    });
    return { done, total, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
  },

  // Segmented stage bar for NEW BUILD deals — 5 stages, fill within each = % of
  // that stage's steps completed. Same visual language as existing-home segmented bar.
  _segmentedBuildBarHtml(d, build) {
    const pm = build?.pipeline_milestones || {};
    const stageKeys = [
      { key: 'pre_construction', label: 'Pre-construction' },
      { key: 'financing',        label: 'Financing'        },
      { key: 'construction',     label: 'Construction'     },
      { key: 'conditions',       label: 'Conditions'       },
      { key: 'possession',       label: 'Possession'       }
    ];
    const isFullyClosed = d.stage === 'Closed' || d.stage === 'Done';
    let foundCurrent = false;
    const segments = stageKeys.map(sk => {
      if (isFullyClosed) return { label: sk.label, fill: 100, status: 'done' };
      const stage = pm[sk.key] || {};
      const steps = stage.steps || {};
      const stepValues = Object.values(steps);
      const stepTotal = stepValues.length;
      const stepDone  = stepValues.filter(v => v).length;
      if (stepTotal === 0)        return { label: sk.label, fill: 0,   status: 'pending' };
      if (stepDone === stepTotal) return { label: sk.label, fill: 100, status: 'done' };
      if (stepDone === 0 && foundCurrent) return { label: sk.label, fill: 0, status: 'pending' };
      foundCurrent = true;
      return { label: sk.label, fill: Math.round((stepDone / stepTotal) * 100), status: 'current' };
    });

    const N = segments.length;
    const stageShare = 100 / N;
    let overallFill = 0;
    segments.forEach(s => { overallFill += stageShare * (s.fill / 100); });
    overallFill = Math.round(overallFill);

    // Closed builds go green, matching the existing-home bar.
    const doneColor = isFullyClosed ? 'var(--success)' : 'var(--accent)';
    const doneLabel = isFullyClosed ? 'var(--success)' : 'var(--text1)';
    const headColor = isFullyClosed ? 'var(--success)' : 'var(--accent2)';

    let sections = '', labels = '';
    segments.forEach((s, i) => {
      const segColor = s.status === 'done'    ? doneColor
                     : s.status === 'current' ? 'var(--accent2)'
                     :                          'transparent';
      sections += `<div style="flex:1;height:100%;position:relative;${i < N-1 ? 'border-right:1px solid rgba(255,255,255,0.08);' : ''}">
                     <div style="width:${s.fill}%;height:100%;background:${segColor};transition:width 0.4s;"></div>
                   </div>`;
      const labelColor = s.status === 'done' ? doneLabel : s.status === 'current' ? 'var(--accent2)' : 'var(--text3)';
      const fontWeight = s.status === 'current' ? '700' : '500';
      const indicator  = s.status === 'done' ? ' ✓' : s.status === 'current' ? ' ·' : '';
      labels += `<div style="flex:1;text-align:center;font-size:9.5px;color:${labelColor};font-weight:${fontWeight};line-height:1.3;">
                   ${s.label}${indicator}
                 </div>`;
    });
    return `<div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:5px;">
                <div style="font-size:9.5px;color:var(--text3);text-transform:uppercase;letter-spacing:0.06em;font-weight:600;">Stage progress</div>
                <div style="font-size:10px;color:${headColor};font-weight:700;">${overallFill}%</div>
              </div>
              <div style="display:flex;height:10px;background:var(--border);border-radius:5px;overflow:hidden;">${sections}</div>
              <div style="display:flex;margin-top:4px;">${labels}</div>
            </div>`;
  },

  // Generic stage-aware message for existing-home pipeline deals.
  // Used by the marquee ticker on existing-home pipeline cards.
  dealStatusMessage(d) {
    if (d.stage === 'Closed' || d.stage === 'Fell Through' || d.stage === 'Withdrawn') return '';
    const firstName = (d?.client_name || '').split(' ')[0] || 'there';

    // Financing / inspection only read as complete once they've been CONFIRMED —
    // this line is client-facing copy, so a passed deadline on a silent lender
    // must never make it say "financing locked in". Walkthrough stays date-driven.
    const today = new Date(new Date().toDateString());
    const finPast = Pipeline.conditionState(d, 'financing')  === 'cleared';
    // A skipped inspection is never "complete": the line follows what was
    // entered on the deal, so a no-inspection deal never mentions one.
    const insState = Pipeline.conditionState(d, 'inspection');
    const insDone  = insState === 'cleared';
    const noIns    = insState === 'skipped' || !!d.inspection_skipped;
    const walkPast = !d.walkthrough_skipped && d.walkthrough_date && new Date(d.walkthrough_date+'T00:00:00') <= today;

    if (walkPast) return `🔑 Final walkthrough complete. Closing day is almost here. We're nearly home, ${firstName}.`;
    if (insDone && finPast) return `📑 Inspection and financing are both done. Closing prep underway.`;
    if (insDone)  return `📑 Inspection complete. Waiting on financing approval, then closing prep.`;
    if (finPast)  return `🏦 Financing locked in. Under contract and on track to closing. I'll keep you posted.`;
    if (noIns)    return `📋 Offer accepted, no inspection on this deal. Waiting on financing approval. I'll keep you posted.`;
    return `📋 Offer accepted. Initial paperwork in motion. I'll let you know as each milestone clears.`;
  },

  // Single source of truth for the progress-bar color.
  // Strictly on-theme: coral ramp during the deal, success-green on close.
  // Ramp:  0–49% accent2  → 50–99% accent  → 100% success  · Fell Through red
  barColor(pct, status) {
    if (status === 'closed') return 'var(--success)';
    if (status === 'fell')   return 'var(--red)';
    if (pct >= 100)          return 'var(--success)';
    if (pct >= 50)           return 'var(--accent)';
    return 'var(--accent2)';
  },

  // Show modal to capture closing dates + commission rate + per-stakeholder
  // dispatch options before creating pipeline. Replaces the old modal —
  // single source of truth for the Offer Accepted workflow.
  async askAcceptanceDetails(offer, client) {
    const today = new Date().toISOString().slice(0,10);
    const addDays = n => { const d = new Date(); d.setDate(d.getDate()+n); return d.toISOString().slice(0,10); };
    // Suggested dates come from one shared rule (js/dealdates.js): closing 21
    // days with no inspection, 28 with one, walk-through on closing day,
    // weekends and holidays moved. addDays is only the fallback if that file
    // did not load. A skipped date leaves its field empty.
    const ddOk = typeof DealDates !== 'undefined';
    const ddDefaults = ddOk ? DealDates.defaultsFor(currentAgent) : null;
    const sug = ddOk ? DealDates.suggest(DealDates.today(), offer.offer_terms, ddDefaults) : null;
    const dd = (k, n) => sug ? (sug[k].date || '') : addDays(n);
    Pipeline._pendingOffer = offer;
    Pipeline._pendingClient = client;

    // Pre-load any saved stakeholder contacts for this client
    Pipeline._acceptStakeholders = {};
    if (client?.id) {
      const { data: rows } = await db.from('client_contacts')
        .select('role, name, email, phone')
        .eq('client_id', client.id);
      (rows || []).forEach(r => { Pipeline._acceptStakeholders[r.role] = r; });
    }

    // Pre-tick the New Build box if we can detect it (explicit offer flag, or a
    // New Build viewing for this client). The checkbox is the source of truth —
    // Maxwell can always override it either way.
    let defaultNewBuild = offer.property_type === 'new_build';
    if (!defaultNewBuild && client?.id) {
      const { data: vhit } = await db.from('viewings').select('id')
        .eq('client_id', client.id).eq('property_type', 'new_build').limit(1).maybeSingle();
      if (vhit) defaultNewBuild = true;
    }

    const stakeRow = (role, label, icon, hint) => {
      const c = Pipeline._acceptStakeholders[role] || {};
      const hasOnFile = !!c.email;
      return `
        <div style="padding:10px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:rgba(15,23,42,0.04);">
          <div style="font-size:11px;font-weight:700;color:var(--accent);margin-bottom:6px;">
            ${icon} ${label.toUpperCase()}
            ${hasOnFile ? '<span style="font-size:10px;color:var(--green);font-weight:500;margin-left:6px;">✓ on file</span>' : ''}
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px;">
            <input class="form-input" id="ad-${role}-name"  placeholder="Name *"  value="${App.esc(c.name||'')}"  style="font-size:12px;padding:7px;">
            <input class="form-input" id="ad-${role}-email" placeholder="Email *" type="email" value="${App.esc(c.email||'')}" style="font-size:12px;padding:7px;">
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px;">
            <input class="form-input" id="ad-${role}-firm"  placeholder="Firm (optional)" value="${App.esc(c.firm||'')}" style="font-size:12px;padding:7px;">
            <input class="form-input" id="ad-${role}-phone" placeholder="Phone (optional)" value="${App.esc(c.phone||'')}" style="font-size:12px;padding:7px;">
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--text2);">
            <label style="display:flex;align-items:center;gap:4px;" title="Email goes out with attachments + buyer contact">
              <input type="checkbox" id="ad-${role}-on" checked> 📧 Send email
            </label>
            <label style="display:flex;align-items:center;gap:4px;" title="Generate a private portal link for this stakeholder">
              <input type="checkbox" id="ad-${role}-portal"> 🔗 Send portal link
            </label>
            <label style="display:flex;align-items:center;gap:4px;margin-left:auto;">
              <input type="checkbox" id="ad-${role}-cc"${role === 'lawyer' ? ' checked' : ''}> CC client
            </label>
          </div>
          ${role === 'lawyer' ? `
          <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:var(--text1);font-weight:700;">
            <input type="checkbox" id="ad-lawyer-hold" checked> ⏸ Hold the lawyer until financing is approved
          </label>
          <div style="font-size:10.5px;color:var(--text3);margin-top:2px;line-height:1.45;">
            Their email and portal link wait. They go out when you mark financing approved, and never go if the deal collapses first.
          </div>` : ''}
          <div style="font-size:10px;color:var(--text3);margin-top:4px;font-style:italic;">
            Pick either, both, or neither. If portal is on without email, you'll get the link to share manually.
          </div>
          ${hint ? `<div style="font-size:10px;color:var(--text3);margin-top:4px;font-style:italic;">${hint}</div>` : ''}
        </div>`;
    };

    App.openModal(`
      <div class="modal-title">🎉 Offer Accepted — Closing Details</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
        ${App.esc(offer.property_address)} · ${App.fmtMoney(offer.offer_amount)} · ${App.esc(client?.full_name || offer.client_name || '—')}
      </div>
      <label style="display:flex;align-items:center;gap:10px;padding:11px 13px;border:1px solid var(--accent);border-radius:8px;margin-bottom:14px;background:rgba(15,23,42,0.10);cursor:pointer;font-size:13px;font-weight:600;color:var(--text1);">
        <input type="checkbox" id="ad-new-build" ${defaultNewBuild ? 'checked' : ''} style="width:18px;height:18px;flex-shrink:0;">
        🏗️ This is a New Build — route this deal to the New Build pipeline
      </label>

      <!-- Dates with skip toggles -->
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">📅 Key dates</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;">
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Financing Date</label>
          <input class="form-input" type="date" id="ad-financing" value="${dd('financing', 10)}">
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Final Closing Date</label>
          <input class="form-input" type="date" id="ad-closing" value="${dd('closing', 30)}">
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Inspection Date</label>
          <input class="form-input" type="date" id="ad-inspection" value="${dd('inspection', 7)}">
          <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:var(--text3);margin-top:3px;">
            <input type="checkbox" id="ad-inspection-skip"> Skip inspection
          </label>
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Final Walkthrough</label>
          <input class="form-input" type="date" id="ad-walkthrough" value="${dd('walkthrough', 28)}">
          <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:var(--text3);margin-top:3px;">
            <input type="checkbox" id="ad-walkthrough-skip"> Skip walkthrough
          </label>
        </div>
        <div class="form-group" style="margin-bottom:0;grid-column:1 / -1;">
          <label class="form-label">🏡 Sale of their own home <span style="color:var(--text2);font-weight:400;">(leave empty if not a condition)</span></label>
          <input class="form-input" type="date" id="ad-sale" value="${offer.sale_condition_date ? String(offer.sale_condition_date).slice(0,10) : ''}">
        </div>
      </div>

      <!-- Commission -->
      <div class="form-group" style="margin-bottom:14px;">
        <label class="form-label">💰 Your Commission %</label>
        <select class="form-input" id="ad-comm-rate" onchange="Pipeline.toggleCustomRate()">
          <option value="1.5">1.5%</option>
          <option value="2.5" selected>2.5%</option>
          <option value="3.5">3.5%</option>
          <option value="4.5">4.5%</option>
          <option value="custom">Custom...</option>
        </select>
        <input class="form-input" type="number" step="0.01" id="ad-comm-custom" placeholder="Enter custom % (e.g. 2.75)" style="display:none;margin-top:8px;">
        <label class="form-label" for="ad-comm-basis" style="margin-top:10px;">Paid on</label>
        <select class="form-input" id="ad-comm-basis">
          <option value="gross" selected>Full purchase price (plus HST)</option>
          <option value="net">Net of HST (price ÷ 1.15, e.g. new builds)</option>
        </select>
      </div>

      <!-- Documents -->
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">📑 Documents to dispatch</div>
      <div style="background:rgba(15,23,42,0.04);border:1px dashed var(--accent);border-radius:8px;padding:10px;margin-bottom:14px;">
        <div style="font-size:11px;color:var(--text2);margin-bottom:4px;">Accepted offer (PDF) — sent to broker + lawyer</div>
        ${offer.signed_doc_path ? `<div style="font-size:11.5px;color:var(--green);margin-bottom:6px;">✓ Signed copy on file (${App.esc(offer.signed_doc_name || 'signed offer')}). It is used as the accepted offer unless you choose another file.</div>` : ''}
        <input type="file" id="ad-file-offer" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;margin-bottom:8px;color:var(--text2);">
        <div style="font-size:11px;color:var(--text2);margin-bottom:4px;">MLS listing (PDF) — sent to everyone (broker, inspector, lawyer)</div>
        <input type="file" id="ad-file-mls" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;color:var(--text2);">
      </div>

      <!-- Stakeholders -->
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">👥 Stakeholder dispatch</div>
      ${stakeRow('mortgage_broker','Mortgage Broker','🏦','Receives MLS + accepted offer attached')}
      ${stakeRow('inspector','Inspector','🔍','Receives MLS only — no accepted offer')}
      ${stakeRow('lawyer','Lawyer / Notary','⚖️','Receives MLS + accepted offer attached')}
      <div style="font-size:11px;color:var(--text3);margin:0 0 12px;font-style:italic;">
        Name + email required per role. Firm + phone optional. Every email queues in Approvals — you tap Approve before any goes out.
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Pipeline.confirmAcceptance()">Confirm & Send All</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
      <div id="ad-msg" style="margin-top:10px;font-size:12px;text-align:center;"></div>
    `);
    if (sug) DealDates.bindAcceptanceModal(sug, offer.offer_terms, ddDefaults);
  },

  toggleCustomRate() {
    const sel = document.getElementById('ad-comm-rate');
    const inp = document.getElementById('ad-comm-custom');
    inp.style.display = sel.value === 'custom' ? 'block' : 'none';
  },

  async confirmAcceptance() {
    const offer = Pipeline._pendingOffer;
    const client = Pipeline._pendingClient;
    if (!offer) { App.closeModal(); return; }
    const msg = document.getElementById('ad-msg');
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Working…'; }

    const ins = document.getElementById('ad-inspection').value;
    const fin = document.getElementById('ad-financing').value;
    const walk = document.getElementById('ad-walkthrough').value;
    const close = document.getElementById('ad-closing').value;
    const sale  = document.getElementById('ad-sale')?.value || null;
    const insSkip  = document.getElementById('ad-inspection-skip')?.checked;
    const walkSkip = document.getElementById('ad-walkthrough-skip')?.checked;
    const newBuild = !!document.getElementById('ad-new-build')?.checked;
    const sel = document.getElementById('ad-comm-rate').value;
    let rate = sel === 'custom'
      ? parseFloat(document.getElementById('ad-comm-custom').value)
      : parseFloat(sel);
    if (!rate || rate <= 0 || rate > 20) {
      if (msg) { msg.style.color='var(--red)'; msg.textContent='⚠️ Enter a valid commission %'; }
      else App.toast('⚠️ Enter a valid commission %', 'var(--red)');
      return;
    }
    const basis = document.getElementById('ad-comm-basis')?.value === 'net' ? 'net' : 'gross';

    // Stash the dates + skip flags onto the offer for downstream use
    offer.inspection_date = insSkip ? null : ins;
    offer.financing_date = fin;
    offer.walkthrough_date = walkSkip ? null : walk;
    offer.closing_date = close;
    offer.sale_condition_date = sale;
    offer.inspection_skipped = !!insSkip;
    offer.walkthrough_skipped = !!walkSkip;

    // Create the pipeline row + commission row + fire client congrats email (single source)
    await Pipeline.createFromOfferWithDates(offer, client, { ins: insSkip ? null : ins, fin, walk: walkSkip ? null : walk, close, sale, rate, basis, insSkip, walkSkip, newBuild });

    // Look up the just-created pipeline row so we can attach stakeholders + docs to it.
    // Use auth.uid() for the agent_id filter — same as the insert — so RLS-aware SELECT matches.
    const _authU = await App.getAuthUser();
    const _authAgentId = _authU?.id || currentAgent.id;
    const { data: newPipe } = await db.from('pipeline')
      .select('id').eq('agent_id', _authAgentId)
      .eq('property_address', offer.property_address)
      .order('created_at', { ascending: false }).limit(1).single();
    const pipelineId = newPipe?.id;

    // Save dispatch dates as the canonical pipeline row (createFromOfferWithDates already did, but we refresh skip flags)
    if (pipelineId) {
      await db.from('pipeline').update({
        inspection_skipped: !!insSkip,
        walkthrough_skipped: !!walkSkip,
        updated_at: new Date().toISOString()
      }).eq('id', pipelineId);
    }

    // Upload the docs (accepted offer + MLS) to deal_documents bucket
    const offerFile = document.getElementById('ad-file-offer')?.files?.[0];
    const mlsFile   = document.getElementById('ad-file-mls')?.files?.[0];
    const uploadDoc = async (file, docType) => {
      if (!file || !pipelineId) return null;
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
      // Use auth.uid() for the folder so storage RLS (which checks foldername[1] = auth.uid()) passes
      const user = await App.getAuthUser();
      const folderId = user?.id || currentAgent.id;
      const path = `${folderId}/${pipelineId}/${Date.now()}-${safe}`;
      const { error: upErr } = await db.storage.from('deal-docs').upload(path, file);
      if (upErr) {
        console.error(`[Doc upload] ${docType} failed:`, upErr);
        App.toast(`❌ Upload ${docType}: ${upErr.message || upErr.error || 'denied'}`, 'var(--red)');
        return null;
      }
      const visible = (Pipeline.DOC_VISIBILITY && Pipeline.DOC_VISIBILITY[docType])
        || ['client','mortgage_broker','lawyer','builder'];
      const { error: insErr } = await db.from('deal_documents').insert({
        pipeline_id: pipelineId, agent_id: currentAgent.id, doc_type: docType,
        file_path: path, file_name: file.name, file_size_bytes: file.size,
        visible_to_roles: visible
      });
      if (insErr) {
        console.error(`[deal_documents insert] ${docType} failed:`, insErr);
        App.toast(`❌ Doc metadata ${docType}: ${insErr.message}`, 'var(--red)');
      }
      // Phase 2 auto-filing: also drop the accepted-offer + MLS into the CLIENT
      // folder (private client-docs bucket) so they show up under the client, not
      // just the deal. Best-effort — never blocks acceptance.
      const _cid = (client && client.id) || offer.client_id || null;
      if (_cid && typeof _cid === 'string' && _cid.length > 30) {
        try {
          const cfCat  = docType === 'accepted_offer' ? 'aps' : docType === 'mls_listing' ? 'mls' : 'other';
          const cfPath = `${folderId}/${_cid}/${Date.now()}-${safe}`;
          const { error: cfUp } = await db.storage.from('client-docs').upload(cfPath, file);
          if (!cfUp) {
            await db.from('client_documents').insert({
              agent_id: folderId, client_id: _cid, category: cfCat, source: 'acceptance',
              property_address: offer.property_address || null,
              file_path: cfPath, file_name: file.name, file_size_bytes: file.size
            });
          }
        } catch (e) { console.warn('[client folder] acceptance copy skipped:', e?.message || e); }
      }
      return { name: file.name, path, file };
    };
    await uploadDoc(offerFile, 'accepted_offer');
    await uploadDoc(mlsFile,   'mls_listing');
    // No file chosen but a signed working copy is on the offer (js/offerflow.js,
    // migration 134): it is already in this agent's deal-docs folder, so the
    // deal points at the same file rather than a second upload.
    if (!offerFile && offer.signed_doc_path && pipelineId) {
      const { error: sdErr } = await db.from('deal_documents').insert({
        pipeline_id: pipelineId, agent_id: currentAgent.id, doc_type: 'accepted_offer',
        file_path: offer.signed_doc_path, file_name: offer.signed_doc_name || 'Signed offer.pdf',
        visible_to_roles: (Pipeline.DOC_VISIBILITY && Pipeline.DOC_VISIBILITY.accepted_offer) || ['client','mortgage_broker','lawyer','builder']
      });
      if (sdErr) console.warn('[accepted offer] signed copy link skipped:', sdErr.message);
    }

    // Re-fetch docs for attachments
    let offerAtt = null, mlsAtt = null;
    if (pipelineId) {
      const { data: docs } = await db.from('deal_documents')
        .select('id, doc_type, file_name, file_path').eq('pipeline_id', pipelineId);
      const encodeAttachment = async (storagePath, fileName) => {
        const { data, error } = await db.storage.from('deal-docs').download(storagePath);
        if (error || !data) return null;
        const buf = await data.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        }
        const base64 = btoa(bin);
        const mime = fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf'
                   : fileName.toLowerCase().match(/\.(jpg|jpeg)$/) ? 'image/jpeg'
                   : fileName.toLowerCase().endsWith('.png') ? 'image/png'
                   : fileName.toLowerCase().endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                   : 'application/octet-stream';
        return { filename: fileName, mime_type: mime, data: base64 };
      };
      const offerDoc = (docs || []).find(x => x.doc_type === 'accepted_offer');
      const mlsDoc   = (docs || []).find(x => x.doc_type === 'mls_listing');
      if (offerDoc) offerAtt = await encodeAttachment(offerDoc.file_path, offerDoc.file_name);
      if (mlsDoc)   mlsAtt   = await encodeAttachment(mlsDoc.file_path,   mlsDoc.file_name);
    }

    // Build a deal-shaped object for the templates
    const dealForT = {
      ...offer,
      acceptance_date: Pipeline.acceptanceDay(),
      financing_date: fin,
      inspection_date: insSkip ? null : ins,
      inspection_skipped: !!insSkip,
      walkthrough_date: walkSkip ? null : walk,
      walkthrough_skipped: !!walkSkip,
      closing_date: close,
    };
    // Partner (co-buyer) rides along so the lawyer email names both purchasers
    const clientForT = typeof CoBuyer !== 'undefined'
      ? await CoBuyer.attach(client || { full_name: offer.client_name, email: offer.client_email }, client?.id)
      : (client || { full_name: offer.client_name, email: offer.client_email });
    const agent = currentAgent;

    // Per-stakeholder dispatch — email and portal are NOW INDEPENDENT toggles.
    // - email on  + portal off  → email goes out (no portal url)
    // - email off + portal on   → portal token created, URL surfaced via toast for manual share
    // - both on                 → email goes out WITH portal url embedded
    // - both off                → skip this stakeholder entirely
    let queuedDispatch = 0;
    let portalsOnly = 0;
    let heldLawyer = 0;
    const portalUrlsForCopy = [];   // collected so we can show them after the modal closes
    for (const role of ['mortgage_broker','inspector','lawyer']) {
      const wantEmail  = !!document.getElementById(`ad-${role}-on`)?.checked;
      const wantPortal = !!document.getElementById(`ad-${role}-portal`)?.checked;
      if (!wantEmail && !wantPortal) continue;   // nothing to do for this role

      const name  = document.getElementById(`ad-${role}-name`)?.value.trim()  || '';
      const email = document.getElementById(`ad-${role}-email`)?.value.trim() || '';
      const phone = document.getElementById(`ad-${role}-phone`)?.value.trim() || null;
      const firm  = document.getElementById(`ad-${role}-firm`)?.value.trim()  || null;
      if (!name || !email) continue;  // require name + email regardless of channel

      // Save (or upsert) the contact for next time
      if (client?.id) {
        await db.from('client_contacts').upsert({
          client_id: client.id, agent_id: currentAgent.id, role,
          name, email, phone, notes: firm ? `Firm: ${firm}` : null,
          updated_at: new Date().toISOString()
        }, { onConflict: 'client_id,role' });
      }

      // Held until financing clears: no portal token and no email today. Both
      // are created by Pipeline.releaseHeld when financing is approved, so a
      // lawyer on a deal that collapses first is never engaged at all.
      if (role === 'lawyer' && pipelineId && document.getElementById('ad-lawyer-hold')?.checked) {
        heldLawyer += await Pipeline.holdLawyerEmail({
          dealId: pipelineId, clientId: client?.id || null,
          clientName: clientForT.full_name, clientEmail: client?.email || offer.client_email,
          ccClient: !!document.getElementById(`ad-${role}-cc`)?.checked,
          name, email, phone, wantPortal,
          client: clientForT, deal: dealForT,
          attachments: [offerAtt, mlsAtt].filter(Boolean)
        });
        continue;
      }

      // Portal token creation (independent of whether email goes out)
      let portalUrl = null;
      if (wantPortal && pipelineId && client?.id) {
        const { data, error: rpcErr } = await db.rpc('stakeholder_create', {
          p_pipeline_id: pipelineId, p_client_id: client.id,
          p_agent_id: currentAgent.id, p_role: role,
          p_name: name, p_email: email, p_phone: phone,
          p_notes: 'Auto-invited via Offer Accepted modal'
        });
        if (rpcErr) {
          console.error(`[stakeholder_create] ${role} failed:`, rpcErr);
          App.toast(`❌ Portal ${role}: ${rpcErr.message}`, 'var(--red)');
        } else if (data?.ok) {
          portalUrl = data.portal_url;
        } else if (data && !data.ok) {
          console.error(`[stakeholder_create] ${role} returned not-ok:`, data);
          App.toast(`⚠️ Portal ${role}: ${data.error || 'rpc returned not-ok'}`, 'var(--red)');
        }
      } else if (wantPortal && !pipelineId) {
        App.toast(`⚠️ Portal ${role} skipped — no pipeline id (deal didn't insert)`, 'var(--yellow)');
      }

      // Email dispatch
      if (wantEmail) {
        // Per-role attachment policy
        let attachments = [];
        if (role === 'inspector') {
          if (mlsAtt) attachments.push(mlsAtt);
        } else {
          if (offerAtt) attachments.push(offerAtt);
          if (mlsAtt)   attachments.push(mlsAtt);
        }

        const buildTmpl = (pUrl) => role === 'mortgage_broker'
          ? Notify.templates.offer_accepted_broker(name, clientForT, dealForT, agent, pUrl)
          : role === 'inspector'
          ? Notify.templates.offer_accepted_inspector(name, clientForT, dealForT, agent, pUrl)
          : Notify.templates.offer_accepted_lawyer(name, clientForT, dealForT, agent, pUrl);
        const tmpl = buildTmpl(portalUrl);

        const ccClient = document.getElementById(`ad-${role}-cc`)?.checked;
        const clientEmail = client?.email || offer.client_email;

        if (ccClient && clientEmail && portalUrl) {
          // Client is CC'd AND this email carries the stakeholder's PRIVATE portal
          // link. A single CC'd email would expose that portal to the client, so we
          // split it: the stakeholder gets the link; the client's copy is stripped
          // (buildTmpl('') → the template omits the portal-link block).
          await Notify.queue(
            `Offer accepted → ${role.replace('_',' ')} 📨`,
            client?.id, name, email,
            tmpl.subject, tmpl.body, pipelineId,
            null, null, null, attachments
          );
          const clientCopy = buildTmpl('');
          await Notify.queue(
            `Offer accepted → ${role.replace('_',' ')} (client copy) 📨`,
            client?.id, name, clientEmail,
            clientCopy.subject, clientCopy.body, pipelineId,
            null, null, typeof CoBuyer !== 'undefined' ? CoBuyer.cc(null, clientForT) : null, attachments
          );
          queuedDispatch += 2;
        } else {
          let ccEmail = (ccClient && clientEmail) ? clientEmail : null;
          if (ccEmail && typeof CoBuyer !== 'undefined') ccEmail = CoBuyer.cc(ccEmail, clientForT);
          await Notify.queue(
            `Offer accepted → ${role.replace('_',' ')} 📨`,
            client?.id, name, email,
            tmpl.subject, tmpl.body, pipelineId,
            null, null, ccEmail, attachments
          );
          queuedDispatch++;
        }
      } else if (portalUrl) {
        // Portal-only path — collect the URL so we can show it after closing the modal
        portalsOnly++;
        portalUrlsForCopy.push({ role, name, url: portalUrl });
      }
    }

    Pipeline._pendingOffer = null;
    Pipeline._pendingClient = null;
    App.closeModal();
    const parts = [];
    if (queuedDispatch > 0) parts.push(`${queuedDispatch} email${queuedDispatch === 1 ? '' : 's'} queued in Approvals`);
    if (portalsOnly > 0)    parts.push(`${portalsOnly} portal-only link${portalsOnly === 1 ? '' : 's'} created`);
    if (heldLawyer > 0)     parts.push('lawyer held until financing is approved');
    const msgPart = parts.length ? ` + ${parts.join(' + ')}` : '';
    App.toast(`🎉 Pipeline created${msgPart}`);

    // Surface portal-only URLs so Maxwell can copy + send via SMS / WhatsApp
    if (portalUrlsForCopy.length) {
      const html = portalUrlsForCopy.map(p =>
        `<div style="margin:8px 0;padding:10px;background:rgba(124,124,255,0.08);border:1px solid var(--accent2);border-radius:8px;">
           <div style="font-size:11px;color:var(--text2);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px;">${p.role.replace('_',' ')} · ${App.esc(p.name)}</div>
           <div style="font-size:12px;color:var(--text1);word-break:break-all;font-family:monospace;">${App.esc(p.url)}</div>
           <button class="btn btn-sm btn-primary" style="margin-top:6px;" onclick="navigator.clipboard.writeText('${p.url.replace(/'/g, "\\'")}'); App.toast('Copied to clipboard ✓', 'var(--green)');">📋 Copy link</button>
         </div>`
      ).join('');
      setTimeout(() => {
        App.openModal(`
          <div class="modal-title">🔗 Portal links to share manually</div>
          <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
            These stakeholders weren't emailed — copy the link and send via SMS, WhatsApp, or wherever works for them.
          </div>
          ${html}
          <button class="btn btn-secondary" onclick="App.closeModal()" style="margin-top:14px;">Done</button>
        `);
      }, 600);
    }
    Pipeline.load(); Commission.load && Commission.load(); App.loadOverview();
  },

  // Wraps createFromOffer + inserts the Commission row in the same step
  // Today as a local 'YYYY-MM-DD' (not UTC, which is tomorrow after 8:30 pm NL)
  acceptanceDay(now = new Date()) {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  },

  async createFromOfferWithDates(offer, client, dates) {
    // Acceptance is the day Maxwell marks it accepted (local date), not the day
    // the offer was written. It used to save offer.offer_date (Step 4 change).
    const acceptDate = Pipeline.acceptanceDay();
    // Deposit from the offer terms (js/offerprep.js), when recorded
    const terms = (offer && offer.offer_terms) || {};

    // pipeline_id is a separate REQUIRED uuid column (in addition to the auto-PK `id`).
    // commission_rate lives on the `commissions` table, NOT here — including it
    // produces PGRST204 ("column not found in schema cache").
    // Sanitize inputs: client_id can be invalid (orphan UUID) → set to null to avoid FK violation.
    // Force offer_amount to numeric (forms can pass strings with $ signs / commas).
    // CRITICAL: agent_id MUST equal auth.uid() for RLS to pass on the pipeline insert.
    // currentAgent.id might not match auth.uid() in all cases — pull the auth user directly.
    const authUser = await App.getAuthUser();
    const authAgentId = authUser?.id || currentAgent.id;
    const safeClientId = (offer.client_id && typeof offer.client_id === 'string' && offer.client_id.length > 30) ? offer.client_id : null;
    const safeOfferAmt = parseFloat(String(offer.offer_amount || '').replace(/[^0-9.-]/g, '')) || 0;

    // Determine new-build routing. The explicit "This is a New Build" checkbox in
    // the acceptance modal is the SOURCE OF TRUTH (dates.newBuild). Only when the
    // flag wasn't passed at all do we auto-detect (offer flag, then a matching
    // New Build viewing — address first, then client).
    let isNewBuild;
    if (typeof dates.newBuild === 'boolean') {
      isNewBuild = dates.newBuild;
    } else {
      isNewBuild = offer.property_type === 'new_build';
      if (!isNewBuild) {
        try {
          let vq = db.from('viewings').select('id').eq('property_type', 'new_build').limit(1);
          if (offer.property_address)   vq = vq.ilike('property_address', offer.property_address);
          else if (safeClientId)        vq = vq.eq('client_id', safeClientId);
          else                          vq = null;
          if (vq) { const { data: vhit } = await vq.maybeSingle(); if (vhit) isNewBuild = true; }
        } catch(e) { /* fallback is best-effort — never block acceptance */ }
      }
    }

    const _pInsert = {
      pipeline_id: crypto.randomUUID(),
      agent_id: authAgentId,
      client_id: safeClientId,
      client_name: client?.full_name || offer.client_name || 'Unknown',
      client_email: client?.email || offer.client_email || '',
      property_address: offer.property_address || 'Unspecified',
      mls_number: offer.mls_number || null,
      offer_amount: safeOfferAmt,
      acceptance_date: acceptDate,
      ...(Number(terms.deposit_amount) > 0 ? { deposit_amount: Number(terms.deposit_amount) } : {}),
      ...(terms.deposit_due ? { deposit_due_date: terms.deposit_due } : {}),
      inspection_date: dates.ins || null,
      financing_date:  dates.fin || null,
      // Mirror into *_deadline so daily-automation reminders + stakeholder portals see them
      inspection_deadline: dates.ins || null,
      financing_deadline:  dates.fin || null,
      walkthrough_date: dates.walk || null,
      closing_date:    dates.close || null,
      // Sale of the buyer's own home (migration 113). Only sent when set, so a
      // deal without one still saves before that migration is run.
      ...((dates.sale || offer.sale_condition_date) ? { sale_condition_date: dates.sale || offer.sale_condition_date } : {}),
      // A resale offer with written conditions (financing, inspection, etc.)
      // starts in the Conditions stage; a clean offer starts at Accepted.
      stage: (!isNewBuild && ((offer.conditions && String(offer.conditions).trim()) || dates.sale)) ? 'Conditions' : 'Accepted',
      status: 'Active',
      deal_type: isNewBuild ? 'new_build' : 'existing_home'
    };
    let pipelineId = null;
    const { data: pipelineRow, error } = await db.from('pipeline').insert(_pInsert).select('id').single();
    pipelineId = pipelineRow?.id || null;
    if (error) {
      console.error('[Pipeline insert] failed:', error);
      console.error('[Pipeline insert] payload was:', JSON.stringify(_pInsert, null, 2));
      // BLOCKING alert so the error cannot be missed regardless of toast layering or modal state
      alert(`❌ Pipeline insert FAILED\n\nCode: ${error.code || 'n/a'}\nMessage: ${error.message}\nDetails: ${error.details || 'none'}\nHint: ${error.hint || 'none'}\n\nThe payload has been logged to console. Screenshot this and send it.`);
      App.toast(`❌ Pipeline insert: ${error.code || ''} ${error.message}`, 'var(--red)');
      // Last-resort fallback: try without optional columns (older schemas)
      const fallback = { ..._pInsert };
      delete fallback.mls_number;
      delete fallback.sale_condition_date;   // migration 113 not run yet
      delete fallback.client_id;   // also drop client_id in case FK is the issue
      const { error: fbErr } = await db.from('pipeline').insert(fallback).select('id').single().then(r => ({ error: r.error })).catch(e => ({ error: e }));
      if (fbErr) {
        console.error('[Pipeline insert] fallback also failed:', fbErr);
        alert(`❌ Pipeline FALLBACK insert ALSO FAILED\n\nCode: ${fbErr.code || 'n/a'}\nMessage: ${fbErr.message}\n\nScreenshot and send.`);
        App.toast(`❌ Pipeline insert (fallback): ${fbErr.message}`, 'var(--red)');
      }
      const { data: latest } = await db.from('pipeline')
        .select('id').eq('agent_id', currentAgent.id)
        .eq('property_address', offer.property_address)
        .order('created_at', { ascending: false }).limit(1).single();
      pipelineId = latest?.id || null;
    }

    // Guard: if pipeline insert ultimately failed, do NOT proceed with commission /
    // checklist / notify.  Otherwise we end up with orphan commission rows for deals
    // that don't exist in the pipeline (the bug Maxwell spotted).
    if (!pipelineId) {
      console.error('[createFromOfferWithDates] pipeline insert failed — skipping commission + checklist + notify to avoid orphans');
      App.toast('❌ Skipped commission + checklist (pipeline never inserted)', 'var(--red)');
      return;
    }

    // New build → the deal is already tagged deal_type='new_build' above (shows as
    // a New Build card in the pipeline). The construction tracker is created by
    // Maxwell via the rich New Build form. ensureFromDeal only runs if that helper
    // exists on the live module — guarded so acceptance can never throw.
    let welcomed = false;   // new build congratulations (with selections) replaces the generic one below
    if (isNewBuild && typeof NewBuilds !== 'undefined' && typeof NewBuilds.ensureFromDeal === 'function') {
      const buildId = await NewBuilds.ensureFromDeal({
        client_id: safeClientId,
        client_name: client?.full_name || offer.client_name || 'Unknown',
        client_email: client?.email || offer.client_email || '',
        lot_address: offer.property_address || null,
        offer_amount: safeOfferAmt,
        closing_date: dates.close || null,
      });
      // The build held as "Offer Submitted" since the APS upload goes live now
      if (typeof BuildHandoff !== 'undefined') {
        welcomed = await BuildHandoff.onOfferAccepted({ buildId, pipelineId, clientId: safeClientId, acceptDate, closeDate: dates.close || null });
      }
    }

    // Commission row (status=Pending, will flip on close/fell-through). Checked
    // now: a failed insert used to vanish without a word.
    const comm = await Pipeline.ensureCommission({
      client_id: safeClientId,
      client_name: client?.full_name || offer.client_name,
      property_address: offer.property_address,
      offer_amount: offer.offer_amount,
      closing_date: dates.close || null,
      deal_side: 'buy'
    }, dates.rate, dates.basis);
    if (!comm.ok) {
      App.toast(`⚠️ Deal created, but the commission did not save (${comm.error}). It will be retried when you open Commissions.`, 'var(--yellow)');
    }

    await Pipeline.generateChecklist(pipelineId, offer, client, acceptDate);
    if (typeof Notify !== "undefined" && client?.email && !welcomed) {
      try { await Notify.onOfferAccepted(offer, client); } catch(_){}
    }
    await App.logActivity('PIPELINE_CREATED', client?.full_name, client?.email,
      `Deal pipeline + commission created: ${offer.property_address}`, offer.client_id);
  },

  async createFromOffer(offer, client) {
    const today = new Date().toISOString().slice(0,10);
    const acceptDate = offer.offer_date || today;

    // pipeline_id is a separate REQUIRED uuid column on this table.
    const _pInsert = {
      pipeline_id: crypto.randomUUID(),
      agent_id: currentAgent.id,
      client_id: offer.client_id,
      client_name: client?.full_name || offer.client_name,
      client_email: client?.email || '',
      property_address: offer.property_address,
      mls_number: offer.mls_number || null,
      offer_amount: offer.offer_amount,
      acceptance_date: acceptDate,
      // Conditional offer → start in Conditions; clean offer → Accepted.
      stage: (offer.conditions && String(offer.conditions).trim()) ? 'Conditions' : 'Accepted',
      status: 'Active'
    };
    const { data: pipelineRow, error } = await db.from('pipeline')
      .insert(_pInsert).select('id').single();

    let pipelineId = pipelineRow?.id || null;
    if (error) {
      console.warn('Pipeline insert error:', error.message);
      // Fallback: insert without select (older Supabase RLS configs)
      await db.from('pipeline').insert(_pInsert);
      // Re-fetch the new row's ID so checklist generation can proceed
      const { data: latest } = await db.from('pipeline')
        .select('id').eq('agent_id', currentAgent.id)
        .eq('property_address', offer.property_address)
        .order('created_at', { ascending: false }).limit(1).single();
      pipelineId = latest?.id || null;
    }

    // Auto-generate 22-task closing checklist
    await Pipeline.generateChecklist(pipelineId, offer, client, acceptDate);

    // This quick path never recorded a commission at all. Now it does.
    if (pipelineId) {
      const comm = await Pipeline.ensureCommission({
        client_id: offer.client_id,
        client_name: client?.full_name || offer.client_name,
        property_address: offer.property_address,
        offer_amount: offer.offer_amount,
        closing_date: offer.closing_date || null,
        deal_side: 'buy'
      });
      if (!comm.ok) App.toast(`⚠️ Deal created, but the commission did not save (${comm.error}). It will be retried when you open Commissions.`, 'var(--yellow)');
    }

    await App.logActivity('PIPELINE_CREATED', client?.full_name, client?.email,
      `Deal pipeline created: ${offer.property_address}`, offer.client_id);
    Pipeline.load();
  },

  // Generate the standard 22-task closing checklist
  async generateChecklist(pipelineId, offer, client, acceptDate) {
    if (!currentAgent?.id || !pipelineId) return;

    // The task rules live in js/dealchecklist.js (unit tested). Inspection
    // tasks are left out when offer.inspection_skipped is set.
    // Fallback dates follow the shared rule in js/dealdates.js when loaded.
    const tasks = DealChecklist.tasks(offer, acceptDate,
      typeof DealDates !== 'undefined' ? DealDates.defaultsFor(currentAgent) : null);

    const rows = tasks.map(t => ({
      agent_id: currentAgent.id,
      pipeline_id: pipelineId,
      client_id: offer.client_id || null,
      client_name: client?.full_name || '',
      title: t.title,
      category: t.category,
      due_date: t.due,
      done: false
    }));

    await db.from('deal_checklist').insert(rows);
  },

  // ── Commission safety net ─────────────────────────────────────────────────
  // Every live deal must have a commission row. Two holes let one slip:
  // the quick "mark accepted" path (createFromOffer) never wrote one, and the
  // full acceptance path wrote it without checking the result, so a failed
  // insert vanished silently (Chikaeze, 2026-10-03).
  //
  // ensureCommission: looks first (same address + side = already recorded, so
  // never a duplicate), then inserts, retrying without the optional columns an
  // older schema or a bad client id can reject. Returns { ok, created, error }.
  // basisIn 'net' = commission paid on the price net of HST (price ÷ 1.15),
  // e.g. a new build sold HST-included: $630,000 → 2.5% of $547,826.
  async ensureCommission(deal, rateIn, basisIn) {
    if (!currentAgent?.id || !deal?.property_address) return { ok: false, error: 'no deal' };
    const side = deal.deal_side === 'sell' ? 'sell' : 'buy';
    const { data: existing, error: qErr } = await db.from('commissions')
      .select('id').eq('agent_id', currentAgent.id)
      .eq('property_address', deal.property_address).eq('deal_side', side)
      .neq('status', 'Archived').limit(1);   // archived = an earlier deal on this address that fell through
    if (qErr) return { ok: false, error: qErr.message };
    if (existing && existing.length) return { ok: true, created: false };

    const sale = parseFloat(deal.offer_amount) || 0;
    const rate = parseFloat(rateIn) || 2.5;
    const brokerPct = 20, taxPct = 15;
    // sale_price stays the full purchase price; only the commission base changes.
    const base = basisIn === 'net' ? sale / (1 + taxPct / 100) : sale;
    const gross = base * rate / 100;
    const hst = gross * taxPct / 100;
    // eXp takes its split on the commission before HST, both sides
    // (production report, Nov 2026).
    const brokerFee = gross * brokerPct / 100;
    const row = {
      agent_id: currentAgent.id,
      client_name: deal.client_name || (side === 'sell' ? 'Seller' : 'Client'),
      property_address: deal.property_address,
      sale_price: sale,
      commission_rate: rate,
      gross_commission: gross,
      hst_collected: hst,
      brokerage_fee_rate: brokerPct,
      brokerage_fees: brokerFee,
      agent_net: (gross + hst) - brokerFee,
      close_date: deal.closing_date || null,
      status: 'Pending',
      deal_side: side,
      client_id: deal.client_id && String(deal.client_id).length > 30 ? deal.client_id : null
    };
    let { error } = await db.from('commissions').insert(row);
    if (error && row.client_id) { delete row.client_id; ({ error } = await db.from('commissions').insert(row)); }
    if (error) { delete row.deal_side; ({ error } = await db.from('commissions').insert(row)); }
    if (error) {
      console.error('[ensureCommission] insert failed:', error);
      if (App.logError) App.logError(error, { where: 'ensureCommission', address: deal.property_address });
      return { ok: false, error: error.message };
    }
    return { ok: true, created: true };
  },

  // Self-check, run whenever the Commissions screen loads: any live deal in the
  // pipeline with no commission gets one, at the default rate, and Maxwell is
  // told. Closed and fell-through deals are left alone (history), and a
  // commission he deleted himself is never put back (Commission.doDelete logs
  // COMMISSION_DELETED, which this reads).
  _reconciling: false,
  async reconcileCommissions() {
    if (!currentAgent?.id || Pipeline._reconciling) return [];
    Pipeline._reconciling = true;
    const fixed = [];
    try {
      const [{ data: deals, error: dErr }, { data: comms }, { data: deleted }] = await Promise.all([
        db.from('pipeline').select('id, client_id, client_name, property_address, offer_amount, closing_date, deal_side, stage, status')
          .eq('agent_id', currentAgent.id).in('stage', ['Accepted', 'Conditions', 'Closing']),
        db.from('commissions').select('property_address, deal_side').eq('agent_id', currentAgent.id).neq('status', 'Archived'),
        db.from('activity_log').select('description').eq('agent_id', currentAgent.id).eq('activity_type', 'COMMISSION_DELETED')
      ]);
      if (dErr || !deals) return [];
      const norm = s => String(s || '').trim().toLowerCase();
      const have = new Set((comms || []).map(c => norm(c.property_address) + '|' + (c.deal_side === 'sell' ? 'sell' : 'buy')));
      const gone = (deleted || []).map(x => norm(x.description));
      for (const d of deals) {
        if (!d.property_address || d.status === 'Archived') continue;
        const side = d.deal_side === 'sell' ? 'sell' : 'buy';
        if (have.has(norm(d.property_address) + '|' + side)) continue;
        if (gone.some(t => t.includes(norm(d.property_address)) && t.includes('[' + side + ']'))) continue;
        const r = await Pipeline.ensureCommission(d);
        if (r.ok && r.created) {
          fixed.push(d);
          have.add(norm(d.property_address) + '|' + side);
          await App.logActivity('COMMISSION_AUTO_RECORDED', d.client_name, null,
            `Commission was missing for ${d.property_address} [${side}]. Recorded automatically at 2.5%. Check the rate.`, d.client_id || null);
        }
      }
    } catch (e) {
      console.warn('[reconcileCommissions] skipped', e);
    } finally {
      Pipeline._reconciling = false;
    }
    if (fixed.length) {
      App.toast(`🔧 Found ${fixed.length} deal${fixed.length > 1 ? 's' : ''} with no commission (${fixed.map(d => d.client_name || d.property_address).join(', ')}). Recorded at 2.5%: check the rate.`, 'var(--yellow)');
    }
    await Pipeline.syncDealDateCopies();
    return fixed;
  },

  // The deal's closing date is copied in two other places: the commission
  // (written once when the deal was accepted) and, on a new build, the build's
  // possession date. When the deal's date moves (reschedule, edit), both move
  // with it, or "Coming into your account" and the cap order show the old day
  // (Zinabu, 2026-11-01), and the next build-step tick writes the old
  // possession date back onto the deal (NewBuilds.syncPipeline).
  // Commissions match by address + side; one already Paid or Archived is
  // history and keeps its date. Runs on the Commissions screen load and after
  // every date save (via Notify.reconcileDealReminders).
  async syncDealDateCopies(dealIds = null) {
    if (!currentAgent?.id) return 0;
    try {
      let q = db.from('pipeline').select('id, client_name, property_address, deal_side, deal_type, closing_date, status')
        .eq('agent_id', currentAgent.id).in('stage', ['Accepted', 'Conditions', 'Closing']).not('closing_date', 'is', null);
      if (dealIds?.length) q = q.in('id', dealIds);
      const [{ data: deals }, { data: comms }] = await Promise.all([
        q,
        db.from('commissions').select('id, property_address, deal_side, close_date, status')
          .eq('agent_id', currentAgent.id)
      ]);
      if (!deals?.length) return 0;
      const norm = s => String(s || '').trim().toLowerCase();
      const key = (addr, side) => norm(addr) + '|' + (side === 'sell' ? 'sell' : 'buy');
      const want = {};
      for (const d of deals) if (d.property_address && d.status !== 'Archived') want[key(d.property_address, d.deal_side)] = String(d.closing_date).slice(0, 10);
      let n = 0;
      for (const c of comms || []) {
        if (c.status === 'Paid' || c.status === 'Archived') continue;
        const day = want[key(c.property_address, c.deal_side)];
        if (!day || String(c.close_date || '').slice(0, 10) === day) continue;
        const { error } = await db.from('commissions').update({ close_date: day }).eq('id', c.id);
        if (!error) {
          n++;
          const local = (typeof Commission !== 'undefined' && Commission.all || []).find(x => x.id === c.id);
          if (local) local.close_date = day;
        } else console.warn('[syncDealDateCopies] update failed', c.id, error.message);
      }
      // New build: the build's possession date follows the deal (same match as syncPipeline)
      for (const d of deals.filter(x => x.deal_type === 'new_build' && x.client_name && x.status !== 'Archived')) {
        const day = String(d.closing_date).slice(0, 10);
        const { data: up } = await db.from('new_builds').update({ est_completion_date: day })
          .eq('agent_id', currentAgent.id).eq('client_name', d.client_name).neq('est_completion_date', day).select('id');
        n += up?.length || 0;
      }
      return n;
    } catch (e) {
      console.warn('[syncDealDateCopies] skipped', e);
      return 0;
    }
  },

  // ── The sell-side list ────────────────────────────────────────────────────
  // A sell-side deal used to land in the pipeline with nothing on it, because
  // generateChecklist only ever ran on the buy path — and its 22 tasks are buyer
  // tasks anyway ("client must prepare bank draft", "coordinate key handover
  // with listing agent", which on a listing is Maxwell himself).
  //
  // This is the same job seen from the other side of the table: chasing the
  // other side's deposit and financing, getting the seller's own lawyer and
  // paperwork moving, emptying the house, and handing over the keys.
  async generateSellerChecklist(pipelineId, deal, client, acceptDate) {
    if (!currentAgent?.id || !pipelineId) return;

    const addDays = (base, n) => {
      const d = new Date(String(base).slice(0, 10) + 'T00:00:00');
      d.setDate(d.getDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const close = deal?.closing_date || null;
    const beforeClose = n => close ? addDays(close, -n) : addDays(acceptDate, 25);

    const tasks = [
      // Getting it firm
      { title: "Send the accepted offer to the seller's lawyer",            category: 'Legal',      due: addDays(acceptDate, 1) },
      { title: 'Confirm the deposit reached the brokerage trust account',   category: 'Legal',      due: deal?.deposit_due_date || addDays(acceptDate, 1) },
      { title: "Chase the buyer's financing letter",                        category: 'Financing',  due: deal?.financing_date || addDays(acceptDate, 10) },
      { title: 'Coordinate access for the home inspection',                 category: 'Inspection', due: addDays(acceptDate, 5) },
      { title: 'Go through the inspection outcome with the seller',         category: 'Inspection', due: addDays(acceptDate, 9) },
      { title: 'Get every condition waived in writing',                     category: 'Legal',      due: addDays(acceptDate, 12) },
      { title: 'Update the MLS status',                                     category: 'General',    due: addDays(acceptDate, 2) },

      // The seller's own move
      { title: 'Remind the seller to book movers',                          category: 'Moving',     due: addDays(acceptDate, 14) },
      { title: 'Remind the seller to cancel or transfer utilities',         category: 'General',    due: beforeClose(7) },
      { title: 'Remind the seller to cancel home insurance from closing',   category: 'General',    due: beforeClose(5) },
      { title: 'Remind the seller to redirect mail',                        category: 'General',    due: beforeClose(10) },
      { title: 'Confirm what stays with the house and what goes',           category: 'General',    due: addDays(acceptDate, 7) },

      // Closing
      { title: "Confirm closing figures with the seller's lawyer",          category: 'Legal',      due: beforeClose(3) },
      { title: 'Arrange the final walkthrough with the buyer\'s agent',     category: 'General',    due: beforeClose(1) },
      { title: 'Arrange key handover',                                      category: 'General',    due: close || addDays(acceptDate, 30) },
      { title: 'Confirm the commission was released to the brokerage',      category: 'Legal',      due: close ? addDays(close, 2) : addDays(acceptDate, 32) },
      { title: 'Post-closing: thank the seller and ask for a review',       category: 'General',    due: close ? addDays(close, 3) : addDays(acceptDate, 33) },
    ];

    const rows = tasks.map(t => ({
      agent_id: currentAgent.id,
      pipeline_id: pipelineId,
      client_id: deal?.client_id || null,
      client_name: client?.full_name || deal?.client_name || '',
      title: t.title,
      category: t.category,
      due_date: t.due,
      done: false
    }));

    const { error } = await db.from('deal_checklist').insert(rows);
    if (error) console.warn('[generateSellerChecklist] insert failed:', error.message);
    return !error;
  },

  // ── CONDITION CONFIRMATIONS (financing / inspection) ───────────────────────
  // A deadline arriving is not the same thing as a lender approving. Financing
  // and Inspection therefore wait on an explicit yes/no from Maxwell before the
  // bar ticks them off — everything else on the card stays date-driven.
  //
  //   pending  → date is still in the future, nothing to answer yet
  //   asking   → date has arrived and no answer is on file (the prompt shows)
  //   snoozed  → answered "ask me again on <date>"
  //   blocked  → answered "not yet" and the deal is waiting on a decision
  //   extended → deadline was moved out; will ask again on the new date
  //   cleared  → approved / passed / waived — this is the only ✓ state
  //   skipped  → inspection was explicitly skipped on the card
  CONDITIONS: {
    // Deposit — sell side only (migration 093). Same shape as the others, so it
    // rides the existing strip, prompts, and amendment history for free.
    deposit: {
      label: 'Deposit', icon: '💰',
      dateCol: 'deposit_due_date', deadlineCol: 'deposit_due_date',
      question: 'Has the deposit been received?',
      yesLabel: '✅ Yes, it is in', clearedWord: 'Received',
      reasons: {
        not_sent:        "Buyer's side has not sent it",
        in_transit:      'Sent, not landed yet',
        wrong_amount:    'Wrong amount came through',
        awaiting_trust:  'Waiting on the brokerage trust account',
        buyer_delay:     'Buyer asked for more time',
        other:           'Other'
      }
    },
    financing: {
      label: 'Financing', icon: '🏦',
      dateCol: 'financing_date', deadlineCol: 'financing_deadline',
      question: 'Has financing been approved?',
      // On a listing, the same milestone arrives as a letter from the other side.
      sellQuestion: "Has the buyer's financing letter come in?",
      sellYesLabel: '✅ Yes, letter received',
      yesLabel: '✅ Yes, approved', clearedWord: 'Approved',
      reasons: {
        awaiting_lender: 'Still waiting on the lender',
        lender_docs:     'Lender needs more documents',
        appraisal_low:   'Appraisal came in low',
        underwriting:    'Underwriting / credit issue',
        lender_change:   'Client is switching lenders',
        declined:        'Financing was declined',
        other:           'Other'
      }
    },
    inspection: {
      label: 'Inspection', icon: '🔍',
      dateCol: 'inspection_date', deadlineCol: 'inspection_deadline',
      question: 'Did the inspection clear?',
      yesLabel: '✅ Yes, cleared', clearedWord: 'Cleared',
      reasons: {
        not_done:       'Inspection has not happened yet',
        report_pending: 'Inspector report not back yet',
        repairs_needed: 'Repairs needed / negotiating',
        major_defect:   'Major defect found',
        reinspection:   'Re-inspection required',
        other:          'Other'
      }
    },
    // Schedule A: the buyer must sell their own home first (migration 113).
    sale: {
      label: 'Sale of their home', icon: '🏡',
      dateCol: 'sale_condition_date', deadlineCol: 'sale_condition_date',
      question: 'Has their own home sold firm?',
      yesLabel: '✅ Yes, sold firm', clearedWord: 'Sold firm',
      reasons: {
        not_listed:      'Not listed yet',
        no_offers:       'Listed, no acceptable offer yet',
        conditional:     'Sold, but still conditional',
        buyer_fell_away: 'Their buyer fell through',
        other:           'Other'
      }
    }
  },

  // Attention amber. NOT var(--yellow) — that token is a muted grey in this
  // theme (css/app.css :root), which reads as "inert" on a question that is
  // holding the whole deal up. #f59e0b is the same amber the notification bell
  // and the Overview "Pending Now" tiles already use.
  _ASK_COLOR: '#f59e0b',

  conditionState(d, key) {
    const meta = Pipeline.CONDITIONS[key];
    if (!meta || !d) return 'none';
    const today = new Date(); today.setHours(0,0,0,0);
    const raw0 = d[meta.dateCol];
    const past = (v) => !!v && new Date(String(v).slice(0,10) + 'T00:00:00') <= today;
    // Finished deals are history — never prompt on them. Closed reads fully
    // cleared; fell-through keeps the old date-driven read so a dead deal's bar
    // looks exactly like it did before conditions became answer-driven.
    if (['Closed','Done'].includes(d.stage)) return 'cleared';
    if (d.stage === 'Fell Through') return past(raw0) ? 'cleared' : 'none';
    if (key === 'inspection' && d.inspection_skipped) return 'skipped';
    const status = d[key + '_status'];
    if (status === 'cleared') return 'cleared';
    if (status === 'blocked') return 'blocked';
    const raw = raw0;
    if (!raw) return 'none';
    const due = new Date(String(raw).slice(0,10) + 'T00:00:00');
    if (due > today) return d[key + '_status_reason'] ? 'extended' : 'pending';
    const snooze = d[key + '_snooze_until'];
    if (snooze && new Date(String(snooze).slice(0,10) + 'T00:00:00') > today) return 'snoozed';
    return 'asking';
  },

  // MLS-style deal status, computed from the deal itself so every existing and
  // future deal follows the same rule (Matrix: UC → STFRM → Sold):
  //   UNDER CONTRACT  offer accepted, a condition is still open      (amber)
  //   STFRM           financing approved AND inspection / sale of
  //                   their home cleared, skipped or not a condition  (indigo)
  //   SOLD            deal closed                                     (green)
  // One source for both the badge's words AND its colour, so they can never
  // disagree again (before: colour came from stage, words from financing).
  mlsStatus(d) {
    if (!d) return { key: 'uc', label: 'UNDER CONTRACT', cls: 'badge-conditions' };
    if (d.stage === 'Closed')       return { key: 'sold', label: 'SOLD', cls: 'badge-accepted' };
    if (d.stage === 'Fell Through') return { key: 'fell', label: 'FELL THROUGH', cls: 'badge-rejected' };
    const fin  = Pipeline.conditionState(d, 'financing');
    const ins  = Pipeline.conditionState(d, 'inspection');
    const sale = Pipeline.conditionState(d, 'sale');
    const firm = fin === 'cleared'
      && ['cleared', 'skipped', 'none'].includes(ins)
      && ['cleared', 'none'].includes(sale);
    return firm
      ? { key: 'firm', label: 'STFRM', cls: 'badge-viewings' }
      : { key: 'uc',   label: 'UNDER CONTRACT', cls: 'badge-conditions' };
  },

  // One compact row per condition, sitting above the dates grid. Only renders
  // conditions that have something to say — a question, a block, an extension,
  // or a recorded ✓ — so a brand-new deal shows nothing at all.
  conditionStripHtml(d, keys) {
    if (!d || ['Closed','Fell Through'].includes(d.stage)) return '';
    let rows = '';
    // Sell-side deals ask about the deposit and the financing letter. Inspection
    // is the buyer's condition to clear, not the listing side's to chase.
    const isSell = (d.deal_side || 'buy') === 'sell';
    const defaults = isSell ? ['deposit','financing'] : ['financing','inspection','sale'];
    (keys || defaults).forEach(key => {
      const meta0 = Pipeline.CONDITIONS[key];
      // Same milestone, different words depending on which side of it you sit.
      const meta = (isSell && meta0.sellQuestion)
        ? { ...meta0, question: meta0.sellQuestion, yesLabel: meta0.sellYesLabel || meta0.yesLabel }
        : meta0;
      const state = Pipeline.conditionState(d, key);
      const due   = d[meta.dateCol] ? App.fmtDate(d[meta.dateCol]) : '';
      const reason = d[key + '_status_reason']
        ? (meta.reasons[d[key + '_status_reason']] || 'Other') : '';
      const note = d[key + '_status_note'] ? ` — ${App.esc(d[key + '_status_note'])}` : '';

      if (state === 'asking') {
        const amber = Pipeline._ASK_COLOR;
        rows += `<div style="padding:8px 10px;background:rgba(245,158,11,0.10);border:1px solid ${amber};border-radius:8px;margin-bottom:8px;">
          <div style="font-size:12px;font-weight:700;color:${amber};margin-bottom:2px;">${meta.icon} ${meta.question}</div>
          <div style="font-size:11px;color:var(--text2);margin-bottom:7px;">Deadline was ${due}. The bar will not tick this off until you answer.</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-green btn-sm" style="font-size:11px;padding:4px 10px;" onclick="Pipeline.confirmCondition('${d.id}','${key}')">${meta.yesLabel}</button>
            <button class="btn btn-outline btn-sm" style="font-size:11px;padding:4px 10px;border-color:${amber};color:${amber};" onclick="Pipeline.askConditionOutcome('${d.id}','${key}')">Not yet</button>
          </div>
        </div>`;
      } else if (state === 'blocked') {
        rows += `<div style="padding:8px 10px;background:rgba(220,38,38,0.10);border:1px solid var(--red);border-radius:8px;margin-bottom:8px;">
          <div style="font-size:12px;font-weight:700;color:var(--red);margin-bottom:2px;">${meta.icon} ${meta.label} not cleared</div>
          <div style="font-size:11px;color:var(--text2);margin-bottom:7px;">${App.esc(reason || 'Waiting on a decision')}${note}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-green btn-sm" style="font-size:11px;padding:4px 10px;" onclick="Pipeline.confirmCondition('${d.id}','${key}')">${meta.yesLabel}</button>
            <button class="btn btn-outline btn-sm" style="font-size:11px;padding:4px 10px;" onclick="Pipeline.askConditionOutcome('${d.id}','${key}')">Update</button>
          </div>
        </div>`;
      } else if (state === 'snoozed') {
        rows += `<div style="padding:6px 10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11px;color:var(--text2);">${meta.icon} ${meta.label} — asking again ${App.fmtDate(d[key + '_snooze_until'])}</span>
          <button class="btn btn-outline btn-sm" style="font-size:10px;padding:3px 8px;" onclick="Pipeline.askConditionOutcome('${d.id}','${key}')">Answer now</button>
        </div>`;
      } else if (state === 'extended') {
        rows += `<div style="padding:6px 10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;margin-bottom:8px;font-size:11px;color:var(--text2);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span>${meta.icon} ${meta.label} extended to <strong style="color:var(--text1);">${due}</strong>${reason ? ` — ${App.esc(reason)}` : ''}${note}</span>
          <a href="#" onclick="event.preventDefault();Pipeline.openAmendments('${d.id}')" style="color:var(--accent);font-size:11px;white-space:nowrap;">📜 Amendment</a>
        </div>`;
      } else if (state === 'cleared' && d[key + '_status'] === 'cleared') {
        rows += `<div style="padding:6px 10px;background:rgba(34,197,94,0.08);border:1px solid var(--green);border-radius:8px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11px;color:var(--green);font-weight:600;">${meta.icon} ${meta.label}: ${meta.clearedWord}${d[key + '_status_at'] ? ' ' + App.fmtDate(d[key + '_status_at']) : ''}</span>
          <button class="btn btn-outline btn-sm" style="font-size:10px;padding:3px 8px;" onclick="Pipeline.reopenCondition('${d.id}','${key}')">Undo</button>
        </div>`;
      }
    });
    return rows;
  },

  // "Yes" — the condition cleared. Records the answer, ticks the bar off.
  async confirmCondition(id, key, opts = {}) {
    const meta = Pipeline.CONDITIONS[key];
    const rec  = Pipeline.all?.find(x => x.id === id);
    if (!meta || !rec) { App.toast('⚠️ Deal not found'); return; }
    // Financing is the moment the held lawyer email was waiting for. Ask how
    // to release it rather than silently sending, or silently forgetting it.
    if (key === 'financing' && !opts.heldChecked) {
      const held = await Pipeline._heldFor(id);
      if (held.length) { Pipeline._askReleaseHeld(id, held); return; }
    }
    if (key === 'financing' && !opts.updateChecked) {
      const early = await Pipeline._earlyLawyerFor(id);
      if (early) { Pipeline._askLawyerUpdate(id, early); return; }
    }
    const now = new Date().toISOString();
    const updates = {
      [key + '_status']:        'cleared',
      [key + '_status_at']:     now,
      [key + '_status_reason']: null,
      [key + '_snooze_until']:  null,
      updated_at: now
    };
    const { error } = await db.from('pipeline').update(updates).eq('id', id);
    if (error) { App.toast(`⚠️ ${error.message}`); return; }
    await Pipeline.notifyDealUpdate(id, updates);   // client notice — before rec is mutated
    Object.assign(rec, updates);
    await Pipeline._logConditionEvent(id, key, {
      outcome: 'cleared',
      date_from: rec[meta.dateCol] ? String(rec[meta.dateCol]).slice(0,10) : null
    });
    App.toast(`✅ ${meta.label}: ${meta.clearedWord.toLowerCase()}`);
    // New build: financing was one of the two things the vendor emails wait for
    if (key === 'financing' && typeof VendorMail !== 'undefined') VendorMail.onFinancingCleared(id).catch(() => 0);
    if (opts.lawyerUpdate && await Pipeline.queueLawyerFinancingUpdate(id)) {
      App.toast('📬 Update for the lawyer is in Approvals');
    }
    if (opts.release) {
      const n = await Pipeline.releaseHeld(id, opts.release);
      if (n) App.toast(opts.release === 'send'
        ? '✅ Financing approved. The lawyer email has been sent.'
        : '✅ Financing approved. The lawyer email is waiting in Approvals.');
    }
    Pipeline.render(Pipeline.all);
  },

  // Undo a "Yes" recorded by mistake — puts the question back on the card.
  async reopenCondition(id, key) {
    const rec = Pipeline.all?.find(x => x.id === id);
    if (!rec) { App.toast('⚠️ Deal not found'); return; }
    const now = new Date().toISOString();
    const updates = { [key + '_status']: null, [key + '_status_at']: null, [key + '_snooze_until']: null, updated_at: now };
    const { error } = await db.from('pipeline').update(updates).eq('id', id);
    if (error) { App.toast(`⚠️ ${error.message}`); return; }
    Object.assign(rec, updates);
    Pipeline.render(Pipeline.all);
  },

  // "Not yet" — ask why, then what to do about it.
  askConditionOutcome(id, key) {
    const meta = Pipeline.CONDITIONS[key];
    const rec  = Pipeline.all?.find(x => x.id === id);
    if (!meta || !rec) { App.toast('⚠️ Deal not found'); return; }
    const current = rec[meta.dateCol] ? String(rec[meta.dateCol]).slice(0,10) : '';
    const plus = (base, n) => {
      const dt = base ? new Date(base + 'T00:00:00') : new Date();
      dt.setDate(dt.getDate() + n);
      return dt.toISOString().slice(0,10);
    };
    const reasonOpts = Object.entries(meta.reasons)
      .map(([code, label]) => `<option value="${code}">${label}</option>`).join('');
    // Remembered so flipping the action dropdown back to "Extend" restores the
    // deadline suggestion instead of leaving yesterday's snooze date in the box.
    Pipeline._condModal = { id, key, extendDefault: plus(current, 7) };

    App.openModal(`
      <h3 style="margin:0 0 6px;">${meta.icon} ${meta.label} — what is holding it up?</h3>
      <div class="text-muted" style="font-size:13px;margin-bottom:14px;">${App.esc(rec.client_name || '')} — ${App.esc(rec.property_address || '')}</div>
      ${current ? `<div style="font-size:12px;color:var(--text2);margin-bottom:14px;">Current ${meta.label.toLowerCase()} date: <strong style="color:var(--text1);">${App.fmtDate(current)}</strong></div>` : ''}

      <label class="form-label">Reason</label>
      <select id="cond-reason" class="form-input">${reasonOpts}</select>

      <label class="form-label" style="margin-top:12px;">What happens next</label>
      <select id="cond-action" class="form-input" onchange="Pipeline._condActionChanged()">
        <option value="extend">Extend the deadline</option>
        <option value="snooze">Nothing changes — ask me again later</option>
        <option value="waive">Condition satisfied anyway (waive it)</option>
        <option value="fell_through">The deal is falling through</option>
      </select>

      <div id="cond-date-row" style="margin-top:12px;">
        <label class="form-label" id="cond-date-label">New ${meta.label.toLowerCase()} deadline</label>
        <input id="cond-date" type="date" class="form-input" value="${plus(current, 7)}">
      </div>

      <label class="form-label" style="margin-top:12px;">Notes (optional)</label>
      <textarea id="cond-notes" class="form-input" rows="3" placeholder="e.g. 'Lender needs the updated employment letter before Friday'"></textarea>

      <div style="display:flex;gap:8px;margin-top:18px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="Pipeline._submitConditionIssue('${id}','${key}')">Save</button>
      </div>
    `);
  },

  // Swaps the date row between "new deadline" and "remind me on" — and hides it
  // entirely for the two actions that need no date.
  _condActionChanged() {
    const action = document.getElementById('cond-action')?.value;
    const row    = document.getElementById('cond-date-row');
    const label  = document.getElementById('cond-date-label');
    const input  = document.getElementById('cond-date');
    if (!row || !label || !input) return;
    if (action === 'extend') {
      row.style.display = 'block';
      label.textContent = 'New deadline';
      if (Pipeline._condModal?.extendDefault) input.value = Pipeline._condModal.extendDefault;
    } else if (action === 'snooze') {
      row.style.display = 'block';
      label.textContent = 'Ask me again on';
      const t = new Date(); t.setDate(t.getDate() + 1);
      input.value = t.toISOString().slice(0,10);
    } else {
      row.style.display = 'none';
    }
  },

  async _submitConditionIssue(id, key) {
    const meta = Pipeline.CONDITIONS[key];
    const rec  = Pipeline.all?.find(x => x.id === id);
    if (!meta || !rec) { App.toast('⚠️ Deal not found'); return; }
    const action  = document.getElementById('cond-action')?.value || 'extend';
    const reason  = document.getElementById('cond-reason')?.value || 'other';
    const notes   = (document.getElementById('cond-notes')?.value || '').trim();
    const picked  = document.getElementById('cond-date')?.value || '';
    const oldDate = rec[meta.dateCol] ? String(rec[meta.dateCol]).slice(0,10) : null;

    const now = new Date().toISOString();
    const updates = {
      [key + '_status_reason']: reason,
      [key + '_status_note']:   notes || null,
      [key + '_status_at']:     now,
      updated_at: now
    };
    let outcome = 'blocked';
    let newDate = null;

    if (action === 'extend') {
      if (!picked) { App.toast('⚠️ Pick a new deadline'); return; }
      if (oldDate && picked === oldDate) { App.toast('⚠️ That is the same date as now'); return; }
      newDate = picked;
      // Migration 063: always write BOTH date column pairs.
      updates[meta.dateCol]           = newDate;
      updates[meta.deadlineCol]       = newDate;
      updates[key + '_status']        = null;   // ask again when the new date lands
      updates[key + '_snooze_until']  = null;
    } else if (action === 'snooze') {
      const t = new Date(); t.setDate(t.getDate() + 1);
      updates[key + '_status']       = null;
      updates[key + '_snooze_until'] = picked || t.toISOString().slice(0,10);
    } else if (action === 'waive') {
      updates[key + '_status']       = 'cleared';
      updates[key + '_snooze_until'] = null;
      outcome = 'cleared';
    } else {
      updates[key + '_status']       = 'blocked';
      updates[key + '_snooze_until'] = null;
    }

    const { error } = await db.from('pipeline').update(updates).eq('id', id);
    if (error) { console.error('condition update:', error); App.toast(`⚠️ ${error.message}`); return; }
    // A snooze is Maxwell's own reminder, not news — everything else is.
    if (action !== 'snooze') await Pipeline.notifyDealUpdate(id, updates);
    Object.assign(rec, updates);
    if (typeof Notify !== 'undefined' && Notify.reconcileDealReminders) Notify.reconcileDealReminders([id]);   // old-date reminders withdrawn

    await Pipeline._logConditionEvent(id, key, {
      outcome, action, reason, notes,
      date_from: oldDate, date_to: newDate || oldDate
    });

    App.closeModal();
    if (action === 'extend') {
      App.toast(`↻ ${meta.label} deadline moved to ${App.fmtDate(newDate)}`);
      try { App.pushNotify?.(`${meta.label} extended`, `${rec.client_name || 'Deal'} — new deadline ${App.fmtDate(newDate)}`, 'pipeline'); } catch (e) {}
    } else if (action === 'waive') {
      App.toast(`✅ ${meta.label} condition waived`);
    } else if (action === 'snooze') {
      App.toast(`⏰ Will ask again ${App.fmtDate(updates[key + '_snooze_until'])}`);
    }

    // An extension just added an amendment — reload so the Amendments count and
    // history pick it up, not just the date on the card.
    if (action === 'extend') await Pipeline.load(); else Pipeline.render(Pipeline.all);
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
    if (action === 'waive' && key === 'financing') {
      const n = await Pipeline.releaseHeld(id, 'review');
      if (n) App.toast('✅ Financing waived. The held lawyer email is now in Approvals.');
      if (typeof VendorMail !== 'undefined') VendorMail.onFinancingCleared(id).catch(() => 0);
    }
    if (action === 'fell_through') Pipeline.markFellThrough(id);
  },

  // ── AMENDMENTS ─────────────────────────────────────────────────────────────
  // Every deadline you move is an amendment to the agreement. The log rows are
  // written automatically by _submitConditionIssue / _submitReschedule; these
  // functions are how you SEE that history, correct the last entry, and file
  // the signed amendment against the deal.
  amendmentsFor(dealId) {
    return (Pipeline._amendmentsByDeal || {})[dealId] || [];
  },

  _amendmentKindLabel(kind) {
    return kind === 'financing'  ? '🏦 Financing deadline'
         : kind === 'inspection' ? '🔍 Inspection deadline'
         :                         '📅 Closing date';
  },

  _amendmentReasonLabel(a) {
    if (a.kind === 'closing') {
      return {
        lender_delay: 'Lender / financing delay', lawyer_title: 'Lawyer / title issue',
        buyer_docs: 'Buyer documentation outstanding', seller_delay: 'Seller-side delay',
        property_condition: 'Property condition / inspection issue',
        insurance: 'Insurance not finalized', other: 'Other'
      }[a.reason] || a.reason || '';
    }
    return Pipeline.CONDITIONS[a.kind]?.reasons?.[a.reason] || a.reason || '';
  },

  async openAmendments(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) { App.toast('⚠️ Deal not found'); return; }
    const list = Pipeline.amendmentsFor(dealId);
    const papers = (Pipeline._docsByDeal?.[dealId] || []).filter(x => x.doc_type === 'amendment');

    // Only the newest entry of each kind can be corrected — older ones are
    // history and stay untouched, same rule the closing reschedule log follows.
    const newestByKind = {};
    list.forEach(a => { if (!newestByKind[a.kind]) newestByKind[a.kind] = a.id; });

    const rows = list.map(a => {
      const editable = newestByKind[a.kind] === a.id;
      const fix = !editable ? ''
        : a.kind === 'closing'
          ? `<a href="#" onclick="event.preventDefault();Pipeline.editLastReschedule('${dealId}')" style="color:var(--accent);font-size:11px;">✏️ Correct</a>`
          : `<a href="#" onclick="event.preventDefault();Pipeline.editLastConditionAmendment('${dealId}','${a.kind}')" style="color:var(--accent);font-size:11px;">✏️ Correct</a>`;
      const reason = Pipeline._amendmentReasonLabel(a);
      return `<div style="padding:9px 11px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--bg);">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">
          <div style="font-size:12px;font-weight:700;color:var(--text1);">${Pipeline._amendmentKindLabel(a.kind)}</div>
          ${fix}
        </div>
        <div style="font-size:12px;color:var(--text1);margin-top:3px;">
          ${a.date_from ? App.fmtDate(a.date_from) : '—'} <span style="color:var(--text3);">→</span> <strong>${a.date_to ? App.fmtDate(a.date_to) : '—'}</strong>
        </div>
        ${reason ? `<div style="font-size:11px;color:var(--text2);margin-top:2px;">${App.esc(reason)}</div>` : ''}
        ${a.notes ? `<div style="font-size:11px;color:var(--text2);margin-top:2px;font-style:italic;">${App.esc(a.notes)}</div>` : ''}
        <div style="font-size:10px;color:var(--text3);margin-top:4px;">Recorded ${new Date(a.created_at).toLocaleString()}</div>
      </div>`;
    }).join('');

    App.openModal(`
      <div class="modal-title">📜 Amendments</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">
        ${App.esc(d.client_name || 'This deal')} — every deadline change on this agreement, oldest at the bottom.
      </div>
      ${rows || '<div style="text-align:center;padding:20px;color:var(--text3);font-size:12px;">No deadlines have been moved on this deal yet.</div>'}

      <div style="margin-top:14px;padding:11px;border:1px dashed var(--accent);border-radius:10px;">
        <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Signed paperwork</div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:8px;">
          ${papers.length
            ? `📎 ${papers.length} signed amendment${papers.length > 1 ? 's' : ''} on file.`
            : 'No signed amendment filed against this deal yet. The log above is your record of the change; the signed form is the paper behind it.'}
        </div>
        <button class="btn btn-outline btn-block" style="font-size:12px;" onclick="Pipeline.openDocs('${dealId}','amendment')">📤 Attach signed amendment</button>
      </div>

      <button class="btn btn-outline btn-block" style="margin-top:12px;" onclick="App.closeModal()">Done</button>
    `);
  },

  // Correct the most recent extension of a condition — a mistyped new date, the
  // wrong reason. UPDATES that log row in place instead of stacking a second
  // amendment on top of it (mirrors editLastReschedule).
  async editLastConditionAmendment(dealId, key) {
    const meta = Pipeline.CONDITIONS[key];
    const rec  = Pipeline.all?.find(x => x.id === dealId);
    if (!meta || !rec) { App.toast('⚠️ Deal not found'); return; }
    const { data: latest, error } = await db.from('deal_condition_events')
      .select('id, date_from, date_to, reason, notes')
      .eq('pipeline_id', dealId).eq('condition', key).eq('action', 'extend')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error || !latest) { App.toast('⚠️ No extension on file to correct'); return; }

    const reasonOpts = Object.entries(meta.reasons)
      .map(([code, label]) => `<option value="${code}" ${latest.reason === code ? 'selected' : ''}>${label}</option>`).join('');

    App.openModal(`
      <h3 style="margin:0 0 6px;">✏️ Correct the ${meta.label.toLowerCase()} amendment</h3>
      <div class="text-muted" style="font-size:13px;margin-bottom:14px;">
        Originally ${latest.date_from ? App.fmtDate(latest.date_from) : '—'} → ${latest.date_to ? App.fmtDate(latest.date_to) : '—'}
      </div>

      <label class="form-label">Reason</label>
      <select id="cam-reason" class="form-input">${reasonOpts}</select>

      <label class="form-label" style="margin-top:12px;">Corrected deadline</label>
      <input id="cam-date" type="date" class="form-input" value="${latest.date_to || ''}">

      <label class="form-label" style="margin-top:12px;">Notes</label>
      <textarea id="cam-notes" class="form-input" rows="3">${App.esc(latest.notes || '')}</textarea>

      <div style="display:flex;gap:8px;margin-top:18px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="Pipeline._submitConditionAmendmentEdit('${dealId}','${key}','${latest.id}')">Save correction</button>
      </div>
    `);
  },

  async _submitConditionAmendmentEdit(dealId, key, eventId) {
    const meta = Pipeline.CONDITIONS[key];
    const rec  = Pipeline.all?.find(x => x.id === dealId);
    if (!meta || !rec) { App.toast('⚠️ Deal not found'); return; }
    const newDate = document.getElementById('cam-date')?.value || '';
    const reason  = document.getElementById('cam-reason')?.value || 'other';
    const notes   = (document.getElementById('cam-notes')?.value || '').trim();
    if (!newDate) { App.toast('⚠️ Pick a date'); return; }

    const { error: evErr } = await db.from('deal_condition_events')
      .update({ date_to: newDate, reason, notes: notes || null }).eq('id', eventId);
    if (evErr) { App.toast(`⚠️ ${evErr.message}`); return; }

    const now = new Date().toISOString();
    const updates = {
      [meta.dateCol]: newDate, [meta.deadlineCol]: newDate,   // migration 063: both pairs
      [key + '_status_reason']: reason,
      [key + '_status_note']: notes || null,
      updated_at: now
    };
    const { error: pErr } = await db.from('pipeline').update(updates).eq('id', dealId);
    if (pErr) { App.toast(`⚠️ ${pErr.message}`); return; }
    Object.assign(rec, updates);

    App.closeModal();
    App.toast(`✏️ ${meta.label} amendment corrected to ${App.fmtDate(newDate)}`);
    await Pipeline.load();
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  // Append-only audit row. Best-effort — the pipeline write above is the one
  // that matters, so a logging failure never blocks the answer.
  async _logConditionEvent(id, key, fields) {
    try {
      const user = await App.getAuthUser();
      const agentId = user?.id || currentAgent?.id;
      if (!agentId) return;
      await db.from('deal_condition_events').insert(Object.assign({
        pipeline_id: id, agent_id: agentId, condition: key
      }, fields));
    } catch (e) {
      console.warn('condition event log (non-fatal):', e);
    }
  },

  // Renders a segmented stage progress bar (additive — sits below the existing bar).
  // Each segment fills based on time elapsed within that stage.  Same logic as the
  // client portal so the agent and the buyer see identical visualizations.
  _segmentedBarHtml(d) {
    const today = new Date();
    const stages = [
      { label: 'Accepted',    date: d.acceptance_date,  skipped: false },
      { label: 'Financing',   date: d.financing_date,   skipped: false, confirm: 'financing' },
      { label: 'Inspection',  date: d.inspection_date,  skipped: !!d.inspection_skipped, confirm: 'inspection' },
      { label: 'Walkthrough', date: d.walkthrough_date, skipped: !!d.walkthrough_skipped },
      { label: 'Closing',     date: d.closing_date,     skipped: false }
    ];
    // Closed/Done deals → all stages at 100% green, regardless of which dates were
    // actually filled in (some old deals were closed before all dates were tracked).
    const isFullyClosed = d.stage === 'Closed' || d.stage === 'Done';
    let prevDate = null;
    let currentMarked = false;
    const segments = stages.map((s) => {
      if (isFullyClosed) return Object.assign({}, s, { fill: 100, status: 'done' });
      const sd = s.date ? new Date(s.date + 'T00:00:00') : null;
      if (s.skipped) return Object.assign({}, s, { fill: 100, status: 'skipped' });
      if (!sd)       return Object.assign({}, s, { fill: 0,   status: 'pending' });
      // Financing / Inspection are answer-driven, not date-driven: the segment
      // fills amber the day the deadline lands and only turns accent-✓ once
      // Maxwell confirms it cleared. See Pipeline.conditionState().
      if (s.confirm) {
        const cs = Pipeline.conditionState(d, s.confirm);
        if (cs === 'cleared') { prevDate = sd; return Object.assign({}, s, { fill: 100, status: 'done' }); }
        if (cs === 'asking' || cs === 'snoozed') { prevDate = sd; return Object.assign({}, s, { fill: 100, status: 'awaiting' }); }
        if (cs === 'blocked') { prevDate = sd; return Object.assign({}, s, { fill: 100, status: 'blocked' }); }
        // 'pending' / 'extended' fall through to the normal date logic below
      }
      if (sd <= today) { prevDate = sd; return Object.assign({}, s, { fill: 100, status: 'done' }); }
      if (!currentMarked) {
        currentMarked = true;
        const start = prevDate || sd;
        const totalMs = sd - start;
        const elapsedMs = today - start;
        const fill = totalMs > 0 ? Math.max(0, Math.min(100, Math.round((elapsedMs / totalMs) * 100))) : 0;
        return Object.assign({}, s, { fill, status: 'current' });
      }
      return Object.assign({}, s, { fill: 0, status: 'pending' });
    });
    // Headline % uses the canonical Pipeline.milestonesDone() so the detail card,
    // the Overview snapshot, and the Pipeline tab summary all agree. Per-segment
    // fills below still use the time-elapsed logic to drive the visual segments.
    const N = segments.length;
    const m = Pipeline.milestonesDone(d);
    // A closed deal reads 100%. milestonesDone() counts DATES that have passed,
    // and deals closed before all five dates were tracked only have one or two
    // filled in — which is why a finished deal could show "✅ Deal Complete",
    // a CLOSED badge and five ✓ stages next to something like 20%. The segments
    // above already ignore missing dates once isFullyClosed, so the headline
    // has to agree with them. Everywhere else (the card's own pct, the Overview
    // snapshot) already forces 100 for closed; this was the one that didn't.
    const overallFill = isFullyClosed ? 100 : Math.round((m.done / m.total) * 100);

    // A finished deal reads green end to end — bar, labels and headline — so a
    // closed card is recognisable as closed at a glance, not just by its badge.
    const doneColor  = isFullyClosed ? 'var(--success)' : 'var(--accent)';
    const doneLabel  = isFullyClosed ? 'var(--success)' : 'var(--text1)';
    const headColor  = isFullyClosed ? 'var(--success)' : 'var(--accent2)';

    let sections = '';
    let labels = '';
    segments.forEach((s, i) => {
      const segColor = s.status === 'skipped'  ? 'rgba(124,124,255,0.35)'
                     : s.status === 'done'     ? doneColor
                     : s.status === 'awaiting' ? Pipeline._ASK_COLOR
                     : s.status === 'blocked'  ? 'var(--red)'
                     : s.status === 'current'  ? 'var(--accent2)'
                     :                           'transparent';
      sections += `<div style="flex:1;height:100%;position:relative;${i < N-1 ? 'border-right:1px solid rgba(255,255,255,0.08);' : ''}">
                     <div style="width:${s.fill}%;height:100%;background:${segColor};transition:width 0.4s;"></div>
                   </div>`;
      const labelColor = s.status === 'done'     ? doneLabel
                       : s.status === 'awaiting' ? Pipeline._ASK_COLOR
                       : s.status === 'blocked'  ? 'var(--red)'
                       : s.status === 'current'  ? 'var(--accent2)'
                       : s.status === 'skipped'  ? 'var(--text3)'
                       :                           'var(--text3)';
      const fontWeight = (s.status === 'current' || s.status === 'awaiting' || s.status === 'blocked') ? '700' : '500';
      // For skipped stages, write out "No <stage>" instead of just a dash
      const skippedLabel = s.label === 'Inspection'  ? 'No inspection'
                         : s.label === 'Walkthrough' ? 'No walkthrough'
                         :                              s.label;
      const visibleLabel = s.status === 'skipped' ? skippedLabel : s.label;
      const indicator    = s.status === 'done'     ? ' ✓'
                         : s.status === 'awaiting' ? ' ?'
                         : s.status === 'blocked'  ? ' ✕'
                         : s.status === 'current'  ? ' ·' : '';
      labels += `<div style="flex:1;text-align:center;font-size:9.5px;color:${labelColor};font-weight:${fontWeight};line-height:1.3;">
                   ${visibleLabel}${indicator}
                 </div>`;
    });
    return `<div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:5px;">
                <div style="font-size:9.5px;color:var(--text3);text-transform:uppercase;letter-spacing:0.06em;font-weight:600;">Stage progress</div>
                <div style="font-size:10px;color:${headColor};font-weight:700;">${overallFill}%</div>
              </div>
              <div style="display:flex;height:10px;background:var(--border);border-radius:5px;overflow:hidden;">${sections}</div>
              <div style="display:flex;margin-top:4px;">${labels}</div>
            </div>`;
  },

  // Returns true if a date string is in the past (milestone completed)
  milestonesDone(d) {
    const today = new Date(); today.setHours(0,0,0,0);
    const isPast = (dateStr) => {
      if (!dateStr) return false;
      // Force local parsing — bare "YYYY-MM-DD" parses as UTC, which in NL (UTC-2:30)
      // rolls back to the previous local day and makes the closing milestone flip
      // to "done" a day early. Slice handles full timestamptz strings too.
      const datePart = String(dateStr).slice(0, 10);
      const dt = new Date(datePart + 'T00:00:00');
      return dt <= today;
    };
    // Skipped optional milestones (inspection_skipped / walkthrough_skipped)
    // count toward the DONE total — the agent has consciously decided not to
    // do them, so they shouldn't drag the progress bar down. Total always = 5.
    const milestones = [
      { date: d.acceptance_date,  skipped: false },
      { date: d.financing_date,   skipped: false, confirm: 'financing' },
      { date: d.inspection_date,  skipped: !!d.inspection_skipped, confirm: 'inspection' },
      { date: d.walkthrough_date, skipped: !!d.walkthrough_skipped },
      { date: d.closing_date,     skipped: false }
    ];
    // Financing and Inspection only count once the agent has confirmed they
    // actually cleared — a passed deadline is a question, not a milestone.
    const doneInt = milestones.filter(m => m.skipped ||
      (m.confirm ? Pipeline.conditionState(d, m.confirm) === 'cleared' : isPast(m.date))).length;
    let done = doneInt;
    // Continuous creep: between milestones, bar climbs gradually toward closing.
    if (d.closing_date && d.acceptance_date) {
      const start = new Date(d.acceptance_date+'T00:00:00').getTime();
      const end   = new Date(d.closing_date  +'T00:00:00').getTime();
      const now   = today.getTime();
      if (end > start && now > start && now < end) {
        const frac = (now - start) / (end - start);
        done = Math.max(done, frac * milestones.length);
      }
    }
    return { done, doneInt, total: milestones.length };
  },

  render(list) {
    const el = document.getElementById('pipeline-list');
    if (!list.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-icon">🚀</div><div class="empty-text">No active deals</div><div class="empty-sub">Accepted offers will appear here</div></div>`;
      return;
    }
    // Decide ONCE per render whether the status ticker should appear.
    // Stored on Pipeline._tickerActive and read by both card variants
    // (existing-home and new-build) — keeps the cooldown counter from
    // advancing once per card rendered.
    Pipeline._tickerActive = Pipeline.shouldShowTicker();

    // ── PR #28: three-axis filter — stage (primary), deal_type, deal_side ──
    const filter      = Pipeline.currentFilter      || 'all';
    const sideFilter  = Pipeline.currentSideFilter  || 'all';
    const stageFilter = Pipeline.currentStageFilter || 'all';

    // Year first: everything below, counts included, is the year picked
    const byYear = typeof DealYear !== 'undefined', yearRow = byYear ? DealYear.bar(list, d => DealYear.pipeline(d)) : '';
    if (byYear) list = DealYear.only(list, d => DealYear.pipeline(d));

    let filtered = list;
    if (filter !== 'all')      filtered = filtered.filter(d => (d.deal_type || 'existing_home') === filter);
    if (sideFilter !== 'all')  filtered = filtered.filter(d => (d.deal_side || 'buy') === sideFilter);
    if (stageFilter !== 'all') filtered = filtered.filter(d => (d.stage || 'Accepted') === stageFilter);

    // Counts for filter chip labels (based on the unfiltered universe so the
    // counts don't shrink-to-zero as the user narrows; this is the standard
    // "facet count" pattern and matches PR #26's clients-list chips).
    const counts = {
      all:           list.length,
      existing_home: list.filter(d => (d.deal_type || 'existing_home') === 'existing_home').length,
      new_build:     list.filter(d => d.deal_type === 'new_build').length
    };
    const sideCounts = {
      all:  list.length,
      buy:  list.filter(d => (d.deal_side || 'buy')  === 'buy').length,
      sell: list.filter(d => (d.deal_side || 'buy')  === 'sell').length
    };
    const stageCounts = {
      all:           list.length,
      Accepted:      list.filter(d => d.stage === 'Accepted').length,
      Conditions:    list.filter(d => d.stage === 'Conditions').length,
      Closing:       list.filter(d => d.stage === 'Closing').length,
      Closed:        list.filter(d => d.stage === 'Closed').length,
      'Fell Through':list.filter(d => d.stage === 'Fell Through').length,
    };

    // Shared chip helper — uses the .cl-chip class introduced in PR #26 for
    // visual consistency with the Clients list. aria-pressed reflects active.
    //
    // Chips with count 0 render as disabled (greyed out, no onclick) UNLESS
    // they're the 'all' chip OR the currently-active chip. The 'all' chip
    // is always clickable because it's the user's escape hatch; the active
    // chip stays clickable so the user can see what's selected and toggle
    // it off. This prevents the "I clicked Sellers and now see nothing"
    // confusion that prompted PR #57's empty-state fix.
    const chipBtn = (key, label, count, handler) => {
      const isActive = key === handler.current;
      const pressed = isActive ? 'true' : 'false';
      const isDisabled = count === 0 && key !== 'all' && !isActive;
      const handlerAttr = isDisabled
        ? ''
        : `onclick="Pipeline.${handler.fn}('${App.escAttr(key)}')"`;
      const disabledAttr = isDisabled ? 'aria-disabled="true" tabindex="-1"' : '';
      return `<button class="cl-chip" aria-pressed="${pressed}" ${disabledAttr} ${handlerAttr}>
        ${label}<span class="cl-chip-count">${count}</span>
      </button>`;
    };
    const stageH = { fn: 'setStageFilter', current: stageFilter };
    const typeH  = { fn: 'setFilter',      current: filter };
    const sideH  = { fn: 'setSideFilter',  current: sideFilter };

    // Show only stage chips that have at least one deal (plus "All" always).
    const stageChipRow = ['all','Accepted','Conditions','Closing','Closed','Fell Through']
      .filter(s => s === 'all' || stageCounts[s] > 0)
      .map(s => chipBtn(s, s === 'all' ? 'All' : s, stageCounts[s], stageH))
      .join('');

    const filterRow = `
      <div class="pl-filter-bar">
        ${yearRow}
        <div class="pl-filter-row" role="group" aria-label="Filter by stage">${stageChipRow}</div>
        <div class="pl-filter-row" role="group" aria-label="Filter by deal type">
          ${chipBtn('all',          'All',                 counts.all,           typeH)}
          ${chipBtn('existing_home','🏠 Existing Home',    counts.existing_home, typeH)}
          ${chipBtn('new_build',    '🏗️ New Build',        counts.new_build,     typeH)}
        </div>
        <div class="pl-filter-row" role="group" aria-label="Filter by side">
          ${chipBtn('all',  'Both Sides',  sideCounts.all,  sideH)}
          ${chipBtn('buy',  '🏠 Buyers',   sideCounts.buy,  sideH)}
          ${chipBtn('sell', '🏷 Sellers',  sideCounts.sell, sideH)}
        </div>
      </div>`;

    const active = filtered.filter(d => !['Closed','Fell Through'].includes(d.stage));
    const closed = filtered.filter(d => d.stage === 'Closed');
    const fell = filtered.filter(d => d.stage === 'Fell Through');

    const card = (d) => {
      // ── NEW BUILD CARDS — distinct rendering for deal_type='new_build' ──
      if (d.deal_type === 'new_build') {
        return Pipeline.newBuildCard(d);
      }

      const isClosed = d.stage === 'Closed';
      const isFell = d.stage === 'Fell Through';

      // Progress bar: % based on how many milestone dates have passed (with daily creep toward closing)
      const { done, doneInt, total } = Pipeline.milestonesDone(d);
      const pct = isClosed ? 100 : isFell ? 0 : Math.round((done / total) * 100);
      const barColor = Pipeline.barColor(pct, isClosed ? 'closed' : isFell ? 'fell' : 'active');

      const steps = ['Accepted','Conditions','Closing','Closed'];
      const si = steps.indexOf(d.stage);
      const badge = isClosed ? 'badge-accepted' : isFell ? 'badge-rejected' : si>=2?'badge-viewings':'badge-conditions';
      const statusLine = isClosed ? '<span style="color:var(--green);">✅ Deal Complete</span>' : isFell ? '<span style="color:var(--red);">❌ Deal Fell Through</span>' : `<span style="color:var(--text2);">📋 Stage: ${d.stage}</span>`;

      // Clean date field — live progress preview on change.
      // skipKey: when set ('inspection' or 'walkthrough'), renders a small
      // Do/Skip dropdown above the date input so optional milestones can be
      // waived without dragging the progress bar down.
      // Special case: skipKey === 'closing' forces the input to read-only on
      // active deals and surfaces a Reschedule button + rescheduled-from
      // history badge — silent overwrites are no longer allowed once a deal
      // is in pipeline (use Pipeline.rescheduleClosing instead).
      const dateField = (label, icon, inputId, dateVal, skipKey) => {
        const isClosingField = skipKey === 'closing';
        // Active closing field is read-only — must go through the modal.
        const readonly = isClosed || isFell || isClosingField;
        const onChange = readonly ? '' : `oninput="Pipeline.previewProgress('${d.id}')"`;
        const isSkipped = skipKey === 'inspection'  ? !!d.inspection_skipped
                        : skipKey === 'walkthrough' ? !!d.walkthrough_skipped
                        : false;
        const skipDD = (skipKey && skipKey !== 'closing') ? `
          <select class="form-input" id="${inputId}-skip" style="font-size:11px;padding:3px 6px;margin-bottom:4px;width:100%;" ${readonly?'disabled':''}
            onchange="Pipeline.toggleSkip('${d.id}','${skipKey}',this.value==='skip')">
            <option value="do"   ${isSkipped?'':'selected'}>Do ${label.toLowerCase()}</option>
            <option value="skip" ${isSkipped?'selected':''}>Skip ${label.toLowerCase()}</option>
          </select>` : '';
        const dateInputStyle = `font-size:12px;padding:5px 8px;${isSkipped?'opacity:.45;pointer-events:none;':''}${isClosingField && !isClosed && !isFell?'background:var(--bg);cursor:not-allowed;':''}`;
        // Rescheduled-from badge + Reschedule button — only on the closing field, active deals.
        // If a reschedule exists, badge gets a tiny ✏️ edit link so typos on the
        // new date can be corrected in place (rather than stacking another row).
        let closingExtras = '';
        if (isClosingField && !isClosed && !isFell) {
          const origDate = d.original_closing_date;
          const wasRescheduled = origDate && origDate !== dateVal;
          const badge = wasRescheduled
            ? `<div style="font-size:10px;color:var(--yellow);margin-top:3px;line-height:1.3;display:flex;justify-content:space-between;align-items:center;gap:6px;">
                 <span title="Original closing date was ${origDate}">↻ Rescheduled from ${App.fmtDate(origDate)}</span>
                 <a href="#" onclick="event.preventDefault();Pipeline.editLastReschedule('${d.id}')" style="color:var(--accent);text-decoration:underline;font-size:10px;">✏️ Edit</a>
               </div>`
            : '';
          closingExtras = `${badge}
            <button class="btn btn-outline btn-sm" style="font-size:10px;padding:3px 6px;margin-top:4px;width:100%;border-color:var(--yellow);color:var(--yellow);"
              onclick="Pipeline.rescheduleClosing('${d.id}')">↻ Reschedule</button>`;
        }
        return `<div>
          <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:3px;">${icon} ${label}${isSkipped?' <span style="color:var(--text3);font-weight:500;">(skipped)</span>':''}</div>
          ${skipDD}
          <input class="form-input" type="date" id="${inputId}" value="${dateVal||''}" style="${dateInputStyle}" ${onChange} ${readonly||isSkipped?'readonly':''}>
          ${closingExtras}
        </div>`;
      };

      const updatedAt = d.updated_at ? new Date(d.updated_at) : null;
      const updatedStr = updatedAt ? updatedAt.toLocaleString() : '—';

      // ── Deposit 48-hour deadline tracker ──────────────────────────────────────
      const depositBlock = (() => {
        const markBtn = `<button class="btn btn-sm" style="background:var(--green);color:#fff;font-size:11px;padding:3px 8px;white-space:nowrap;" onclick="Pipeline.markDepositPaid('${d.id}')">✅ Mark Paid</button>`;
        if (d.deposit_paid) {
          return `<div style="padding:4px 10px;background:rgba(34,197,94,0.1);border:1px solid var(--green);border-radius:6px;font-size:12px;color:var(--green);font-weight:600;margin-bottom:10px;">📥 Deposit: ✅ Paid</div>`;
        }
        if (!d.acceptance_date || isClosed || isFell) {
          return `<div style="padding:4px 10px;background:var(--bg);border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--text2);display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;"><span>📥 Deposit not yet paid</span>${!isClosed&&!isFell?markBtn:''}</div>`;
        }
        const deadline = new Date(d.acceptance_date + 'T00:00:00');
        deadline.setHours(deadline.getHours() + 48);
        const diffMs = deadline - Date.now();
        const diffH  = Math.floor(Math.abs(diffMs) / 3600000);
        const diffM  = Math.floor((Math.abs(diffMs) % 3600000) / 60000);
        if (diffMs <= 0) {
          return `<div style="padding:6px 10px;background:rgba(220,38,38,0.12);border:1px solid var(--red);border-radius:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;"><span style="color:var(--red);font-weight:700;font-size:12px;">🔴 Deposit OVERDUE — ${diffH}h past due</span>${markBtn}</div>`;
        }
        const color = diffH < 6 ? 'var(--red)' : diffH < 24 ? 'var(--yellow)' : 'var(--accent2)';
        const bg    = diffH < 6 ? 'rgba(220,38,38,0.08)' : diffH < 24 ? 'rgba(234,179,8,0.08)' : 'var(--bg)';
        const left  = diffH > 0 ? `${diffH}h ${diffM}m` : `${diffM}m`;
        return `<div style="padding:6px 10px;background:${bg};border:1px solid var(--border);border-radius:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;"><span style="color:${color};font-weight:600;font-size:12px;">⏰ Deposit due in ${left}</span>${markBtn}</div>`;
      })();

      // Stage-aware status ticker (existing-home variant) — silent if closed/fell-through
      // or if the daily cooldown has us in a quiet window.
      const dealTickerMsg = (isClosed || isFell || !Pipeline._tickerActive) ? '' : Pipeline.dealStatusMessage(d);
      const dealTickerHtml = dealTickerMsg ? `<div class="deal-ticker-pl"><span>${dealTickerMsg}</span></div>` : '';

      const isOpen = Pipeline._openDeals.has(d.id);
      return `<div class="card" style="margin-bottom:12px;">
        <div class="pl-card-head" onclick="Pipeline.toggleDeal('${d.id}')">
          <span class="pl-chev ${isOpen?'open':''}" id="pl-chev-${d.id}" aria-hidden="true">▸</span>
          <div style="flex:1;min-width:0;"><div class="fw-800" style="font-size:15px;">${d.client_name||'—'}</div><div class="text-muted" style="font-size:12px;margin-top:2px;">📍 ${d.property_address||'—'}</div></div>
          <span class="stage-badge ${Pipeline.mlsStatus(d).cls}">${Pipeline.mlsStatus(d).label}</span>
        </div>
        <!-- Hidden legacy single-bar (kept for compatibility with code that updates pl-bar-* / pl-pct-lbl-* / pl-milestone-lbl-*) -->
        <span id="pl-bar-${d.id}" data-pct="${pct}" style="display:none;"></span>
        <span id="pl-milestone-lbl-${d.id}" style="display:none;">${doneInt} of ${total}</span>
        <span id="pl-pct-lbl-${d.id}" style="display:none;">${pct}%</span>
        ${Pipeline._segmentedBarHtml ? Pipeline._segmentedBarHtml(d) : ''}
        <div class="pl-sum" id="pl-sum-${d.id}" style="display:${isOpen?'none':'flex'};">
          <span>💰 ${App.fmtMoney(d.offer_amount)}</span>
          ${d.closing_date ? `<span>📅 Closing ${App.fmtDate(d.closing_date)}</span>` : ''}
          <span>📋 ${d.stage}</span>
        </div>
        <div class="pl-body" id="pl-body-${d.id}" style="display:${isOpen?'block':'none'};">
        ${dealTickerHtml}
        <div style="font-size:12px;margin-bottom:8px;">${statusLine}</div>
        <div style="font-size:13px;margin-bottom:6px;">💰 Offer: <strong id="pl-price-${d.id}">${App.fmtMoney(d.offer_amount)}</strong> <button class="btn btn-outline btn-sm" style="padding:2px 8px;font-size:11px;margin-left:4px;" onclick="Pipeline.editPrice('${d.id}', ${Number(d.offer_amount)||0})">✏️ Edit</button></div>
        ${depositBlock}
        ${Pipeline.conditionStripHtml(d)}
        ${!isClosed && !isFell && (d.deal_side || 'buy') !== 'sell' ? Pipeline._mortgageBlock(d) : ''}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
          ${dateField('Acceptance','✅',`pl-acc-${d.id}`,d.acceptance_date)}
          ${dateField('Financing','🏦',`pl-fin-${d.id}`,d.financing_date)}
          ${dateField('Inspection','🔍',`pl-ins-${d.id}`,d.inspection_date,'inspection')}
          ${dateField('Walkthrough','🚶',`pl-walk-${d.id}`,d.walkthrough_date,'walkthrough')}
          ${dateField('Closing','📅',`pl-close-${d.id}`,d.closing_date,'closing')}
          ${(d.deal_side || 'buy') !== 'sell' ? dateField('Sale of their home','🏡',`pl-sale-${d.id}`,d.sale_condition_date) : ''}
        </div>
        ${!isClosed && !isFell ? `<button class="btn btn-primary btn-block" style="margin-bottom:8px;" onclick="Pipeline.saveDates('${d.id}')">Save Dates</button>` : ''}
        ${typeof DealFile !== 'undefined' ? DealFile.lineHTML(d) : ''}${typeof Share !== 'undefined' ? Share.lineHTML(d) : ''}
        <!-- Only the decisions that move the deal stay on the card; everything
             else sits behind "More" so a card is scannable instead of a wall of
             thirteen buttons. -->
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${isClosed && d.deal_side !== 'sell' ? `<button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="WelcomeHome.open('${d.id}')">🏡 Welcome Home</button>` : ''}
          ${isClosed ? `<button class="btn btn-outline btn-sm" onclick="Reviews.request('${d.id}')">📝 Request Review</button>
          <button class="btn btn-outline btn-sm" onclick="Pipeline.revertClose('${d.id}')">🔄 Revert Close</button>` : ''}
          ${isFell ? `<button class="btn btn-outline btn-sm" onclick="Pipeline.reactivate('${d.id}')">🔄 Reactivate</button>
          <button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="Pipeline.sendCollapseNotice('${d.id}')">📨 Notify Parties</button>` : ''}
          ${!isClosed && !isFell ? `
            <button class="btn btn-green btn-sm" onclick="Pipeline.closeDeal('${d.id}')">🏁 Mark Closed</button>
            <button class="btn btn-red btn-sm" onclick="Pipeline.markFellThrough('${d.id}')">❌ Fell Through</button>
            <button class="btn btn-outline btn-sm" onclick="Pipeline.openStageModal('${d.id}')">📋 Stage</button>` : ''}
          <button class="btn btn-outline btn-sm" id="pl-more-btn-${d.id}" onclick="Pipeline.toggleMore('${d.id}')">⋯ More</button>
        </div>
        <div id="pl-more-${d.id}" style="display:none;gap:8px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);">
          ${!isClosed && !isFell ? `<button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="Reviews.requestPreClose('${d.id}')">📨 Pre-closing Check-in</button>` : ''}
          ${!isClosed && !isFell && d.deal_side !== 'sell' ? `<button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="WelcomeHome.open('${d.id}')">🏡 Welcome Home</button>` : ''}
          <button class="btn btn-outline btn-sm" onclick="Pipeline.openChecklist('${d.id}')">☑️ Checklist</button>
          <button class="btn btn-outline btn-sm" onclick="Share.open('${d.id}')">📣 Make a post</button>
          <button class="btn btn-outline btn-sm" onclick="Pipeline.sharePortal('${d.id}')">🔗 Portal</button>
          <button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="Pipeline.inviteStakeholder('${d.id}')">👥 Add Stakeholder</button>
          <button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="Pipeline.openDocs('${d.id}')">📄 Docs</button>
          <button class="btn btn-outline btn-sm" onclick="Pipeline.openAmendments('${d.id}')">📜 Amendments${Pipeline.amendmentsFor(d.id).length ? ` (${Pipeline.amendmentsFor(d.id).length})` : ''}</button>
          <button class="btn btn-outline btn-sm" onclick="Pipeline.resendPortal('${d.id}')">📨 Resend</button>
          <button class="btn btn-outline btn-sm" onclick="Pipeline.exportPdf('${d.id}')">📄 PDF</button>
          <button class="btn btn-outline btn-sm" style="border-color:var(--yellow);color:var(--yellow);" onclick="Pipeline.archive('${d.id}')">📦 Archive</button>
          ${!d.transaction_id ? `<button class="btn btn-outline btn-sm" style="border-color:var(--purple);color:var(--purple);" onclick="Pipeline.linkDual('${d.id}')">🤝 Dual</button>` : ''}
          <button class="btn btn-outline btn-sm" style="border-color:var(--red);color:var(--red);" onclick="Pipeline.confirmDeleteForever('${d.id}')">🗑️ Delete</button>
        </div>
        ${Pipeline.renderDealStakeholders(d.id)}
        <div style="font-size:11px;color:var(--text3);margin-top:8px;" id="pl-updated-${d.id}">🕐 Updated: ${updatedStr}</div>
        </div>
      </div>`;
    };

    // PR #28: helper for the collapsible section headers — used for all three
    // groupings so they look identical (was inline-styled differently for each).
    const sectionHeader = (icon, label, count) => `
      <div class="pl-section-header" onclick="Pipeline.toggleSection(this)">
        <span class="pl-section-icon">${icon}</span>
        <span class="pl-section-label">${App.esc(label)} (${count})</span>
        <span class="pl-section-chevron">▲</span>
      </div>`;

    let html = filterRow;
    if (!filtered.length) {
      // Identify which active filter has zero matches — that's the blocker.
      // We check in order: stage → side → type (matches the visual top-down
      // chip row order so the messaging matches what the user is looking at).
      const sideLabel = { buy: '🏠 Buyers', sell: '🏷 Sellers' };
      const typeLabel = { existing_home: '🏠 Existing Home', new_build: '🏗️ New Build' };
      let blocker = null;
      if (stageFilter !== 'all' && stageCounts[stageFilter] === 0) {
        blocker = stageFilter;                    // e.g. "Conditions"
      } else if (sideFilter !== 'all' && sideCounts[sideFilter] === 0) {
        blocker = sideLabel[sideFilter];          // e.g. "🏷 Sellers"
      } else if (filter !== 'all' && counts[filter] === 0) {
        blocker = typeLabel[filter];              // e.g. "🏗️ New Build"
      }
      const msg = blocker
        ? `You have no <strong>${blocker}</strong> deals in the pipeline right now.`
        : byYear && !list.length ? `No deals in ${DealYear.year()} yet.` : `No deals match the current filter combination.`;
      html += `
        <div class="pl-empty">
          <div class="pl-empty-icon" aria-hidden="true">📭</div>
          <div class="pl-empty-msg">${msg}</div>
          <button class="pl-empty-clear" onclick="Pipeline.clearFilters()">Clear all filters</button>
        </div>`;
    } else {
      // PR #28: Active Deals now gets a header matching the Closed / Fell Through ones.
      if (active.length) {
        html += sectionHeader('🔵', 'Active Deals', active.length);
        html += `<div>${Pipeline._renderGroup(active, card)}</div>`;
      }
    }

    if (closed.length) {
      html += sectionHeader('🟢', 'Closed Deals', closed.length);
      html += `<div>${Pipeline._renderGroup(closed, card)}</div>`;
    }
    if (fell.length) {
      html += sectionHeader('🔴', 'Fell Through', fell.length);
      html += `<div>${Pipeline._renderGroup(fell, card)}</div>`;
    }

    el.innerHTML = html || `<div class="empty-state"><div class="empty-icon">🚀</div><div class="empty-text">No active deals</div></div>`;
  },

  toggleSection(hdr) {
    const section = hdr.nextElementSibling;
    if (!section) return;
    const willHide = section.style.display !== 'none';
    section.style.display = willHide ? 'none' : 'block';
    // PR #28: flip chevron via class (CSS handles the rotate)
    hdr.classList.toggle('pl-collapsed', willHide);
  },

  // ── DUAL AGENCY (Phase 5) ──────────────────────────────────────────────────
  // Deals sharing a transaction_id are one dual-agency transaction: rendered as
  // a single purple-bordered group — buyer side on top (indigo ribbon), seller
  // side below (coral ribbon). Deals without a partner render exactly as before.
  _renderGroup(list, card) {
    const byTxn = {};
    list.forEach(d => { if (d.transaction_id) (byTxn[d.transaction_id] = byTxn[d.transaction_id] || []).push(d); });
    const ribbon = (d, inner) => {
      const buy = (d.deal_side || 'buy') !== 'sell';
      const color = buy ? 'var(--accent2)' : 'var(--coral)';
      const label = buy ? '🟦 BUY SIDE — representing the buyer' : '🟧 SELL SIDE — representing the seller';
      return `<div style="border-left:4px solid ${color};border-radius:4px 12px 12px 4px;padding-left:8px;">
        <div style="font-size:10px;font-weight:800;letter-spacing:0.05em;color:${color};margin:0 0 4px;">${label}</div>${inner}</div>`;
    };
    const rendered = new Set();
    let out = '';
    list.forEach(d => {
      if (rendered.has(d.id)) return;
      const grp = d.transaction_id ? (byTxn[d.transaction_id] || []) : [];
      if (grp.length >= 2) {
        const pair = grp.slice().sort((a, b) => (((a.deal_side || 'buy') === 'sell') ? 1 : 0) - (((b.deal_side || 'buy') === 'sell') ? 1 : 0));
        pair.forEach(x => rendered.add(x.id));
        out += `
          <div style="border:2px solid var(--purple);border-radius:16px;padding:10px;margin-bottom:14px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <div style="font-size:12px;font-weight:800;color:var(--purple);">🤝 DUAL AGENCY — ${pair[0].property_address || ''}</div>
              <button class="btn btn-outline btn-sm" style="padding:2px 8px;font-size:11px;" onclick="Pipeline.unlinkDual('${d.transaction_id}')">Unlink</button>
            </div>
            ${pair.map(x => ribbon(x, card(x))).join('')}
          </div>`;
      } else {
        rendered.add(d.id);
        out += card(d);
      }
    });
    return out;
  },

  linkDual(id) {
    const d = Pipeline.all.find(x => x.id === id);
    if (!d) return;
    const mySide = (d.deal_side || 'buy') === 'sell' ? 'sell' : 'buy';
    const otherSide = mySide === 'buy' ? 'sell' : 'buy';
    const cands = Pipeline.all.filter(x => x.id !== id && ((x.deal_side || 'buy') === otherSide) && !x.transaction_id);
    if (!cands.length) {
      App.toast(`No unlinked ${otherSide}-side deals to pair with${otherSide === 'sell' ? ' — sell-side deals are created from Listings → Pick Winner' : ''}`, 'var(--yellow)');
      return;
    }
    const norm = s => (s || '').trim().toLowerCase();
    cands.sort((a, b) => (norm(b.property_address) === norm(d.property_address) ? 1 : 0) - (norm(a.property_address) === norm(d.property_address) ? 1 : 0));
    App.openModal(`
      <div class="modal-title">🤝 Link Dual Agency</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">Linking the <strong>${mySide.toUpperCase()} side</strong> (${d.client_name} · ${d.property_address}) with its matching ${otherSide}-side deal. Both will show together in the Pipeline as one colour-coded transaction.</div>
      <div class="form-group"><label class="form-label">${otherSide === 'sell' ? 'Seller' : 'Buyer'}-side deal</label>
        <select class="form-input form-select" id="dual-other">
          ${cands.map(x => `<option value="${x.id}">${x.client_name} — ${x.property_address}${norm(x.property_address) === norm(d.property_address) ? ' ✓ same property' : ''}</option>`).join('')}
        </select></div>
      <button class="btn btn-primary btn-block" onclick="Pipeline.confirmLinkDual('${id}')">🤝 Link as Dual Agency</button>
    `);
  },

  async confirmLinkDual(idA) {
    const idB = document.getElementById('dual-other')?.value;
    if (!idB) return;
    const txn = crypto.randomUUID ? crypto.randomUUID() : 'txn-' + Date.now();
    const { error: eA } = await db.from('pipeline').update({ transaction_id: txn, updated_at: new Date().toISOString() }).eq('id', idA);
    const { error: eB } = await db.from('pipeline').update({ transaction_id: txn, updated_at: new Date().toISOString() }).eq('id', idB);
    if (eA || eB) { App.toast('⚠️ ' + (eA || eB).message, 'var(--red)'); return; }
    App.closeModal();
    App.toast('🤝 Dual agency linked — both sides now show as one transaction', 'var(--green)');
    Pipeline.load();
  },

  async unlinkDual(txnId) {
    if (!confirm('Unlink this dual-agency transaction?\n\nBoth deals stay — they just show separately again.')) return;
    const { error } = await db.from('pipeline').update({ transaction_id: null, updated_at: new Date().toISOString() }).eq('transaction_id', txnId);
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    App.toast('Unlinked', 'var(--text2)');
    Pipeline.load();
  },

  // ── NEW BUILD CARD — distinct rendering for deal_type='new_build' deals ──
  // Shows builder context + a button to jump into the New Builds tab
  // for milestone management. Pipeline row stays in sync via syncPipeline().
  newBuildCard(d) {
    const isClosed = d.stage === 'Closed';
    const isFell   = d.stage === 'Fell Through';
    const statusLabel = isClosed ? 'SOLD'
                      : isFell   ? 'FELL THROUGH'
                      : '🏗️ NEW BUILD';
    const badgeColor = isClosed ? 'var(--green)'
                     : isFell   ? 'var(--red)'
                     : 'var(--accent)';
    const badgeBg = isClosed ? 'rgba(34,197,94,.12)'
                  : isFell   ? 'rgba(220,38,38,.12)'
                  : 'rgba(15,23,42,.12)';
    const updatedAt = d.updated_at ? new Date(d.updated_at) : null;
    const updatedStr = updatedAt ? updatedAt.toLocaleString() : '—';

    // Pull linked new_builds row (loaded in Pipeline.load) so the ticker
    // and progress bar can read pipeline_milestones for live stage data.
    const linkedBuild = (Pipeline._buildsByName || {})[d.client_name];
    const tickerMsg   = Pipeline.buildStatusMessage(d, linkedBuild);
    const tickerHtml  = (isClosed || isFell || !Pipeline._tickerActive)
      ? ''
      : `<div class="build-ticker"><span>${tickerMsg}</span></div>`;

    // Build-progress bar — segmented across the 5 high-level new-build stages.
    // Each stage fills based on % of that stage's steps completed.
    const progressHtml = linkedBuild ? Pipeline._segmentedBuildBarHtml(d, linkedBuild) : '';

    const isOpen = Pipeline._openDeals.has(d.id);
    return `<div class="card" style="margin-bottom:12px;border-left:3px solid var(--accent);">
      <div class="pl-card-head" onclick="Pipeline.toggleDeal('${d.id}')">
        <span class="pl-chev ${isOpen?'open':''}" id="pl-chev-${d.id}" aria-hidden="true">▸</span>
        <div style="flex:1;min-width:0;">
          <div class="fw-800" style="font-size:15px;">${d.client_name||'—'}</div>
          <div class="text-muted" style="font-size:12px;margin-top:2px;">📍 ${d.property_address||'—'}</div>
        </div>
        <span style="font-size:10px;color:${badgeColor};background:${badgeBg};padding:3px 10px;border-radius:8px;font-weight:700;letter-spacing:1px;white-space:nowrap;">${statusLabel}</span>
      </div>
      ${progressHtml}
      <div class="pl-sum" id="pl-sum-${d.id}" style="display:${isOpen?'none':'flex'};">
        <span>💰 ${App.fmtMoney(d.offer_amount)}</span>
        ${d.closing_date ? `<span>📅 Possession ${App.fmtDate(d.closing_date)}</span>` : ''}
        <span>📋 ${d.stage}</span>
      </div>
      <div class="pl-body" id="pl-body-${d.id}" style="display:${isOpen?'block':'none'};">
      ${tickerHtml}
      <div style="font-size:12px;color:var(--text2);margin-bottom:6px;">📋 Stage: ${d.stage}</div>
      <div style="font-size:13px;margin-bottom:4px;">💰 Build value: <strong>${App.fmtMoney(d.offer_amount)}</strong></div>
      ${d.closing_date ? `<div style="font-size:13px;margin-bottom:10px;">📅 Est. possession: <strong>${App.fmtDate(d.closing_date)}</strong></div>` : '<div style="margin-bottom:10px;"></div>'}
      ${isClosed || isFell ? '' : Pipeline._newBuildFinancingBlock(d)}
      ${typeof DealFile !== 'undefined' ? DealFile.lineHTML(d) : ''}${typeof Share !== 'undefined' ? Share.lineHTML(d) : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:8px;">
        ${isClosed || isFell ? '' : `
        <button class="btn btn-sm" style="background:var(--accent);color:#fff;" onclick="Pipeline.openBuildDetail('${d.id}')">🏗️ Manage Build</button>
        <button class="btn btn-green btn-sm" onclick="Pipeline.closeDeal('${d.id}')">✅ Mark Closed</button>
        <button class="btn btn-red btn-sm" onclick="Pipeline.markFellThrough('${d.id}')">❌ Fell Through</button>`}
        ${isClosed ? `<button class="btn btn-outline btn-sm" onclick="Reviews.request('${d.id}')">📝 Request Review</button>` : ''}
        <button class="btn btn-outline btn-sm" id="pl-more-btn-${d.id}" onclick="Pipeline.toggleMore('${d.id}')">⋯ More</button>
      </div>
      <div id="pl-more-${d.id}" style="display:none;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);">
        <button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="WelcomeHome.open('${d.id}')">🏡 Welcome Home</button>
        <button class="btn btn-outline btn-sm" onclick="Share.open('${d.id}')">📣 Make a post</button>
        <button class="btn btn-outline btn-sm" onclick="Pipeline.sharePortal('${d.id}')">🔗 Portal</button>
        <button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="Pipeline.inviteStakeholder('${d.id}')">👥 Add Stakeholder</button>
        <button class="btn btn-outline btn-sm" style="border-color:var(--accent);color:var(--accent);" onclick="Pipeline.openDocs('${d.id}')">📄 Docs</button>
        <button class="btn btn-outline btn-sm" style="border-color:var(--yellow);color:var(--yellow);" onclick="Pipeline.archive('${d.id}')">📦 Archive</button>
        ${!d.transaction_id ? `<button class="btn btn-outline btn-sm" style="border-color:var(--purple);color:var(--purple);" onclick="Pipeline.linkDual('${d.id}')">🤝 Dual</button>` : ''}
        <button class="btn btn-outline btn-sm" style="border-color:var(--red);color:var(--red);" onclick="Pipeline.confirmDeleteForever('${d.id}')">🗑️ Delete</button>
      </div>
      ${Pipeline.renderDealStakeholders(d.id)}
      <div style="font-size:11px;color:var(--text3);margin-top:8px;">🕐 Updated: ${updatedStr}</div>
      </div>
    </div>`;
  },

  // Compact financing tracker for new-build cards. Construction progress lives
  // in the build tracker (Manage Build), but the buyer still needs a mortgage —
  // this lets the agent record/update the financing date and attach the
  // commitment right on the card, which new-build cards previously lacked.
  _newBuildFinancingBlock(d) {
    const docs = (Pipeline._docsByDeal || {})[d.id] || [];
    const n = docs.length;
    const docBtn = n
      ? `<button class="btn btn-outline btn-sm" style="font-size:11px;padding:4px 9px;border-color:var(--green);color:var(--green);" onclick="Pipeline.openDocs('${d.id}')">📎 ${n} doc${n>1?'s':''} on file</button>`
      : `<button class="btn btn-outline btn-sm" style="font-size:11px;padding:4px 9px;" onclick="Pipeline.openDocs('${d.id}')">＋ Attach financing doc</button>`;
    return `<div style="border:1px solid var(--border);border-radius:8px;padding:9px 11px;margin-bottom:10px;background:var(--bg);">
      <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:6px;">🏦 Financing</div>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
        <input class="form-input" type="date" id="nb-fin-${d.id}" value="${d.financing_date||''}" style="font-size:12px;padding:5px 8px;flex:1;min-width:130px;">
        <button class="btn btn-primary btn-sm" style="font-size:11px;padding:5px 12px;" onclick="Pipeline.saveNewBuildFinancing('${d.id}')">Save</button>
      </div>
      <div style="margin-top:7px;">${docBtn}</div>
      ${(() => { const s = Pipeline.conditionStripHtml(d, ['financing']); return s ? `<div style="margin-top:8px;">${s}</div>` : ''; })()}
      <div style="margin-top:8px;">${Pipeline._mortgageBlock(d)}</div>
    </div>`;
  },

  // ── The mortgage on a buyer deal (migration 122) ──────────────────────────
  // Who the lender and broker are, and where the commitment signing stands:
  // booked in person, sent for e-signing, or signed. If the first lender cannot
  // do it, "Change lender" keeps the earlier one in mortgage_lender_history.
  _mortgageBlock(d) {
    const esc = App.esc;
    const sm = 'class="btn btn-outline btn-sm" style="font-size:11px;padding:4px 9px;"';
    const who = [
      d.mortgage_lender ? `Lender: <strong style="color:var(--text1);">${esc(d.mortgage_lender)}</strong>` : '',
      d.mortgage_broker_name ? `Broker: <strong style="color:var(--text1);">${esc(d.mortgage_broker_name)}</strong>${d.mortgage_broker_company ? ` (${esc(d.mortgage_broker_company)})` : ''}` : ''
    ].filter(Boolean).join(' · ');
    const past = Array.isArray(d.mortgage_lender_history) ? d.mortgage_lender_history.length : 0;
    const lenderLine = `<div style="font-size:11.5px;color:var(--text2);margin-bottom:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
        <span>🏦 ${who || 'No lender recorded yet'}${past ? ` · <span title="Earlier lenders are kept in Change lender">${past} earlier lender${past > 1 ? 's' : ''}</span>` : ''}</span>
        <button ${sm} onclick="Pipeline.editLender('${d.id}')">${who ? '🔁 Change lender' : '＋ Add lender'}</button>
      </div>`;
    const how = d.mortgage_sign_method === 'electronic' ? 'electronically' : 'in person';
    let sign;
    if (d.mortgage_sign_status === 'signed') {
      sign = `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:var(--green);font-weight:600;">✍️ Commitment signed ${how}${d.mortgage_sign_date ? ' ' + App.fmtDate(d.mortgage_sign_date) : ''}</span>
          <button ${sm} onclick="Pipeline.undoSigning('${d.id}')">Undo</button></div>`;
    } else if (d.mortgage_sign_status === 'sent_esign') {
      sign = `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:var(--yellow);">📧 Sent for e-signing${d.mortgage_sent_date ? ' ' + App.fmtDate(d.mortgage_sent_date) : ''}. Waiting for signature.</span>
          <button class="btn btn-green btn-sm" style="font-size:11px;padding:4px 9px;" onclick="Pipeline.markSigned('${d.id}','electronic')">✍️ Mark signed</button>
          <button ${sm} onclick="Pipeline.undoSigning('${d.id}')">Undo</button></div>`;
    } else {
      sign = `<div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button ${sm} onclick="Pipeline.bookSigning('${d.id}')">📅 Book signing</button>
          <button ${sm} onclick="Pipeline.markSentEsign('${d.id}')">📧 Sent for e-signing</button>
          <button ${sm} onclick="Pipeline.markSigned('${d.id}')">✍️ Mark signed</button></div>`;
    }
    return `<div style="margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;">
      <div style="font-size:10px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:6px;">Mortgage commitment</div>
      ${lenderLine}${sign}</div>`;
  },

  // Save mortgage fields on the deal; the card re-renders from the local copy.
  async _saveMortgage(id, patch, logType, logText) {
    const rec = (Pipeline.all || []).find(x => x.id === id);
    if (!rec) { App.toast('⚠️ Deal not found'); return false; }
    const { error } = await db.from('pipeline').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) {
      App.toast(/mortgage_|column/i.test(error.message || '') ? '⚠️ Run migration 122 in the Supabase SQL Editor first' : '⚠️ ' + error.message, 'var(--red)');
      return false;
    }
    Object.assign(rec, patch);
    if (logType) await App.logActivity(logType, rec.client_name, null, `${logText} (${rec.property_address || 'deal'})`, rec.client_id || null);
    Pipeline.render(Pipeline.all);
    return true;
  },

  _today() { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; },

  markSentEsign(id) {
    App.openModal(`
      <div class="modal-title">📧 Sent for e-signing</div>
      <div style="font-size:12.5px;color:var(--text2);margin-bottom:12px;">The commitment went to the client to sign electronically. This records it on the deal; no email is sent.</div>
      <div class="form-group"><label class="form-label">Date sent</label>
        <input class="form-input" type="date" id="mg-sent" value="${Pipeline._today()}"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Pipeline._saveSentEsign('${id}')">Save</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>`);
  },

  async _saveSentEsign(id) {
    const day = document.getElementById('mg-sent')?.value || Pipeline._today();
    const ok = await Pipeline._saveMortgage(id,
      { mortgage_sign_status: 'sent_esign', mortgage_sign_method: 'electronic', mortgage_sent_date: day, mortgage_sign_date: null },
      'MORTGAGE_ESIGN_SENT', `Mortgage commitment sent for e-signing on ${day}`);
    if (ok) { App.closeModal(); App.toast('📧 Recorded: sent for e-signing', 'var(--green)'); }
  },

  markSigned(id, method = null) {
    const rec = (Pipeline.all || []).find(x => x.id === id) || {};
    const m = method || rec.mortgage_sign_method || 'in_person';
    App.openModal(`
      <div class="modal-title">✍️ Commitment signed</div>
      <div class="form-group"><label class="form-label">How was it signed?</label>
        <select class="form-input form-select" id="mg-method">
          <option value="in_person" ${m === 'in_person' ? 'selected' : ''}>In person</option>
          <option value="electronic" ${m === 'electronic' ? 'selected' : ''}>Electronically</option>
        </select></div>
      <div class="form-group"><label class="form-label">Date signed</label>
        <input class="form-input" type="date" id="mg-signed" value="${Pipeline._today()}"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Pipeline._saveSigned('${id}')">Save</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>`);
  },

  async _saveSigned(id) {
    const method = document.getElementById('mg-method')?.value === 'electronic' ? 'electronic' : 'in_person';
    const day = document.getElementById('mg-signed')?.value || Pipeline._today();
    const ok = await Pipeline._saveMortgage(id,
      { mortgage_sign_status: 'signed', mortgage_sign_method: method, mortgage_sign_date: day },
      'MORTGAGE_SIGNED', `Mortgage commitment signed ${method === 'electronic' ? 'electronically' : 'in person'} on ${day}`);
    if (ok) { App.closeModal(); App.toast('✍️ Recorded: commitment signed', 'var(--green)'); }
  },

  async undoSigning(id) {
    if (!confirm('Clear the signing record on this deal?')) return;
    const ok = await Pipeline._saveMortgage(id,
      { mortgage_sign_status: null, mortgage_sign_method: null, mortgage_sign_date: null, mortgage_sent_date: null },
      'MORTGAGE_SIGNING_CLEARED', 'Mortgage signing record cleared');
    if (ok) App.toast('Signing record cleared');
  },

  // Add or change the lender and broker. A change keeps the earlier one in the
  // history (with whether it got as far as signing), resets the signing for the
  // new lender, updates the client's saved broker contact, and can close the
  // previous broker's access to the deal (their Financing Lane link).
  editLender(id) {
    const rec = (Pipeline.all || []).find(x => x.id === id);
    if (!rec) { App.toast('⚠️ Deal not found'); return; }
    const esc = App.escAttr;
    const hasOld = !!(rec.mortgage_lender || rec.mortgage_broker_name || rec.mortgage_broker_email);
    const hist = Array.isArray(rec.mortgage_lender_history) ? rec.mortgage_lender_history : [];
    const histHtml = hist.length ? `<div style="font-size:11.5px;color:var(--text2);margin-bottom:12px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;">
        <div style="font-weight:700;margin-bottom:4px;">Earlier lenders</div>
        ${hist.map(h => `<div>${App.esc(h.lender || 'Lender not named')}${h.broker ? ', ' + App.esc(h.broker) : ''}${h.company ? ' (' + App.esc(h.company) + ')' : ''}${h.until ? ', until ' + App.fmtDate(h.until) : ''}${h.reason ? ': ' + App.esc(h.reason) : ''}</div>`).join('')}
      </div>` : '';
    const f = (label, idA, val, ph, type = 'text') => `<div class="form-group"><label class="form-label">${label}</label>
      <input class="form-input" id="${idA}" type="${type}" value="${hasOld ? '' : esc(val || '')}" placeholder="${esc(ph)}"></div>`;
    App.openModal(`
      <div class="modal-title">${hasOld ? '🔁 Change lender' : '🏦 Lender and broker'}</div>
      ${hasOld ? `<div style="font-size:12.5px;color:var(--text2);margin-bottom:10px;">Currently: <strong>${App.esc(rec.mortgage_lender || 'lender not named')}</strong>${rec.mortgage_broker_name ? ', ' + App.esc(rec.mortgage_broker_name) : ''}${rec.mortgage_broker_company ? ' (' + App.esc(rec.mortgage_broker_company) + ')' : ''}. Enter the new lender below; the current one is kept in the history.</div>` : ''}
      ${histHtml}
      ${f('Lender', 'mg-lender', rec.mortgage_lender, 'e.g. RBC, Scotiabank, MCAP')}
      ${f('Mortgage brokerage / company', 'mg-company', rec.mortgage_broker_company, 'e.g. Pathway Mortgages (leave blank if a bank specialist)')}
      ${f('Broker or specialist name', 'mg-broker', rec.mortgage_broker_name, 'e.g. Pat Sample')}
      ${f('Broker email', 'mg-email', rec.mortgage_broker_email, 'broker@example.com', 'email')}
      ${f('Broker phone', 'mg-phone', rec.mortgage_broker_phone, '709-555-0100', 'tel')}
      ${hasOld ? `<div class="form-group"><label class="form-label">Why the change? (optional)</label>
        <input class="form-input" id="mg-reason" placeholder="e.g. First lender declined, better rate elsewhere"></div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:12px;cursor:pointer;">
        <input type="checkbox" id="mg-revoke" checked> Close the previous broker's access to this deal
      </label>` : ''}
      <div id="mg-msg" style="font-size:13px;margin-bottom:8px;"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Pipeline._saveLender('${id}')">Save</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>`);
  },

  async _saveLender(id) {
    const rec = (Pipeline.all || []).find(x => x.id === id);
    if (!rec) return;
    const v = k => document.getElementById(k)?.value.trim() || null;
    const next = { mortgage_lender: v('mg-lender'), mortgage_broker_company: v('mg-company'),
      mortgage_broker_name: v('mg-broker'), mortgage_broker_email: v('mg-email'), mortgage_broker_phone: v('mg-phone') };
    if (!next.mortgage_lender && !next.mortgage_broker_name) {
      const m = document.getElementById('mg-msg'); if (m) { m.style.color = 'var(--red)'; m.textContent = '⚠️ Enter the lender or the broker name'; }
      return;
    }
    const hasOld = !!(rec.mortgage_lender || rec.mortgage_broker_name || rec.mortgage_broker_email);
    const patch = { ...next };
    if (hasOld) {
      const hist = Array.isArray(rec.mortgage_lender_history) ? rec.mortgage_lender_history.slice() : [];
      hist.push({ lender: rec.mortgage_lender || null, company: rec.mortgage_broker_company || null,
        broker: rec.mortgage_broker_name || null, email: rec.mortgage_broker_email || null, phone: rec.mortgage_broker_phone || null,
        sign_status: rec.mortgage_sign_status || null, until: Pipeline._today(), reason: v('mg-reason') });
      Object.assign(patch, { mortgage_lender_history: hist,
        mortgage_sign_status: null, mortgage_sign_method: null, mortgage_sign_date: null, mortgage_sent_date: null });
    }
    const label = [next.mortgage_lender, next.mortgage_broker_name].filter(Boolean).join(', ');
    const ok = await Pipeline._saveMortgage(id, patch,
      hasOld ? 'LENDER_CHANGED' : 'LENDER_RECORDED',
      hasOld ? `Lender changed from ${[rec.mortgage_lender, rec.mortgage_broker_name].filter(Boolean).join(', ') || 'unnamed'} to ${label}${v('mg-reason') ? '. Reason: ' + v('mg-reason') : ''}` : `Lender recorded: ${label}`);
    if (!ok) return;

    // The client's saved broker contact follows, so later emails and invites use the new one
    if (rec.client_id && (next.mortgage_broker_name || next.mortgage_broker_email)) {
      const { error } = await db.from('client_contacts').upsert({
        client_id: rec.client_id, agent_id: currentAgent.id, role: 'mortgage_broker',
        name: next.mortgage_broker_name, email: next.mortgage_broker_email, phone: next.mortgage_broker_phone,
        updated_at: new Date().toISOString()
      }, { onConflict: 'client_id,role' });
      if (error) console.warn('[saveLender] contact not updated:', error.message);
    }
    // The previous broker stops seeing the deal
    let closed = 0;
    if (hasOld && document.getElementById('mg-revoke')?.checked) {
      const keep = (next.mortgage_broker_email || '').toLowerCase();
      const old = ((Pipeline._stakeholdersByPipelineId || {})[id] || [])
        .filter(s => s.role === 'mortgage_broker' && (!keep || (s.email || '').toLowerCase() !== keep));
      if (old.length) {
        const { error } = await db.from('deal_stakeholders').update({ revoked_at: new Date().toISOString() }).in('id', old.map(s => s.id));
        if (!error) {
          closed = old.length;
          Pipeline._stakeholdersByPipelineId[id] = (Pipeline._stakeholdersByPipelineId[id] || []).filter(s => !old.includes(s));
          Pipeline.render(Pipeline.all);
        }
      }
    }
    App.closeModal();
    App.toast(hasOld
      ? `🔁 Lender changed${closed ? '. The previous broker no longer has access; invite the new one from More, Add Stakeholder' : ''}`
      : '🏦 Lender saved', 'var(--green)');
  },

  // Signing the mortgage commitment at the broker's office, booked from the deal
  // in one tap: the same Appointment invite as a viewing (Add to Calendar, map),
  // with the client chosen, the broker and partner copied and the broker named
  // in the notes. Maxwell types only the office address and the time. The broker
  // comes from the deal's stakeholders, else the client's saved contacts.
  async bookSigning(id, kind = 'mortgage') {
    const d = (Pipeline.all || []).find(x => x.id === id);
    if (!d) { App.toast('⚠️ Deal not found'); return; }
    const role = kind === 'lawyer' ? 'lawyer' : 'mortgage_broker';
    let pro = (kind !== 'lawyer' && (d.mortgage_broker_email || d.mortgage_broker_name))
      ? { name: d.mortgage_broker_name, email: d.mortgage_broker_email, company: d.mortgage_broker_company }
      : ((Pipeline._stakeholdersByPipelineId || {})[id] || []).find(s => s.role === role && (s.email || s.name));
    if (!pro && d.client_id) {
      const { data } = await db.from('client_contacts').select('name, email')
        .eq('client_id', d.client_id).eq('role', role).maybeSingle();
      if (data && (data.email || data.name)) pro = data;
    }
    const partner = (d.client_id && typeof CoBuyer !== 'undefined') ? await CoBuyer.get(d.client_id) : null;
    const cc = [pro?.email, partner?.email].filter(Boolean).join(', ');
    const label = kind === 'lawyer' ? 'Lawyer signing' : 'Mortgage signing';
    Appointments.openForm(d.client_id || '', {
      type: label,
      cc,
      pro: { kind, dealId: id, name: pro?.name || '', email: pro?.email || '',
             company: pro?.company || (kind !== 'lawyer' ? d.mortgage_lender || '' : '') },
      intro: kind === 'lawyer'
        ? `Book the signing at the lawyer's office for ${d.client_name || 'your client'}. Add the office address and time; they get an Add-to-Calendar invite with a map, just like a viewing.`
        : `Book the mortgage commitment signing for ${d.client_name || 'your client'}. Add the broker's office address and time; they get an Add-to-Calendar invite with a map, just like a viewing.${pro?.email ? ' The broker is copied.' : ' No broker email is on file for this deal, so add it under CC.'}`
    });
  },

  // Save the financing date on a new-build deal. Writes BOTH financing_date and
  // financing_deadline (migration 063 rule). Does NOT touch stage — new-build
  // progress is construction-driven via the build tracker, not this date.
  async saveNewBuildFinancing(id) {
    const input = document.getElementById(`nb-fin-${id}`);
    if (!input) return;
    const val = input.value || null;
    const { error } = await db.from('pipeline')
      .update({ financing_date: val, financing_deadline: val, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    const d = (Pipeline.all || []).find(x => x.id === id);
    if (d) { d.financing_date = val; d.financing_deadline = val; }
    App.toast(val ? '🏦 Financing date saved' : '🏦 Financing date cleared', 'var(--green)');
  },

  // Tap "Manage Build" on a new-build pipeline card → switch to New Builds tab
  // and try to scroll to the matching build. Match by client_name (the same key
  // syncPipeline used to link them).
  openBuildDetail(pipelineId) {
    const d = Pipeline.all.find(x => x.id === pipelineId);
    if (!d) return;
    if (typeof App !== 'undefined' && App.switchTab) {
      App.switchTab('newbuilds');
    }
    // After tab switches, open THIS deal's build tracker. Match case/space-
    // insensitively (exact === missed builds whose name differed by a space or
    // capitalization). If no tracker exists yet — e.g. the deal was flagged
    // New Build after acceptance — create one on the fly so we never silently
    // leave whatever build happened to be open last on screen.
    setTimeout(async () => {
      if (typeof NewBuilds === 'undefined') return;
      const norm = s => (s || '').trim().toLowerCase();
      // Make sure the tracker list is loaded (the tab-switch load may still be in flight).
      if (typeof NewBuilds.load === 'function' && !(NewBuilds.all || []).length) {
        await NewBuilds.load();
      }
      let build = (NewBuilds.all || []).find(b => norm(b.client_name) === norm(d.client_name));
      // No tracker yet (deal flagged New Build after acceptance) — create one, then reload.
      if (!build && typeof NewBuilds.ensureFromDeal === 'function') {
        const newId = await NewBuilds.ensureFromDeal({
          client_id: d.client_id, client_name: d.client_name,
          client_email: d.client_email, lot_address: d.property_address,
          offer_amount: d.offer_amount, closing_date: d.closing_date,
        });
        if (newId && typeof NewBuilds.load === 'function') {
          await NewBuilds.load();
          build = (NewBuilds.all || []).find(b => b.id === newId);
        }
      }
      if (!build) {
        App.toast('⚠️ Could not open the build tracker for this deal', 'var(--yellow)');
        return;
      }
      // The live tracker renders every build as an inline card (there is no modal /
      // openDetail method). Scroll to THIS deal's card and flash a highlight so it's
      // obvious which one, instead of leaving whatever was on screen.
      setTimeout(() => {
        const el = document.getElementById('nb-card-' + build.id);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.style.transition = 'box-shadow .3s';
        el.style.boxShadow = '0 0 0 2px var(--accent)';
        setTimeout(() => { el.style.boxShadow = ''; }, 1800);
      }, 80);
    }, 250);
  },

  // Live-update progress bar as dates are typed — no DB write
  previewProgress(id) {
    const acc  = document.getElementById(`pl-acc-${id}`)?.value  || null;
    const fin  = document.getElementById(`pl-fin-${id}`)?.value  || null;
    const ins  = document.getElementById(`pl-ins-${id}`)?.value  || null;
    const walk = document.getElementById(`pl-walk-${id}`)?.value || null;
    const close= document.getElementById(`pl-close-${id}`)?.value|| null;
    const insSkip  = document.getElementById(`pl-ins-${id}-skip`)?.value  === 'skip';
    const walkSkip = document.getElementById(`pl-walk-${id}-skip`)?.value === 'skip';
    const preview = {
      acceptance_date: acc, financing_date: fin,
      inspection_date: ins, walkthrough_date: walk, closing_date: close,
      inspection_skipped: insSkip, walkthrough_skipped: walkSkip
    };
    const { done, doneInt, total } = Pipeline.milestonesDone(preview);
    const pct = Math.round((done / total) * 100);
    const bar = document.getElementById(`pl-bar-${id}`);
    if (bar) { bar.style.width = `${pct}%`; bar.style.background = Pipeline.barColor(pct, 'active'); }
    const lbl = document.getElementById(`pl-milestone-lbl-${id}`);
    if (lbl) lbl.textContent = `${doneInt} of ${total} milestones passed ⓘ`;
    const pctLbl = document.getElementById(`pl-pct-lbl-${id}`);
    if (pctLbl) pctLbl.textContent = `${pct}%`;
  },

  // Live-toggle a skip dropdown — re-renders previewProgress + clears the
  // date input visual state without touching the DB. Persisted on Save Dates.
  toggleSkip(id, key, skipped) {
    const dateInput = document.getElementById(key === 'inspection' ? `pl-ins-${id}` : `pl-walk-${id}`);
    if (dateInput) {
      dateInput.style.opacity = skipped ? '.45' : '';
      dateInput.style.pointerEvents = skipped ? 'none' : '';
      if (skipped) dateInput.removeAttribute('readonly'); else dateInput.removeAttribute('readonly');
    }
    Pipeline.previewProgress(id);
  },

  async saveDates(id) {
    const acc  = document.getElementById(`pl-acc-${id}`)?.value  || null;
    const fin  = document.getElementById(`pl-fin-${id}`)?.value  || null;
    const ins  = document.getElementById(`pl-ins-${id}`)?.value  || null;
    const walk = document.getElementById(`pl-walk-${id}`)?.value || null;
    const close= document.getElementById(`pl-close-${id}`)?.value|| null;
    const insSkip  = document.getElementById(`pl-ins-${id}-skip`)?.value  === 'skip';
    const walkSkip = document.getElementById(`pl-walk-${id}-skip`)?.value === 'skip';
    const now  = new Date().toISOString();
    // Sale of their own home (migration 113). Only written when it has or had a
    // value, so deals without one still save before that migration is run.
    const sale = document.getElementById(`pl-sale-${id}`)?.value || null;
    const hadSale = !!Pipeline.all?.find(x => x.id === id)?.sale_condition_date;
    const saleCol = (sale || hadSale) ? { sale_condition_date: sale } : {};

    // Try saving all 5 milestone dates + skip flags
    let { error } = await db.from('pipeline').update({
      ...saleCol,
      updated_at:           now,
      acceptance_date:      acc,
      financing_date:       fin,
      inspection_date:      ins,
      // Mirror into *_deadline so daily-automation reminders + stakeholder portals see them
      financing_deadline:   fin,
      inspection_deadline:  ins,
      walkthrough_date:     walk,
      closing_date:         close,
      inspection_skipped:   insSkip,
      walkthrough_skipped:  walkSkip,
    }).eq('id', id);

    // If financing/inspection columns don't exist yet, fall back to the 3 known columns
    if (error) {
      const fallback = await db.from('pipeline').update({
        updated_at:      now,
        acceptance_date: acc,
        walkthrough_date:walk,
        closing_date:    close,
      }).eq('id', id);
      if (fallback.error) {
        App.toast('⚠️ Save failed — please try again');
        return;
      }
    }

    // Client notice for whichever of these dates actually moved — read against
    // Pipeline.all BEFORE the local record is merged below.
    await Pipeline.notifyDealUpdate(id, {
      acceptance_date:  acc,
      financing_date:   fin,
      inspection_date:  ins,
      walkthrough_date: walk,
      closing_date:     close,
      ...(error ? {} : saleCol)
    });
    if (typeof Notify !== 'undefined' && Notify.reconcileDealReminders) Notify.reconcileDealReminders([id]);   // old-date reminders withdrawn

    // Build the locally-updated record for the progress calculation
    const rec = Pipeline.all?.find(x => x.id === id);
    // Emails still waiting about this deal get the new dates written in
    if (rec && typeof Notify !== 'undefined' && Notify.syncDealDates) {
      const pick = o => ({ acceptance_date: o.acceptance_date, financing_date: o.financing_date, inspection_date: o.inspection_date,
                           walkthrough_date: o.walkthrough_date, closing_date: o.closing_date });
      await Notify.syncDealDates(id, pick(rec), pick({ acceptance_date: acc, financing_date: fin, inspection_date: ins, walkthrough_date: walk, closing_date: close }));
    }
    const merged = Object.assign({}, rec, error ? {} : saleCol, {
      acceptance_date:      acc,
      financing_date:       fin,
      inspection_date:      ins,
      walkthrough_date:     walk,
      closing_date:         close,
      inspection_skipped:   insSkip,
      walkthrough_skipped:  walkSkip,
    });
    if (rec) Object.assign(rec, merged);

    // Auto-advance stage to "Under Contract" once financing date has passed
    // (financing approved → deal is officially under contract until closing).
    if (fin && rec) {
      const finPast = new Date(fin + 'T00:00:00') <= new Date(new Date().toDateString());
      const isLockedStage = ['Closed','Fell Through','Under Contract','Closing'].includes(rec.stage);
      if (finPast && !isLockedStage) {
        await db.from('pipeline').update({ stage: 'Under Contract', updated_at: now }).eq('id', id);
        await Pipeline.notifyDealUpdate(id, { stage: 'Under Contract' });
        rec.stage = 'Under Contract';
        if (rec.client_id) {
          await db.from('clients').update({ stage: 'Under Contract', updated_at: now }).eq('id', rec.client_id);
        }
      }
    }

    // Update progress bar % in-place — no full reload needed
    const { done, doneInt, total } = Pipeline.milestonesDone(merged);
    const pct = Math.round((done / total) * 100);
    const bar = document.getElementById(`pl-bar-${id}`);
    const status = rec?.stage === 'Closed' ? 'closed' : rec?.stage === 'Fell Through' ? 'fell' : 'active';
    if (bar) { bar.style.width = `${pct}%`; bar.style.background = Pipeline.barColor(pct, status); }
    const lbl = document.getElementById(`pl-milestone-lbl-${id}`);
    if (lbl) lbl.textContent = `${doneInt} of ${total} milestones passed ⓘ`;
    const pctLbl = document.getElementById(`pl-pct-lbl-${id}`);
    if (pctLbl) pctLbl.textContent = `${pct}%`;
    const updEl = document.getElementById(`pl-updated-${id}`);
    if (updEl) updEl.textContent = `🕐 Updated: ${new Date(now).toLocaleString()}`;

    App.toast('💾 Dates saved!');
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  // ── CLOSING RESCHEDULE ────────────────────────────────────────────────────
  // Opens a modal to record a reason + new closing date + optional notes when
  // the lawyer / lender / other party says the deal can't close as scheduled.
  // Writes an append-only row to pipeline_reschedules, freezes the original
  // closing date on pipeline.original_closing_date (first reschedule only),
  // updates pipeline.closing_date to the new value, shifts the 3 closing-
  // relative checklist task due dates by the same delta, and optionally
  // queues a buyer-facing email through the approval queue.
  // The walkthrough is tied to the closing (usually the day or two before).
  // When the closing moves, the walkthrough moves by the same number of days,
  // otherwise it stays on the old date and the client is told "your walkthrough
  // is TOMORROW" for a day that no longer exists. Returns the new date, or
  // null when there is nothing to move (no walkthrough, skipped, no change).
  shiftedWalkthrough(rec, newClose) {
    if (!rec?.walkthrough_date || rec.walkthrough_skipped || !rec.closing_date || !newClose) return null;
    const day = v => new Date(String(v).slice(0, 10) + 'T00:00:00');
    const delta = Math.round((day(newClose) - day(rec.closing_date)) / 86400000);
    if (!delta) return null;
    const w = day(rec.walkthrough_date);
    w.setDate(w.getDate() + delta);
    return `${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, '0')}-${String(w.getDate()).padStart(2, '0')}`;
  },

  rescheduleClosing(id) {
    const rec = Pipeline.all?.find(x => x.id === id);
    if (!rec) { App.toast('⚠️ Deal not found'); return; }
    const currentClose = rec.closing_date ? String(rec.closing_date).slice(0,10) : '';
    if (!currentClose) {
      App.toast('⚠️ Set an initial closing date first');
      return;
    }
    // Default the new date 7 days out as a starting suggestion
    const suggestion = (() => {
      const d = new Date(currentClose + 'T00:00:00');
      d.setDate(d.getDate() + 7);
      return d.toISOString().slice(0,10);
    })();

    App.openModal(`
      <h3 style="margin:0 0 6px;">↻ Reschedule Closing</h3>
      <div class="text-muted" style="font-size:13px;margin-bottom:14px;">${rec.client_name || ''} — ${rec.property_address || ''}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px;">
        Current closing date: <strong style="color:var(--text1);">${App.fmtDate(currentClose)}</strong>
      </div>

      <label class="form-label">Reason</label>
      <select id="rs-reason" class="form-input">
        <option value="lender_delay">Lender / financing delay</option>
        <option value="lawyer_title">Lawyer / title issue</option>
        <option value="buyer_docs">Buyer documentation outstanding</option>
        <option value="seller_delay">Seller-side delay</option>
        <option value="property_condition">Property condition / inspection issue</option>
        <option value="insurance">Insurance not finalized</option>
        <option value="other">Other (specify below)</option>
      </select>

      <label class="form-label" style="margin-top:12px;">New expected closing date</label>
      <input id="rs-new-date" type="date" class="form-input" value="${suggestion}" min="${currentClose}">

      <label class="form-label" style="margin-top:12px;">Notes (optional — e.g. lawyer's email excerpt)</label>
      <textarea id="rs-notes" class="form-input" rows="3" placeholder="e.g. 'Lender needs additional 5 business days to clear underwriting conditions...'"></textarea>

      <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:13px;color:var(--text2);cursor:pointer;">
        <input type="checkbox" id="rs-notify" checked>
        <span>Email the buyer about this change (queued for your approval)</span>
      </label>
      <div style="font-size:11px;color:var(--text3);margin-top:6px;margin-left:24px;line-height:1.4;">
        If "Other" is selected, you'll be able to review the message in the Approvals tab before it sends.
      </div>

      <div style="display:flex;gap:8px;margin-top:18px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="Pipeline._submitReschedule('${id}','${currentClose}')">↻ Reschedule Closing</button>
      </div>
    `);
  },

  // Internal — invoked from the reschedule modal's submit button.
  async _submitReschedule(id, oldClose) {
    const reasonCode = document.getElementById('rs-reason')?.value || 'other';
    const newClose   = document.getElementById('rs-new-date')?.value || '';
    const notes      = (document.getElementById('rs-notes')?.value || '').trim();
    const notifyBuyer= !!document.getElementById('rs-notify')?.checked;

    if (!newClose) { App.toast('⚠️ Pick a new closing date'); return; }
    if (newClose === oldClose) { App.toast('⚠️ New date is the same as current'); return; }

    const REASON_LABEL = {
      lender_delay:        'Lender / financing delay',
      lawyer_title:        'Lawyer / title issue',
      buyer_docs:          'Buyer documentation outstanding',
      seller_delay:        'Seller-side delay',
      property_condition:  'Property condition / inspection issue',
      insurance:           'Insurance not finalized',
      other:               'Other'
    };

    const rec = Pipeline.all?.find(x => x.id === id);
    if (!rec) { App.toast('⚠️ Deal not found'); return; }

    const now = new Date().toISOString();
    const user = await App.getAuthUser();
    const agentId = user?.id || currentAgent?.id;
    if (!agentId) { App.toast('⚠️ Auth required'); return; }

    // 1) Append the reschedule log row
    const { error: logErr } = await db.from('pipeline_reschedules').insert({
      pipeline_id: id,
      agent_id:    agentId,
      date_from:   oldClose,
      date_to:     newClose,
      reason:      reasonCode,
      notes:       notes || null,
      notify_sent: notifyBuyer
    });
    if (logErr) {
      console.error('reschedule log insert:', logErr);
      App.toast(`⚠️ Could not save reschedule: ${logErr.message}`);
      return;
    }

    // 2) Update pipeline — freeze original_closing_date the FIRST time only.
    const updates = { closing_date: newClose, updated_at: now };
    if (!rec.original_closing_date) updates.original_closing_date = oldClose;
    const newWalk = Pipeline.shiftedWalkthrough(rec, newClose);   // walkthrough moves with the closing
    if (newWalk) updates.walkthrough_date = newWalk;
    const { error: pipeErr } = await db.from('pipeline').update(updates).eq('id', id);
    if (pipeErr) {
      console.error('pipeline update on reschedule:', pipeErr);
      App.toast(`⚠️ ${pipeErr.message}`);
      return;
    }
    const beforeDates = { closing_date: rec.closing_date, walkthrough_date: rec.walkthrough_date };
    Object.assign(rec, updates);
    if (typeof Notify !== 'undefined' && Notify.reconcileDealReminders) Notify.reconcileDealReminders([id]);   // old-date reminders withdrawn
    if (typeof Notify !== 'undefined' && Notify.syncDealDates)   // waiting emails get the new date
      await Notify.syncDealDates(id, beforeDates, { closing_date: rec.closing_date, walkthrough_date: rec.walkthrough_date });

    // 3) Shift the 3 closing-relative checklist task due dates by the delta.
    // Matches the auto-generated 22-task closing checklist (see this file,
    // around line 1261–1263). Best-effort — if the table doesn't have rows
    // or the column isn't there yet, we silently move on.
    try {
      const deltaDays = Math.round(
        (new Date(newClose + 'T00:00:00') - new Date(oldClose + 'T00:00:00')) / 86400000
      );
      if (deltaDays !== 0) {
        const { data: tasks } = await db.from('deal_checklist')
          .select('id, title, due_date')
          .eq('pipeline_id', id);
        if (Array.isArray(tasks)) {
          const closingTaskTitles = [
            'Confirm closing costs with lawyer (client must prepare bank draft)',
            'Coordinate key handover with listing agent',
            'Post-closing: send congratulations and request Google review',
          ];
          const shifts = tasks.filter(t => closingTaskTitles.includes(t.title) && t.due_date);
          for (const t of shifts) {
            const newDue = new Date(t.due_date + 'T00:00:00');
            newDue.setDate(newDue.getDate() + deltaDays);
            await db.from('deal_checklist')
              .update({ due_date: newDue.toISOString().slice(0,10) })
              .eq('id', t.id);
          }
        }
      }
    } catch (e) {
      console.warn('Checklist shift on reschedule (non-fatal):', e);
    }

    // 4) Optional: queue a buyer-facing email through the approval queue.
    if (notifyBuyer && typeof Notify !== 'undefined' && Notify.templates?.closing_rescheduled) {
      try {
        let client = null;
        if (rec.client_id) {
          const { data } = await db.from('clients')
            .select('id, full_name, email').eq('id', rec.client_id).maybeSingle();
          client = data;
        }
        if (!client) {
          client = { id: null, full_name: rec.client_name, email: rec.client_email };
        }
        if (client.email) {
          const agent = currentAgent;
          const dealForTmpl = Object.assign({}, rec, {
            closing_date: newClose,
            original_closing_date: rec.original_closing_date || oldClose,
          });
          const tmpl = Notify.templates.closing_rescheduled(
            client, dealForTmpl, REASON_LABEL[reasonCode] || 'Other', notes, agent
          );
          await Notify.queue(
            'Closing Rescheduled',
            client.id, client.full_name, client.email,
            tmpl.subject, tmpl.body, id
          );
        }
      } catch (e) {
        console.warn('Reschedule email queue (non-fatal):', e);
      }
    }

    // 5) Push notification — best-effort, never blocks.
    try { App.pushNotify?.(`Closing rescheduled to ${App.fmtDate(newClose)} (${REASON_LABEL[reasonCode]})`); } catch (e) {}

    App.closeModal();
    App.toast(`↻ Closing rescheduled to ${App.fmtDate(newClose)}`);

    // 6) Re-render the pipeline so the new date + badge show immediately.
    if (typeof Pipeline.render === 'function') Pipeline.render(Pipeline.all);
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  // ── EDIT LAST RESCHEDULE ──────────────────────────────────────────────────
  // For correcting a typo on the most recent reschedule (e.g. picked May 19
  // instead of May 15). UPDATES the existing pipeline_reschedules row rather
  // than inserting a new one, so the audit log stays clean. Re-shifts the
  // checklist tasks by the delta between the old corrected date and the new.
  async editLastReschedule(id) {
    const { data: latest, error } = await db.from('pipeline_reschedules')
      .select('id, date_from, date_to, reason, notes')
      .eq('pipeline_id', id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !latest) {
      App.toast('⚠️ No reschedule to edit');
      return;
    }
    const rec = Pipeline.all?.find(x => x.id === id);
    const REASON_OPTS = [
      ['lender_delay',       'Lender / financing delay'],
      ['lawyer_title',       'Lawyer / title issue'],
      ['buyer_docs',         'Buyer documentation outstanding'],
      ['seller_delay',       'Seller-side delay'],
      ['property_condition', 'Property condition / inspection issue'],
      ['insurance',          'Insurance not finalized'],
      ['other',              'Other'],
    ];
    const reasonOptsHtml = REASON_OPTS.map(([v,l]) =>
      `<option value="${v}" ${v===latest.reason?'selected':''}>${l}</option>`
    ).join('');

    App.openModal(`
      <h3 style="margin:0 0 6px;">✏️ Edit Last Reschedule</h3>
      <div class="text-muted" style="font-size:13px;margin-bottom:14px;">${rec?.client_name || ''} — ${rec?.property_address || ''}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px;">
        Original closing was <strong style="color:var(--text1);">${App.fmtDate(latest.date_from)}</strong>.
        Current rescheduled date: <strong style="color:var(--yellow);">${App.fmtDate(latest.date_to)}</strong>.
      </div>

      <label class="form-label">Reason</label>
      <select id="rs-edit-reason" class="form-input">${reasonOptsHtml}</select>

      <label class="form-label" style="margin-top:12px;">New expected closing date</label>
      <input id="rs-edit-date" type="date" class="form-input" value="${latest.date_to}" min="${latest.date_from}">

      <label class="form-label" style="margin-top:12px;">Notes</label>
      <textarea id="rs-edit-notes" class="form-input" rows="3">${(latest.notes || '').replace(/</g,'&lt;')}</textarea>

      <div style="font-size:11px;color:var(--text3);margin-top:10px;line-height:1.4;">
        This updates the existing reschedule entry in place — no new audit row is created. The buyer portal banner will reflect the corrected values.
      </div>

      <div style="display:flex;gap:8px;margin-top:18px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="Pipeline._submitEditReschedule('${id}','${latest.id}','${latest.date_to}')">💾 Save Correction</button>
      </div>
    `);
  },

  async _submitEditReschedule(pipelineId, reschId, prevDateTo) {
    const reasonCode = document.getElementById('rs-edit-reason')?.value || 'other';
    const newDate    = document.getElementById('rs-edit-date')?.value || '';
    const notes      = (document.getElementById('rs-edit-notes')?.value || '').trim();

    if (!newDate) { App.toast('⚠️ Pick a closing date'); return; }

    const rec = Pipeline.all?.find(x => x.id === pipelineId);
    if (!rec) { App.toast('⚠️ Deal not found'); return; }

    const now = new Date().toISOString();

    // 1) Update the pipeline_reschedules row in place
    const { error: rErr } = await db.from('pipeline_reschedules').update({
      date_to: newDate,
      reason:  reasonCode,
      notes:   notes || null,
    }).eq('id', reschId);
    if (rErr) {
      console.error('edit reschedule update:', rErr);
      App.toast(`⚠️ ${rErr.message}`);
      return;
    }

    // 2) Update the pipeline closing_date (do NOT touch original_closing_date)
    const { error: pErr } = await db.from('pipeline')
      .update({ closing_date: newDate, updated_at: now }).eq('id', pipelineId);
    if (pErr) {
      console.error('pipeline closing_date update on edit:', pErr);
      App.toast(`⚠️ ${pErr.message}`);
      return;
    }
    const prevClose = rec.closing_date || prevDateTo;
    rec.closing_date = newDate;
    if (typeof Notify !== 'undefined' && Notify.reconcileDealReminders) Notify.reconcileDealReminders([pipelineId]);   // old-date reminders withdrawn
    if (typeof Notify !== 'undefined' && Notify.syncDealDates)   // waiting emails get the corrected date
      await Notify.syncDealDates(pipelineId, { closing_date: prevClose, walkthrough_date: rec.walkthrough_date },
                                             { closing_date: newDate,   walkthrough_date: rec.walkthrough_date });

    // 3) Shift checklist tasks by (newDate - prevDateTo) so they line up with
    //    the corrected closing rather than the typo'd one.
    try {
      const deltaDays = Math.round(
        (new Date(newDate + 'T00:00:00') - new Date(prevDateTo + 'T00:00:00')) / 86400000
      );
      if (deltaDays !== 0) {
        const { data: tasks } = await db.from('deal_checklist')
          .select('id, title, due_date')
          .eq('pipeline_id', pipelineId);
        if (Array.isArray(tasks)) {
          const closingTaskTitles = [
            'Confirm closing costs with lawyer (client must prepare bank draft)',
            'Coordinate key handover with listing agent',
            'Post-closing: send congratulations and request Google review',
          ];
          const shifts = tasks.filter(t => closingTaskTitles.includes(t.title) && t.due_date);
          for (const t of shifts) {
            const newDue = new Date(t.due_date + 'T00:00:00');
            newDue.setDate(newDue.getDate() + deltaDays);
            await db.from('deal_checklist')
              .update({ due_date: newDue.toISOString().slice(0,10) })
              .eq('id', t.id);
          }
        }
      }
    } catch (e) {
      console.warn('Checklist re-shift on edit (non-fatal):', e);
    }

    App.closeModal();
    App.toast(`💾 Reschedule updated — closing now ${App.fmtDate(newDate)}`);
    if (typeof Pipeline.render === 'function') Pipeline.render(Pipeline.all);
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  async editPrice(id, currentAmount) {
    const input = prompt('New purchase price (numbers only, no $ or commas):', currentAmount);
    if (input === null) return;
    const newAmt = parseFloat(String(input).replace(/[^\d.]/g, ''));
    if (!newAmt || newAmt <= 0) { App.toast('⚠️ Invalid amount'); return; }

    const rec = Pipeline.all?.find(x => x.id === id);
    if (!rec) return;
    const oldAmt = Number(rec.offer_amount) || 0;
    if (newAmt === oldAmt) return;

    const now = new Date().toISOString();

    const { error: pErr } = await db.from('pipeline')
      .update({ offer_amount: newAmt, updated_at: now }).eq('id', id);
    if (pErr) { App.toast('⚠️ Pipeline update failed'); return; }
    await Pipeline.notifyDealUpdate(id, { offer_amount: newAmt });

    const { data: comm } = await db.from('commissions')
      .select('id, commission_rate, brokerage_fee_rate, sale_price, gross_commission')
      .eq('agent_id', currentAgent.id)
      .eq('property_address', rec.property_address)
      // Same address, other side, on a dual agency: re-price only this side's.
      .eq('deal_side', rec.deal_side === 'sell' ? 'sell' : 'buy')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (comm) {
      const rate      = parseFloat(comm.commission_rate)    || 2.5;
      const brokerPct = parseFloat(comm.brokerage_fee_rate) || 20;
      const taxPct    = 15;
      // Keep a "net of HST" commission net when the price changes.
      const isNet     = typeof Commission !== 'undefined' && Commission.basisOf
        ? Commission.basisOf(comm) === 'net' : false;
      const gross     = (isNet ? newAmt / (1 + taxPct / 100) : newAmt) * rate / 100;
      const hst       = gross * taxPct / 100;
      // eXp takes its split on the commission before HST (same as extras.js)
      const brokerFee = gross * brokerPct / 100;
      const net       = (gross + hst) - brokerFee;
      await db.from('commissions').update({
        sale_price:        newAmt,
        gross_commission:  gross,
        hst_collected:     hst,
        brokerage_fees:    brokerFee,
        agent_net:         net,
        updated_at:        now,
      }).eq('id', comm.id);
    }

    rec.offer_amount = newAmt;
    const el = document.getElementById(`pl-price-${id}`);
    if (el) el.textContent = App.fmtMoney(newAmt);

    await App.logActivity('PIPELINE_PRICE_EDITED', rec.client_name, rec.client_email,
      `Price changed: ${App.fmtMoney(oldAmt)} → ${App.fmtMoney(newAmt)} on ${rec.property_address}`);

    App.toast(`✅ Price updated → ${App.fmtMoney(newAmt)}`);
  },

  async markDepositPaid(id) {
    const { error } = await db.from('pipeline')
      .update({ deposit_paid: true, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) { App.toast('⚠️ Could not mark deposit paid'); return; }
    await Pipeline.notifyDealUpdate(id, { deposit_paid: true });
    const rec = Pipeline.all?.find(x => x.id === id);
    if (rec) rec.deposit_paid = true;
    App.toast('📥 Deposit marked as paid!');
    Pipeline.render(Pipeline.all);
  },

  async closeDeal(id) {
    const close = document.getElementById(`pl-close-${id}`)?.value || new Date().toISOString().slice(0,10);
    await db.from('pipeline').update({ stage: 'Closed', closing_date: close, updated_at: new Date().toISOString() }).eq('id', id);
    const d = Pipeline.all.find(x => x.id === id);
    // Auto-flip the linked commission row from Pending → Closed
    if (d?.property_address) {
      await db.from('commissions')
        .update({ status: 'Closed', close_date: close, updated_at: new Date().toISOString() })
        .eq('agent_id', currentAgent.id)
        .eq('property_address', d.property_address)
        // A dual agency has a buy row AND a sell row at this address. Matching
        // on address alone closed both when either side closed.
        .eq('deal_side', d.deal_side === 'sell' ? 'sell' : 'buy')
        .in('status', ['Pending']);
    }
    // Update client stage to Closed. We intentionally do NOT auto-archive
    // anymore (the previous behaviour set status: 'Archived' here). Closed
    // clients now stay visible in the Active list with a "Closed" badge,
    // matching how Gilbert appeared in Maxwell's testing — and matching the
    // user expectation that "a client's stage should show updated
    // everywhere". Maxwell can manually archive any closed client later via
    // the existing Archive button on the client card if he wants to clean
    // up his Active list. James Owusu (already auto-archived under the old
    // behaviour) can be brought back via the existing Restore button in
    // the Archive tab.
    if (d?.client_id) {
      await db.from('clients').update({
        stage: 'Closed',
        updated_at: new Date().toISOString()
      }).eq('id', d.client_id);
    }
    await App.logActivity('DEAL_CLOSED', d?.client_name, d?.client_email, `Deal closed: ${d?.property_address}`, d?.client_id);
    // Queue closing congratulations email for approval
    if (typeof Notify !== "undefined" && d?.client_email) {
      const client = { id: d.client_id, full_name: d.client_name, email: d.client_email };
      await Notify.onDealClosed(d, client);
    }
    // Fan-out a "thanks for your work" email to every non-client stakeholder
    // who's still active on this deal. Each lands in Approvals — Maxwell taps
    // approve before any of them ship.
    let stakesThanked = 0;
    if (typeof Notify !== "undefined" && Notify.templates?.closing_day_stakeholder_thanks) {
      const { data: stakes } = await db.from('deal_stakeholders')
        .select('role, name, email')
        .eq('pipeline_id', id)
        .is('revoked_at', null)
        .neq('role', 'client');
      const dealForT = { ...d, closing_date: close };
      const clientForT = { full_name: d?.client_name };
      for (const s of (stakes || [])) {
        if (!s.email) continue;
        const t = Notify.templates.closing_day_stakeholder_thanks(s.name, s.role, clientForT, dealForT, currentAgent);
        await Notify.queue(
          `Closing thanks → ${s.role.replace('_',' ')} 🙏`,
          d?.client_id, s.name, s.email,
          t.subject, t.body, id
        );
        stakesThanked++;
      }
    }
    App.toast(`✅ Deal closed${stakesThanked ? ` · ${stakesThanked + 1} thank-you email${stakesThanked === 0 ? '' : 's'} queued` : ' · congrats email queued'} in Approvals 🎉`);
    Pipeline.load(); Clients.load(); App.loadOverview();
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  async markFellThrough(id) {
    const d = Pipeline.all.find(x => x.id === id);
    // The whole point of holding the lawyer: they were never told about this
    // deal, so they get no introduction and no collapse notice either.
    await Pipeline.cancelHeld(id);
    await db.from('pipeline').update({ stage: 'Fell Through', updated_at: new Date().toISOString() }).eq('id', id);
    // Pull any closing-countdown / condition reminders already waiting in Approvals.
    if (typeof Notify !== 'undefined' && Notify.cancelDealReminders) {
      await Notify.cancelDealReminders([id]).catch(e => console.warn('[markFellThrough] reminder cancel failed:', e));
    }
    // The offer is the client-facing record of this deal. Leaving it at
    // 'Accepted' makes every client report and portal keep saying the deal is
    // alive long after the file collapsed.
    // offers holds BUYER offers only (seller offers live in listing_offers), so
    // a seller-side collapse leaves them alone. On a dual agency the buyer's
    // offer belongs to the buyer's deal, and that deal settles its own offer.
    if (d?.property_address && d.deal_side !== 'sell') {
      await db.from('offers')
        .update({ status: 'Fell Through', updated_at: new Date().toISOString() })
        .eq('agent_id', currentAgent.id)
        .eq('property_address', d.property_address)
        .in('status', ['Accepted', 'Conditions', 'Closing']);
    }
    // Auto-archive the linked commission row (deal fell through, agent not paid)
    if (d?.property_address) {
      await db.from('commissions')
        .update({ status: 'Archived', updated_at: new Date().toISOString() })
        .eq('agent_id', currentAgent.id)
        .eq('property_address', d.property_address)
        // Only this side's. A buyer collapsing on a dual agency must not
        // archive the seller-side commission, which is still owed.
        .eq('deal_side', d.deal_side === 'sell' ? 'sell' : 'buy')
        .in('status', ['Pending', 'Closed']);
    }
    // Mark client stage as Fell Through (was: silently reset to 'Searching',
    // which lost the signal that a deal had fallen through). Keeping the
    // accurate stage means the Clients list shows the outcome too, in line
    // with Maxwell's rule that "every stage of a client should show updated
    // everywhere". If Maxwell wants to re-engage the client later, he can
    // edit the stage manually back to Searching.
    if (d?.client_id) {
      await db.from('clients').update({ stage: 'Fell Through', updated_at: new Date().toISOString() }).eq('id', d.client_id);
    }
    // Queue encouraging email to client
    const client = { id: d?.client_id, full_name: d?.client_name, email: d?.client_email };
    if (typeof Notify !== "undefined" && d?.client_email) {
      await Notify.onDealFellThrough(d, client, null);
    }
    // The client is not the only one who was working this file. Everyone we
    // brought onto the deal (broker, inspector, lawyer, builder) gets the same
    // collapse notice so nobody keeps working a dead file or waits on an update
    // that is never coming. Each one is its own draft in Approvals.
    let stakesNotified = 0;
    if (typeof Notify !== "undefined" && Notify.onDealFellThroughStakeholders) {
      stakesNotified = await Notify.onDealFellThroughStakeholders(d, client);
    }
    await App.logActivity('DEAL_FELL_THROUGH', d?.client_name, d?.client_email,
      `Deal fell through: ${d?.property_address}${stakesNotified ? ` · ${stakesNotified} stakeholder notice${stakesNotified === 1 ? '' : 's'} queued` : ''}`, d?.client_id);
    App.toast(`❌ Deal fell through — client${stakesNotified ? ` and ${stakesNotified} stakeholder${stakesNotified === 1 ? '' : 's'}` : ''} notified (check Approvals)`);
    Pipeline.load(); Clients.load(); App.loadOverview();
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  // ── COLLAPSE NOTICE — catch-up send on a deal that already fell through ────
  // A dead deal is usually only half-notified: the client got the automatic
  // letter, but the lawyer (or whoever) was never added to the pipeline, so
  // nobody ever told them to stop work. This is the catch-up. Tick whoever
  // still needs the notice, type in anyone who was never a stakeholder on the
  // file, and optionally copy the client so they can see what was sent on
  // their behalf. Every notice lands in Approvals as its own draft.
  sendCollapseNotice(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) { App.toast('⚠️ Deal not found'); return; }
    const stakes = ((Pipeline._stakeholdersByPipelineId || {})[dealId] || []).filter(s => s.email);

    const stakeRows = stakes.length ? stakes.map(s => `
      <label style="display:flex;align-items:flex-start;gap:9px;padding:9px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;cursor:pointer;">
        <input type="checkbox" class="cn-stake" checked value="${App.esc(s.email)}"
               data-name="${App.esc(s.name || '')}" data-role="${App.esc(s.role || '')}" style="margin-top:3px;">
        <span style="font-size:12px;line-height:1.5;">
          <strong>${Pipeline.ROLE_LABELS[s.role] || s.role || 'Stakeholder'}</strong> · ${App.esc(s.name || '')}
          <div style="font-size:11px;color:var(--text2);">${App.esc(s.email)}</div>
        </span>
      </label>`).join('')
      : `<div style="font-size:12px;color:var(--text2);padding:9px 10px;border:1px dashed var(--border);border-radius:8px;margin-bottom:6px;">
           Nobody with an email address is attached to this deal. Add the recipient below.
         </div>`;

    const roleOpts = Object.entries(Pipeline.ROLE_LABELS)
      .map(([code, label]) => `<option value="${code}"${code === 'lawyer' ? ' selected' : ''}>${label}</option>`)
      .join('') + '<option value="other">Other party</option>';

    App.openModal(`
      <h3 style="margin:0 0 6px;">📨 Who still needs to know?</h3>
      <div class="text-muted" style="font-size:13px;margin-bottom:16px;">${App.esc(d.client_name || '')} — ${App.esc(d.property_address || '')}</div>

      <label class="form-label">On this deal</label>
      ${stakeRows}

      <label class="form-label" style="margin-top:14px;">Someone who was never added to the deal</label>
      <div style="padding:10px;border:1px solid var(--border);border-radius:8px;">
        <select id="cn-x-role" class="form-input" style="margin-bottom:8px;">${roleOpts}</select>
        <input id="cn-x-name" class="form-input" style="margin-bottom:8px;" placeholder="Name (e.g. Adwoa Boateng)">
        <input id="cn-x-email" type="email" class="form-input" placeholder="Email address">
        <div style="font-size:11px;color:var(--text2);margin-top:7px;">Leave the email blank to skip this. They are not added to the deal, this just sends them the notice.</div>
      </div>

      ${d.client_email ? `
      <label style="display:flex;align-items:center;gap:9px;margin-top:14px;font-size:12px;cursor:pointer;">
        <input type="checkbox" id="cn-cc-client" checked>
        <span>Copy ${App.esc(d.client_name?.split(' ')[0] || 'the client')} (${App.esc(d.client_email)}) on every notice</span>
      </label>` : ''}

      <div style="font-size:11px;color:var(--text2);margin-top:14px;">Each notice is queued in Approvals. Nothing sends until you approve it.</div>

      <div style="display:flex;gap:8px;margin-top:18px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="Pipeline._submitCollapseNotice('${d.id}')">Queue notices</button>
      </div>
    `);
  },

  async _submitCollapseNotice(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) { App.toast('⚠️ Deal not found'); return; }
    const client = { id: d.client_id, full_name: d.client_name, email: d.client_email };
    const ccClient = !!document.getElementById('cn-cc-client')?.checked;

    const picked = Array.from(document.querySelectorAll('.cn-stake:checked')).map(el => ({
      email: el.value, name: el.dataset.name, role: el.dataset.role
    }));

    const xEmail = (document.getElementById('cn-x-email')?.value || '').trim();
    if (xEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(xEmail)) { App.toast('⚠️ That email address does not look right'); return; }
      picked.push({
        email: xEmail,
        name:  (document.getElementById('cn-x-name')?.value || '').trim(),
        role:  document.getElementById('cn-x-role')?.value || 'other'
      });
    }
    if (!picked.length) { App.toast('⚠️ Pick at least one person to notify'); return; }

    // One notice per address, so a party who is both a stakeholder and typed in
    // by hand does not get the same letter twice.
    const seen = new Set();
    let queued = 0;
    for (const r of picked) {
      const addr = r.email?.trim().toLowerCase();
      if (!addr || seen.has(addr)) continue;
      seen.add(addr);
      if (await Notify.queueCollapseNotice(d, client, r, { ccClient })) queued++;
    }

    App.closeModal();
    await App.logActivity('DEAL_FELL_THROUGH_NOTICE', d.client_name, d.client_email,
      `Collapse notice queued for ${queued} part${queued === 1 ? 'y' : 'ies'}: ${d.property_address}`, d.client_id);
    App.toast(`📨 ${queued} notice${queued === 1 ? '' : 's'} queued in Approvals${ccClient ? ' (client copied)' : ''}`);
  },

  async reactivate(id) {
    await db.from('pipeline').update({ stage: 'Accepted', updated_at: new Date().toISOString() }).eq('id', id);
    App.toast('🔄 Deal reactivated!');
    Pipeline.load();
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  async revertClose(id) {
    await db.from('pipeline').update({ stage: 'Closing', updated_at: new Date().toISOString() }).eq('id', id);
    const d = Pipeline.all.find(x => x.id === id);
    // Un-archive client since the close was reverted
    if (d?.client_id) {
      await db.from('clients').update({
        stage: 'Closing',
        status: 'Active',
        archived_at: null,
        updated_at: new Date().toISOString()
      }).eq('id', d.client_id);
    }
    App.toast('🔄 Deal reverted — client restored to active');
    Pipeline.load(); Clients.load();
    if (typeof Calendar !== 'undefined') Calendar.refresh?.();
  },

  // ── ARCHIVE / RESTORE / DELETE FOREVER ─────────────────────────────────
  archived: [],

  async archive(id) {
    const rec = Pipeline.all?.find(x => x.id === id);
    if (!rec) return;
    if (!confirm(`Archive this deal?\n\n${rec.client_name || ''} — ${rec.property_address || ''}\n\nIt will be hidden from the Pipeline but can be restored from the Archive view.`)) return;
    const now = new Date().toISOString();
    const { error } = await db.from('pipeline')
      .update({ archived_at: now, updated_at: now }).eq('id', id);
    if (error) { App.toast('⚠️ Archive failed'); return; }
    await App.logActivity('PIPELINE_ARCHIVED', rec.client_name, rec.client_email,
      `Archived deal: ${rec.property_address}`, rec.client_id);
    App.toast('📦 Deal archived');
    Pipeline.load();
    if (App.loadOverview) App.loadOverview();
  },

  async loadArchive() {
    if (!currentAgent?.id) return;
    const el = document.getElementById('pipeline-archive-list');
    if (el) el.innerHTML = `<div class="loading"><div class="spinner"></div> Loading...</div>`;
    const { data } = await db.from('pipeline')
      .select('*').eq('agent_id', currentAgent.id)
      .not('archived_at', 'is', null)
      .order('archived_at', { ascending: false });
    Pipeline.archived = data || [];
    Pipeline.renderArchive(Pipeline.archived);
  },

  renderArchive(list) {
    const el = document.getElementById('pipeline-archive-list');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-icon">📦</div><div class="empty-text">Archive is empty</div><div class="empty-sub">Archived deals will appear here</div></div>`;
      return;
    }
    el.innerHTML = list.map(d => {
      const archStr = d.archived_at ? new Date(d.archived_at).toLocaleString() : '—';
      const stageBadge = d.stage === 'Closed' ? 'badge-accepted'
                       : d.stage === 'Fell Through' ? 'badge-rejected'
                       : 'badge-conditions';
      return `<div class="card" style="margin-bottom:12px;opacity:0.92;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">
          <div>
            <div class="fw-800" style="font-size:15px;">${App.esc(d.client_name||'—')}</div>
            <div class="text-muted" style="font-size:12px;margin-top:2px;">📍 ${App.esc(d.property_address||'—')}</div>
          </div>
          <span class="stage-badge ${stageBadge}">${App.esc(d.stage||'—')}</span>
        </div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:6px;">💰 ${App.fmtMoney(d.offer_amount)}</div>
        <div style="font-size:11px;color:var(--text3);margin-bottom:10px;">📦 Archived: ${archStr}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-outline btn-sm" onclick="Pipeline.restore('${d.id}')">🔄 Restore</button>
          <button class="btn btn-red btn-sm" onclick="Pipeline.confirmDeleteForever('${d.id}')">🗑️ Delete Forever</button>
        </div>
      </div>`;
    }).join('');
  },

  async restore(id) {
    const rec = Pipeline.archived?.find(x => x.id === id);
    if (!rec) return;
    const now = new Date().toISOString();
    const { error } = await db.from('pipeline')
      .update({ archived_at: null, updated_at: now }).eq('id', id);
    if (error) { App.toast('⚠️ Restore failed'); return; }
    await App.logActivity('PIPELINE_RESTORED', rec.client_name, rec.client_email,
      `Restored deal: ${rec.property_address}`, rec.client_id);
    App.toast('🔄 Deal restored to Pipeline');
    Pipeline.loadArchive();
    if (App.loadOverview) App.loadOverview();
  },

  confirmDeleteForever(id) {
    // Reachable from BOTH the Archive view and any live pipeline card, so look
    // in both collections.
    const rec = (Pipeline.archived || []).find(x => x.id === id)
             || (Pipeline.all || []).find(x => x.id === id);
    if (!rec) return;
    App.openModal(`
      <div class="modal-title" style="color:var(--red);">🗑️ Delete Forever</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
        This permanently deletes the deal and everything tied to it — checklist, tasks,
        documents, stakeholders, reviews, the commission, queued emails, and the original
        offer. The client drops back to <strong>Searching</strong> unless they have another
        live deal. <strong style="color:var(--red);">This cannot be undone.</strong>
      </div>
      <div style="background:var(--bg);padding:10px 12px;border-radius:8px;margin-bottom:14px;font-size:13px;">
        <div class="fw-700">${App.esc(rec.client_name||'—')}</div>
        <div style="color:var(--text2);">${App.esc(rec.property_address||'—')}</div>
      </div>
      <div class="form-group">
        <label class="form-label">Type <strong style="color:var(--red);">DELETE</strong> to confirm</label>
        <input class="form-input" id="del-confirm-input" placeholder="DELETE" autocomplete="off"
               oninput="document.getElementById('del-confirm-btn').disabled = this.value !== 'DELETE';">
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button id="del-confirm-btn" class="btn btn-red" disabled onclick="Pipeline.deleteForever('${id}')">🗑️ Delete Forever</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
    setTimeout(() => document.getElementById('del-confirm-input')?.focus(), 50);
  },

  // Shared cascade: remove every child row tied to a pipeline deal, plus the
  // commission, queued emails, and (optionally) the spawning offer. Best-effort
  // per table — a missing table/column is logged and skipped, never blocks the
  // delete. `id` here is the pipeline PK, which every child table stores as
  // `pipeline_id` (see openChecklist / createFromOfferWithDates).
  // NOTE: we intentionally do NOT delete activity_log — that's keyed only by
  // client, so wiping it would erase the client's history for OTHER deals too.
  async _cascadeChildren(rec, { deleteOffer = true } = {}) {
    const id = rec.id;
    const safe = async (label, fn) => {
      try { await fn(); }
      catch (e) { console.warn(`[cascadeDelete] ${label} skipped:`, e?.message || e); }
    };
    const childTables = [
      'checklist_items', 'deal_checklist', 'pipeline_tasks',
      'pipeline_reschedules', 'deal_documents', 'deal_stakeholders',
      'client_reviews', 'disclosures'
    ];
    for (const t of childTables) {
      await safe(t, () => db.from(t).delete().eq('pipeline_id', id));
    }
    // New-build construction tracker — lives in its OWN table (new_builds) and is
    // linked to the pipeline row only by client name (no FK), so match the same
    // way syncPipeline / ensureFromDeal do. Without this, deleting a new-build
    // deal leaves an orphan tracker that still shows under "Manage Build".
    if (rec.client_name) {
      await safe('new_builds', () => db.from('new_builds').delete()
        .eq('agent_id', currentAgent.id).ilike('client_name', rec.client_name));
    }
    // Commission — matched by agent + property address + SIDE (same shape as
    // closeDeal). Without the side, deleting the buyer's deal on a dual agency
    // permanently deleted the seller-side commission on the same address too.
    if (rec.property_address) {
      await safe('commissions', () => db.from('commissions').delete()
        .eq('agent_id', currentAgent.id).eq('property_address', rec.property_address)
        .eq('deal_side', rec.deal_side === 'sell' ? 'sell' : 'buy'));
    }
    // Queued / sent emails for this client.
    if (rec.client_email) {
      await safe('approval_queue', () => db.from('approval_queue').delete()
        .eq('agent_id', currentAgent.id).eq('client_email', rec.client_email));
    }
    // The offer that spawned this deal (pipeline has no offer_id column, so we
    // match by agent + property address).
    // Buyer offers only: deleting a SELLER deal on a dual agency must not
    // delete the buyer's offer on the same address.
    if (deleteOffer && rec.property_address && rec.deal_side !== 'sell') {
      await safe('offers', () => db.from('offers').delete()
        .eq('agent_id', currentAgent.id).eq('property_address', rec.property_address));
    }
  },

  // After a deal/offer is removed, drop the client back to 'Searching' — but
  // ONLY if they have no other live deal or offer, so a client with a second
  // active deal keeps their real stage.
  async _resetClientStageIfClear(clientId, excludePipelineId) {
    if (!clientId) return;
    try {
      const { data: pRows } = await db.from('pipeline')
        .select('id,stage,archived_at').eq('client_id', clientId);
      const liveDeals = (pRows || []).filter(r =>
        r.id !== excludePipelineId && !r.archived_at &&
        !['Closed', 'Fell Through'].includes(r.stage));
      const { data: oRows } = await db.from('offers')
        .select('id,status').eq('client_id', clientId);
      const liveOffers = (oRows || []).filter(o =>
        ['Submitted', 'Accepted', 'Conditions', 'Closing'].includes(o.status));
      if (!liveDeals.length && !liveOffers.length) {
        await db.from('clients')
          .update({ stage: 'Searching', updated_at: new Date().toISOString() })
          .eq('id', clientId);
      }
    } catch (e) { console.warn('[resetClientStage] skipped:', e?.message || e); }
  },

  async deleteForever(id) {
    const input = document.getElementById('del-confirm-input')?.value;
    if (input !== 'DELETE') { App.toast('⚠️ You must type DELETE to confirm'); return; }
    const rec = (Pipeline.archived || []).find(x => x.id === id)
             || (Pipeline.all || []).find(x => x.id === id);
    if (!rec) { App.closeModal(); return; }

    // Delete password gate (if one is set in Settings) — on top of the typed
    // DELETE confirm, since this is the heaviest cascade in the app.
    const ok = await App.requireDeletePin({
      title: 'Delete Deal',
      message: `Permanently delete the deal for ${rec.client_name || ''} (${rec.property_address || ''}) and everything tied to it? This cannot be undone.`
    });
    if (!ok) return;

    // Cascade all child rows + commission + queued emails + the original offer.
    await Pipeline._cascadeChildren(rec, { deleteOffer: true });

    // The pipeline row itself — the only step whose error must surface.
    const { error } = await db.from('pipeline').delete().eq('id', id);
    if (error) {
      App.toast('⚠️ Delete failed: ' + (error.message || 'unknown error'), 'var(--red)');
      return;
    }

    // Drop the client back to Searching if this was their only live deal/offer.
    await Pipeline._resetClientStageIfClear(rec.client_id, id);

    App.closeModal();
    App.toast('🗑️ Deal permanently deleted');
    // Refresh whichever views are mounted.
    if (document.getElementById('pipeline-archive-list')) Pipeline.loadArchive();
    if (Pipeline.load) Pipeline.load();
    if (typeof Clients !== 'undefined' && Clients.load) Clients.load();
    if (typeof Offers !== 'undefined' && Offers.load) Offers.load();
    if (App.loadOverview) App.loadOverview();
  },

  openStageModal(id) {
    const d = Pipeline.all.find(x => x.id === id);
    if (!d) return;
    const stages = ['Accepted','Conditions','Closing'];
    App.openModal(`
      <div class="modal-title">📋 Update Stage</div>
      <div class="fw-700" style="margin-bottom:12px;">${d.client_name} — ${d.property_address}</div>
      <div class="form-group">
        <label class="form-label">Current Stage</label>
        <select class="form-input form-select" id="ps-stage">
          ${stages.map(s => `<option value="${s}" ${d.stage===s?'selected':''}>${s}</option>`).join('')}
        </select>
      </div>
      <button class="btn btn-primary btn-block" onclick="Pipeline.updateStage('${d.id}')">Update Stage</button>
    `);
  },

  async updateStage(id) {
    const stage = document.getElementById('ps-stage').value;
    await db.from('pipeline').update({ stage, updated_at: new Date().toISOString() }).eq('id', id);
    await Pipeline.notifyDealUpdate(id, { stage });
    const d = Pipeline.all.find(x => x.id === id);
    // Keep client stage in sync with pipeline stage. The map used to have
    // Closed → 'Closing' (typo) and no Fell Through entry, which left
    // clients.stage out of sync whenever a deal was finalised through this
    // dropdown rather than the dedicated closeDeal()/markFellThrough()
    // buttons. Identity-mapped so each pipeline stage maps to itself.
    const clientStageMap = {
      Accepted:       'Accepted',
      Conditions:     'Conditions',
      Closing:        'Closing',
      Closed:         'Closed',
      'Fell Through': 'Fell Through'
    };
    const clientStage = clientStageMap[stage];
    if (d?.client_id && clientStage) {
      await db.from('clients').update({ stage: clientStage, updated_at: new Date().toISOString() }).eq('id', d.client_id);
    }
    await App.logActivity('PIPELINE_UPDATED', d?.client_name, d?.client_email, `Stage → ${stage}`, d?.client_id);
    App.closeModal(); App.toast('✅ Stage updated!');
    Pipeline.load(); Clients.load(); App.loadOverview();
  },

  async openChecklist(pipelineId) {
    const d = Pipeline.all.find(x => x.id === pipelineId);
    if (!d) return;

    // Load tasks for this deal
    const { data: tasks } = await db.from('deal_checklist')
      .select('*')
      .eq('pipeline_id', pipelineId)
      .order('due_date', { ascending: true });

    if (!tasks?.length) {
      App.openModal(`
        <div class="modal-title">☑️ Closing Checklist — ${d.client_name}</div>
        <div class="empty-state">
          <div class="empty-icon">📋</div>
          <div class="empty-text">No checklist items yet</div>
          <div class="empty-sub">The checklist is auto-generated when an offer is accepted. This deal may have been created before this feature was added.</div>
        </div>
        <button class="btn btn-primary btn-block" onclick="Pipeline.regenerateChecklist('${pipelineId}')">🔄 Generate Checklist Now</button>
      `);
      return;
    }

    const today = new Date(); today.setHours(0,0,0,0);
    const doneCount = tasks.filter(t => t.done).length;
    const pct = Math.round((doneCount / tasks.length) * 100);

    // Group by category
    const categories = [...new Set(tasks.map(t => t.category))];
    const categoryIcons = { Legal: '⚖️', Financing: '🏦', Inspection: '🔍', Moving: '📦', General: '📋' };

    const taskRows = categories.map(cat => {
      const catTasks = tasks.filter(t => t.category === cat);
      return `
        <div style="margin-bottom:14px;">
          <div style="font-size:11px;font-weight:800;color:var(--text2);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">${categoryIcons[cat]||'📋'} ${cat}</div>
          ${catTasks.map(t => {
            const due = t.due_date ? new Date(t.due_date) : null;
            const isOverdue = due && !t.done && due < today;
            const dueTxt = due ? App.fmtDate(t.due_date) : '';
            return `<div style="display:flex;align-items:center;gap:8px;padding:7px 10px;background:var(--bg);border-radius:6px;margin-bottom:3px;${t.done?'opacity:0.55;':''}${isOverdue?'border-left:2px solid var(--red);':''}">
              <input type="checkbox" ${t.done?'checked':''} onchange="Pipeline.toggleChecklistItem('${t.id}','${pipelineId}',this.checked)" style="width:16px;height:16px;cursor:pointer;flex-shrink:0;">
              <div style="flex:1;">
                <div style="font-size:13px;${t.done?'text-decoration:line-through;color:var(--text3);':''}">${App.esc(t.title)}</div>
                ${dueTxt ? `<div style="font-size:11px;color:${isOverdue?'var(--red)':'var(--text2)'};">${isOverdue?'⚠️ Overdue — ':'Due '}${dueTxt}</div>` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>`;
    }).join('');

    App.openModal(`
      <div class="modal-title">☑️ Closing Checklist</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:10px;">📍 ${App.esc(d.property_address)} · ${App.esc(d.client_name)}</div>
      <div style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text2);margin-bottom:4px;">
          <span>${doneCount} of ${tasks.length} tasks done</span>
          <span class="fw-700" style="color:var(--green);">${pct}%</span>
        </div>
        <div style="height:8px;background:var(--border);border-radius:4px;">
          <div style="height:100%;width:${pct}%;background:var(--green);border-radius:4px;transition:width 0.3s;"></div>
        </div>
      </div>
      <div style="max-height:55vh;overflow-y:auto;">${taskRows}</div>
      <button class="btn btn-outline btn-block" style="margin-top:12px;" onclick="App.closeModal()">Close</button>
    `);
  },

  async toggleChecklistItem(taskId, pipelineId, done) {
    const now = new Date().toISOString();
    await db.from('deal_checklist').update({
      done,
      done_at: done ? now : null,
      updated_at: now
    }).eq('id', taskId);
    // Refresh checklist in-place (re-open)
    await Pipeline.openChecklist(pipelineId);
  },

  async regenerateChecklist(pipelineId) {
    const d = Pipeline.all.find(x => x.id === pipelineId);
    if (!d) return;
    // Build a minimal offer-like object from pipeline data
    const fakeOffer = {
      client_id: d.client_id,
      offer_amount: d.offer_amount,
      property_address: d.property_address,
      financing_date: d.financing_date || null,
      inspection_date: d.inspection_date || null,
      walkthrough_date: d.walkthrough_date || null,
      closing_date: d.closing_date || null,
      sale_condition_date: d.sale_condition_date || null,
      inspection_skipped: !!d.inspection_skipped
    };
    const client = { full_name: d.client_name, email: d.client_email };
    await Pipeline.generateChecklist(pipelineId, fakeOffer, client, d.acceptance_date || new Date().toISOString().slice(0,10));
    App.toast('✅ Checklist generated!');
    await Pipeline.openChecklist(pipelineId);
  },

  // ── TRANSACTION ROOM ──────────────────────────────────────────────────────
  _roomId: null,

  async openRoom(id) {
    const d = Pipeline.all.find(x => x.id === id);
    if (!d) return;
    Pipeline._roomId = id;

    const modal = document.getElementById('room-modal');
    const title = document.getElementById('room-deal-title');
    const sub   = document.getElementById('room-deal-sub');
    if (title) title.textContent = `🤝 Transaction Room — ${d.client_name || 'Deal'}`;
    if (sub)   sub.textContent   = `${d.property_address || ''} · $${Number(d.offer_amount||0).toLocaleString('en-CA')}`;

    // Parties and document ticks are stored per deal in the database
    // (js/dealroom.js, migration 126). Defaults are used when none are saved.
    const defaults = [
      { name: currentAgent?.name || 'Maxwell Delali Midodzi', role: 'Agent', email: currentAgent?.email || '', phone: '' },
      { name: d.client_name || 'Buyer', role: 'Buyer', email: d.client_email || '', phone: '' }
    ];
    await DealRoom.load(id, defaults);

    Pipeline.roomTab('parties', document.querySelector('.room-tab'));
    Pipeline.renderParties();
    if (modal) modal.style.display = 'block';
    document.body.style.overflow = 'hidden';
  },

  closeRoom() {
    const modal = document.getElementById('room-modal');
    if (modal) modal.style.display = 'none';
    document.body.style.overflow = '';
    if (typeof DealFile !== 'undefined') DealFile.refresh(Pipeline._roomId);
    Pipeline._roomId = null;
  },

  roomTab(name, btn) {
    document.querySelectorAll('.room-tab').forEach(b => b.classList.remove('active'));
    ['parties','timeline','docs'].forEach(p => {
      const el = document.getElementById(`room-panel-${p}`);
      if (el) el.style.display = p === name ? 'block' : 'none';
    });
    if (btn) btn.classList.add('active');
    if (name === 'parties')  Pipeline.renderParties();
    if (name === 'timeline') Pipeline.renderTimeline();
    if (name === 'docs')     Pipeline.renderDocs();
  },

  renderParties() {
    const id = Pipeline._roomId;
    const el = document.getElementById('room-parties-list');
    if (!el || !id) return;
    const parties = DealRoom.parties(id);
    const roleColors = { Agent:'var(--accent2)', Buyer:'var(--green)', 'Mortgage Broker':'var(--yellow)', 'Lawyer / Notary':'var(--purple)', 'Home Inspector':'var(--cyan)', 'Lender / Bank':'var(--orange, #f97316)', default:'var(--text2)' };
    el.innerHTML = parties.length ? parties.map((p, i) => `
      <div class="room-party-row">
        <div class="room-party-avatar" style="background:${roleColors[p.role]||roleColors.default};">${(p.name||'?').split(' ').map(n=>n[0]).join('').slice(0,2).toUpperCase()}</div>
        <div style="flex:1;min-width:0;">
          <div style="font-weight:700;font-size:14px;">${App.esc(p.name)}</div>
          <div style="font-size:12px;color:var(--text2);">${App.esc(p.role)}${p.email ? ' · ' + App.esc(p.email) : ''}${p.phone ? ' · ' + App.esc(p.phone) : ''}</div>
        </div>
        ${p.email && p.role !== 'Agent' ? `<button style="background:var(--accent-soft);border:1px solid var(--accent);color:var(--accent);cursor:pointer;font-size:12px;padding:4px 10px;border-radius:6px;font-weight:600;margin-right:6px;" onclick="Pipeline.sendPortalLink(${i})" title="Send portal link">🔗 Portal</button>` : ''}
        ${i >= 2 ? `<button style="background:none;border:none;color:var(--text3);cursor:pointer;font-size:16px;padding:0 4px;" onclick="Pipeline.removeParty(${i})" title="Remove">✕</button>` : ''}
      </div>`).join('') : '<div style="color:var(--text2);font-size:13px;text-align:center;padding:16px;">No parties yet.</div>';
  },

  async addParty() {
    const id = Pipeline._roomId;
    if (!id) return;
    const name  = document.getElementById('room-new-name')?.value.trim();
    const role  = document.getElementById('room-new-role')?.value;
    const email = document.getElementById('room-new-email')?.value.trim();
    const phone = document.getElementById('room-new-phone')?.value.trim();
    if (!name) { App.toast('⚠️ Enter a name'); return; }
    await DealRoom.addParty(id, { name, role, email, phone });
    ['room-new-name','room-new-email','room-new-phone'].forEach(i => { const el = document.getElementById(i); if (el) el.value = ''; });
    Pipeline.renderParties();
    App.toast(`✅ ${name} added to room`);
  },

  async removeParty(idx) {
    const id = Pipeline._roomId;
    if (!id) return;
    await DealRoom.removeParty(id, idx);
    Pipeline.renderParties();
  },

  async sendPortalLink(idx) {
    const id = Pipeline._roomId;
    if (!id) return;
    const d = Pipeline.all.find(x => x.id === id);
    if (!d) return;
    const p = DealRoom.parties(id)[idx];
    if (!p || !p.email) { App.toast('WARN: This party has no email'); return; }

    const roleMap = {
      'Buyer': 'client', 'Seller': 'client',
      'Lawyer / Notary': 'lawyer',
      'Home Inspector': 'inspector',
      'Mortgage Broker': 'mortgage_broker',
      'Lender / Bank': 'mortgage_broker',
      'Appraiser': 'appraiser',
      'Insurance': 'insurance'
    };
    const dbRole = roleMap[p.role] || 'other';
    const rolePretty = p.role || 'Stakeholder';

    if (!confirm(`Send portal link to ${p.name} (${p.email})?\n\nThey will get a private, expiring link to view this deal's progress.`)) return;

    const { data, error } = await db.rpc('stakeholder_create', {
      p_pipeline_id: id,
      p_client_id:   d.client_id,
      p_agent_id:    currentAgent?.id,
      p_role:        dbRole,
      p_name:        p.name,
      p_email:       p.email,
      p_phone:       p.phone || null,
      p_notes:       null
    });
    if (error || !data?.ok) {
      console.error('stakeholder_create', error || data);
      App.toast(`Could not create portal link: ${error?.message || data?.error || 'unknown error'}`, 'var(--red)');
      return;
    }

    const portalUrl = data.portal_url;
    const subject = `Your deal portal — ${d.property_address || 'progress link'}`;
    const plainBody =
      `Hi ${p.name.split(' ')[0]},\n\n` +
      `I have set up a private progress portal for you on the ${d.property_address || 'deal'}.\n\n` +
      `View it here: ${portalUrl}\n\n` +
      `This link is private to you and expires in 90 days (auto-extends each time you visit). ` +
      `You can revoke it any time from the portal itself.\n\n` +
      `— Maxwell Delali Midodzi\neXp Realty · (709) 325-0545`;
    const html =
      '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1b1b1b;">' +
        '<div style="background:linear-gradient(135deg,#0F172A 0%,#1E293B 100%);color:#fff;padding:24px;border-radius:14px;margin-bottom:18px;">' +
          '<div style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.85;margin-bottom:6px;">' + App.esc(rolePretty) + ' Portal</div>' +
          '<h1 style="margin:0 0 4px;font-size:22px;">Your deal portal is ready</h1>' +
          '<p style="margin:0;opacity:.92;font-size:14px;">' + App.esc(d.property_address || '') + '</p>' +
        '</div>' +
        '<p>Hi ' + App.esc(p.name.split(' ')[0]) + ',</p>' +
        '<p>I have set up a private progress portal so you can follow this deal in real time — milestones, dates, key documents, all in one place.</p>' +
        '<p style="text-align:center;margin:26px 0;"><a href="' + portalUrl + '" style="background:#0F172A;color:#fff;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">View your deal portal →</a></p>' +
        '<p style="font-size:13px;color:#6b6b6b;">🔒 This link is private to you and expires in 90 days. It auto-extends every time you visit. You can revoke it any time from the portal itself.</p>' +
        '<hr style="border:none;border-top:1px solid #e5e1da;margin:24px 0;">' +
        '<p style="font-size:13px;color:#6b6b6b;">— Maxwell Delali Midodzi<br>eXp Realty · <a href="tel:7093250545" style="color:#0F172A;">(709) 325-0545</a></p>' +
      '</div>';

    await Notify.queue(
      'Portal Invite',
      d.client_id,
      p.name,
      p.email,
      subject,
      plainBody,
      null,
      html
    );
    App.toast(`Portal invite for ${p.name} queued in Approvals`);
  },

  renderTimeline() {
    const id = Pipeline._roomId;
    const el = document.getElementById('room-timeline-list');
    if (!el || !id) return;
    const d = Pipeline.all.find(x => x.id === id);
    if (!d) return;
    const today = new Date(); today.setHours(0,0,0,0);
    const milestones = [
      { label: 'Acceptance',   icon: '✅', date: d.acceptance_date },
      { label: 'Financing',    icon: '🏦', date: d.financing_date },
      { label: 'Inspection',   icon: '🔍', date: d.inspection_date },
      { label: 'Walkthrough',  icon: '🚶', date: d.walkthrough_date },
      { label: 'Closing',      icon: '🏠', date: d.closing_date }
    ];
    el.innerHTML = milestones.map(m => {
      const dt = m.date ? new Date(m.date + 'T00:00:00') : null;
      const past   = dt && dt <= today;
      const today_ = dt && dt.getTime() === today.getTime();
      const color  = !dt ? 'var(--text3)' : past ? 'var(--green)' : today_ ? 'var(--yellow)' : 'var(--accent2)';
      const status = !dt ? 'No date set' : past ? 'Completed' : today_ ? 'Today!' : `${App.fmtDate(m.date)} (upcoming)`;
      return `<div class="room-timeline-item">
        <div class="room-tl-dot" style="background:${color};"></div>
        <div>
          <div style="font-weight:700;font-size:13px;">${m.icon} ${m.label}</div>
          <div style="font-size:12px;color:${color};">${status}</div>
        </div>
      </div>`;
    }).join('');
  },

  renderDocs() {
    const id = Pipeline._roomId;
    const el = document.getElementById('room-docs-list');
    if (!el || !id) return;

    // Document checklist with category groups, required/optional flags
    const CATS = [
      {
        name: 'Agreement & Offer',
        icon: '📄',
        docs: [
          { name: 'Accepted Offer to Purchase',          req: true  },
          { name: 'Counter-Offer / Amendment (if any)',  req: false },
          { name: 'Buyer Representation Agreement',      req: true  },
          { name: 'Schedule A — Additional Clauses',     req: false },
        ]
      },
      {
        name: 'Financial & Mortgage',
        icon: '🏦',
        docs: [
          { name: 'Mortgage Pre-Approval Letter',        req: true  },
          { name: 'Deposit Receipt / Proof of Funds',    req: true  },
          { name: 'Financing Condition Waiver',          req: false },
          { name: 'Mortgage Commitment Letter',          req: false },
        ]
      },
      {
        name: 'Inspection & Due Diligence',
        icon: '🔍',
        docs: [
          { name: 'Home Inspection Report',              req: true  },
          { name: 'Inspection Condition Waiver',         req: true  },
          { name: 'Septic / Well Inspection (if rural)', req: false },
          { name: 'Condo Status Certificate',            req: false },
        ]
      },
      {
        name: 'Title & Closing',
        icon: '🔑',
        docs: [
          { name: 'Title Search / Certificate',          req: true  },
          { name: 'Closing Statement / Adjustment Sheet',req: true  },
          { name: 'Final Walkthrough Confirmation',      req: true  },
          { name: 'Transfer / Deed of Land',             req: true  },
        ]
      },
      {
        name: 'Insurance & Additional',
        icon: '🛡️',
        docs: [
          { name: 'Home Insurance Binder / Proof',       req: true  },
          { name: 'UFFI / Insulation Warranty',          req: false },
          { name: 'Chattels & Fixtures List',            req: false },
          { name: 'Strata / HOA Docs (if applicable)',   req: false },
        ]
      }
    ];

    // Ticks are stored by document name (js/dealroom.js); drawn by position here
    const ALL_DOCS = CATS.flatMap(c => c.docs);
    const checked  = DealRoom.checkedIndexes(id, ALL_DOCS);
    const reqTotal = ALL_DOCS.filter(d => d.req).length;
    const reqDone  = ALL_DOCS.filter((d, i) => d.req && checked.includes(i)).length;
    const allDone  = ALL_DOCS.filter((d, i) => checked.includes(i)).length;
    const pct      = reqTotal ? Math.round(reqDone / reqTotal * 100) : 0;

    // Progress header
    let html = `
      <div style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span style="font-size:13px;font-weight:700;color:var(--text);">${reqDone} of ${reqTotal} required docs completed</span>
          <span style="font-size:12px;color:var(--text2);">${allDone} / ${ALL_DOCS.length} total</span>
        </div>
        <div style="background:var(--border);border-radius:6px;height:6px;overflow:hidden;">
          <div style="height:100%;width:${pct}%;background:${pct===100?'var(--green)':pct>=60?'var(--accent)':'var(--accent2)'};border-radius:6px;transition:width .3s;"></div>
        </div>
      </div>`;

    let globalIdx = 0;
    for (const cat of CATS) {
      html += `<div class="rdoc-category">
        <div class="rdoc-cat-header">${cat.icon} ${cat.name}</div>`;
      cat.docs.forEach((doc, localIdx) => {
        const i = globalIdx++;
        const done = checked.includes(i);
        const badge = doc.req
          ? `<span class="rdoc-badge rdoc-req">Required</span>`
          : `<span class="rdoc-badge rdoc-opt">If Applicable</span>`;
        html += `
        <div class="room-doc-item ${done ? 'checked' : ''}" onclick="Pipeline.toggleDoc(${i})">
          <div class="rdoc-check ${done ? 'rdoc-check-done' : ''}">
            ${done ? '<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 6l3 3 5-5" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}
          </div>
          <div class="rdoc-body">
            <span class="rdoc-name ${done ? 'rdoc-name-done' : ''}">${App.esc(doc.name)}</span>
            ${badge}
          </div>
          <span class="rdoc-num">${(localIdx + 1).toString().padStart(2, '0')}</span>
        </div>`;
      });
      html += `</div>`;
    }
    el.innerHTML = html;
  },

  toggleDoc(idx) {
    const id = Pipeline._roomId;
    if (!id) return;
    DealRoom.toggleDoc(id, idx);
    Pipeline.renderDocs();
  },

  // ── Client Portal ─────────────────────────────────────────────────────────
  async sharePortal(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) { App.toast('Deal not found', 'var(--red)'); return; }

    // Auto-link by name if the pipeline row was created without a client_id.
    // Self-heals legacy rows so Maxwell can send portal links to anyone in
    // the Pipeline tab without needing a SQL fix per client.
    if (!d.client_id) {
      const name = (d.client_name || '').trim();
      if (!name) {
        App.toast('This deal has no client name — cannot link portal', 'var(--red)');
        return;
      }
      let match = (typeof Clients !== 'undefined' && Clients.all)
        ? Clients.all.find(c => (c.full_name || '').trim().toLowerCase() === name.toLowerCase())
        : null;
      if (!match) {
        const { data: rows } = await db.from('clients')
          .select('id, full_name, email')
          .ilike('full_name', name)
          .limit(2);
        if (rows && rows.length === 1) match = rows[0];
        else if (rows && rows.length > 1) {
          App.toast(`⚠️ Multiple clients named "${name}" — link manually first`, 'var(--red)');
          return;
        }
      }
      if (!match) {
        App.toast(`⚠️ No client record found for "${name}" — add one in Clients first`, 'var(--red)');
        return;
      }
      const { error: linkErr } = await db.from('pipeline')
        .update({ client_id: match.id, updated_at: new Date().toISOString() })
        .eq('id', d.id);
      if (linkErr) { App.toast('Could not auto-link client: ' + linkErr.message, 'var(--red)'); return; }
      d.client_id = match.id;
      if (!d.client_email && match.email) d.client_email = match.email;
      App.toast(`🔗 Auto-linked deal to ${match.full_name}`, 'var(--green)');
    }

    App.toast('Creating portal link…');

    db.rpc('stakeholder_create', {
      p_pipeline_id: d.id,
      p_client_id:   d.client_id,
      p_agent_id:    (typeof currentAgent !== 'undefined' && currentAgent) ? currentAgent.id : null,
      p_role:        'client',
      p_name:        d.client_name || 'Client',
      p_email:       d.client_email || ((typeof currentAgent !== 'undefined' && currentAgent) ? currentAgent.email : 'no-email@example.com'),
      p_phone:       null,
      p_notes:       'Created from Pipeline → sharePortal modal'
    }).then(({ data, error }) => {
      if (error || !data || !data.ok) {
        const msg = (error && error.message) || (data && data.error) || 'Could not create portal link';
        App.toast(msg, 'var(--red)');
        return;
      }
      const url = data.portal_url;

      // If the client has an email on file, queue a branded portal-invite email
      // in Approvals (same pattern as Transaction Room → sendPortalLink).
      // Otherwise fall back to a Copy Link modal so Maxwell can share manually.
      const hasEmail = !!d.client_email;
      const clientFirst = (d.client_name || 'Client').split(' ')[0];
      const subject = `Your deal portal — ${d.property_address || 'progress link'}`;
      const plainBody =
        `Hi ${clientFirst},\n\n` +
        `I have set up a private progress portal for you on the ${d.property_address || 'deal'}.\n\n` +
        `View it here: ${url}\n\n` +
        `This link is private to you and expires in 90 days (auto-extends each time you visit). ` +
        `You can revoke it any time from the portal itself.\n\n` +
        `— Maxwell Delali Midodzi\neXp Realty · (709) 325-0545`;
      const html =
        '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1b1b1b;">' +
          '<div style="background:linear-gradient(135deg,#0F172A 0%,#1E293B 100%);color:#fff;padding:24px;border-radius:14px;margin-bottom:18px;">' +
            '<div style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.85;margin-bottom:6px;">Client Portal</div>' +
            '<h1 style="margin:0 0 4px;font-size:22px;">Your deal portal is ready</h1>' +
            '<p style="margin:0;opacity:.92;font-size:14px;">' + App.esc(d.property_address || '') + '</p>' +
          '</div>' +
          '<p>Hi ' + App.esc(clientFirst) + ',</p>' +
          '<p>I have set up a private progress portal so you can follow this deal in real time — milestones, dates, key documents, all in one place.</p>' +
          '<p style="text-align:center;margin:26px 0;"><a href="' + url + '" style="background:#0F172A;color:#fff;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">View your deal portal →</a></p>' +
          '<p style="font-size:13px;color:#6b6b6b;">🔒 This link is private to you and expires in 90 days. It auto-extends every time you visit. You can revoke it any time from the portal itself.</p>' +
          '<hr style="border:none;border-top:1px solid #e5e1da;margin:24px 0;">' +
          '<p style="font-size:13px;color:#6b6b6b;">— Maxwell Delali Midodzi<br>eXp Realty · <a href="tel:7093250545" style="color:#0F172A;">(709) 325-0545</a></p>' +
        '</div>';

      if (hasEmail && typeof Notify !== 'undefined' && Notify.queue) {
        Notify.queue('Portal Invite', d.client_id, d.client_name, d.client_email, subject, plainBody, null, html)
          .then(() => App.toast(`📧 Portal invite for ${d.client_name} queued in Approvals`, 'var(--green)'))
          .catch(e => {
            console.error('Notify.queue portal invite', e);
            App.toast('⚠️ Could not queue invite — copy link manually', 'var(--red)');
          });
      } else {
        const safeUrl = url.replace(/'/g, "\\'");
        const noEmailNote = hasEmail
          ? ''
          : `<p style="font-size:12px;color:var(--yellow);margin:0 0 12px;">⚠️ This client has no email on file — copy the link and share it manually.</p>`;
        App.openModal(`
          <div class="modal-title">\u{1F517} Client Portal Link</div>
          <p style="font-size:13px;color:var(--text2);margin:10px 0 12px;">Share this link with <strong>${App.esc(d.client_name||'your client')}</strong>. They'll see deal status, key dates, and your contact info — no login required.</p>
          ${noEmailNote}
          <div style="background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:12px;word-break:break-all;font-size:12px;color:var(--accent2);margin-bottom:14px;">${App.esc(url)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-primary" onclick="navigator.clipboard.writeText('${safeUrl}').then(()=>App.toast('✅ Link copied!','var(--green)'))">Copy Link</button>
            <button class="btn btn-outline" onclick="window.open('${safeUrl}','_blank')">Preview</button>
          </div>
        `);
      }
    });
  },

  // ── RESEND EXISTING PORTAL LINK (with editable CC) ─────────────────────
  // Re-emails the already-issued portal link to the client + anyone added in CC.
  // Does NOT issue a new token. Existing link keeps working untouched.
  // Use case: forgot to CC the spouse/co-buyer the first time → click 📨 Resend
  // → enter the missing email in CC → both get the same email with the same URL.
  async resendPortal(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) { App.toast('Deal not found', 'var(--red)'); return; }
    if (!d.client_email) { App.toast('Client has no email on file — use 🔗 Portal first', 'var(--red)'); return; }

    // Look up the existing active client portal token for this deal.
    const { data: stake, error: stErr } = await db.from('deal_stakeholders')
      .select('token')
      .eq('pipeline_id', dealId)
      .eq('role', 'client')
      .is('revoked_at', null)
      .gt('token_expires', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (stErr) { App.toast('Lookup failed: ' + stErr.message, 'var(--red)'); return; }
    if (!stake || !stake.token) {
      App.toast('No active portal link found — click 🔗 Portal to create one first', 'var(--red)');
      return;
    }

    App.openModal(`
      <div class="modal-title">📨 Resend Portal Link</div>
      <p style="font-size:13px;color:var(--text2);margin:10px 0 14px;">
        Resend the <strong>same existing link</strong> to <strong>${App.esc(d.client_name||'your client')}</strong>.
        Add anyone you forgot to copy (spouse, co-buyer) in the CC field — they will receive the same link.
        <br><br>
        <span style="color:var(--accent2);">🔒 The existing link is not changed.</span>
      </p>
      <div class="form-group">
        <label class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;">To</label>
        <input class="form-input" id="rsd-to" value="${App.esc(d.client_email)}" style="font-size:13px;">
      </div>
      <div class="form-group">
        <label class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;">CC (comma-separated)</label>
        <input class="form-input" id="rsd-cc" placeholder="spouse@email.com, co-buyer@email.com" style="font-size:13px;">
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="Pipeline._submitResendPortal('${dealId}','${stake.token}')">📧 Queue in Approvals</button>
      </div>
    `);
  },

  async _submitResendPortal(dealId, token) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) return;
    const toEmail = (document.getElementById('rsd-to')?.value || '').trim();
    const ccEmail = (document.getElementById('rsd-cc')?.value || '').trim() || null;
    if (!/^\S+@\S+\.\S+$/.test(toEmail)) { App.toast('⚠️ Valid To email required', 'var(--red)'); return; }

    const url = `${location.origin}/portal.html?t=${token}`;
    const clientFirst = (d.client_name || 'Client').split(' ')[0];
    const subject = `Reminder: your deal portal — ${d.property_address || 'progress link'}`;
    const plainBody =
      `Hi ${clientFirst},\n\n` +
      `Just resending the link to your private deal portal for ${d.property_address || 'your deal'}.\n\n` +
      `View it here: ${url}\n\n` +
      `This is the same private link as before — no new login. ` +
      `If you have already opened it, your previous bookmark still works.\n\n` +
      `— Maxwell Delali Midodzi\neXp Realty · (709) 325-0545`;
    const html =
      '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1b1b1b;">' +
        '<div style="background:linear-gradient(135deg,#0F172A 0%,#1E293B 100%);color:#fff;padding:24px;border-radius:14px;margin-bottom:18px;">' +
          '<div style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.85;margin-bottom:6px;">Client Portal</div>' +
          '<h1 style="margin:0 0 4px;font-size:22px;">Your deal portal — reminder</h1>' +
          '<p style="margin:0;opacity:.92;font-size:14px;">' + App.esc(d.property_address || '') + '</p>' +
        '</div>' +
        '<p>Hi ' + App.esc(clientFirst) + ',</p>' +
        '<p>Just resending the link to your private progress portal. This is the same link as before — no new login.</p>' +
        '<p style="text-align:center;margin:26px 0;"><a href="' + url + '" style="background:#0F172A;color:#fff;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">View your deal portal →</a></p>' +
        '<p style="font-size:13px;color:#6b6b6b;">🔒 This is the same private link issued earlier. It auto-extends every time you visit.</p>' +
        '<hr style="border:none;border-top:1px solid #e5e1da;margin:24px 0;">' +
        '<p style="font-size:13px;color:#6b6b6b;">— Maxwell Delali Midodzi<br>eXp Realty · <a href="tel:7093250545" style="color:#0F172A;">(709) 325-0545</a></p>' +
      '</div>';

    try {
      // Direct insert into approval_queue (bypasses Notify.queue) so we can
      // tag context_data.is_resend = true. The Approvals dedup check at
      // js/extras.js will skip the 24h-block when this flag is present,
      // since a resend is intentional (Maxwell explicitly asked for it).
      const user = await App.getAuthUser();
      const agentId = user?.id || (typeof currentAgent !== 'undefined' && currentAgent ? currentAgent.id : null);
      if (!agentId) { App.toast('Not signed in', 'var(--red)'); return; }
      const safeHtml = btoa(unescape(encodeURIComponent(html)));
      const { error: qErr } = await db.from('approval_queue').insert({
        agent_id: agentId,
        client_name: d.client_name,
        client_email: toEmail,
        approval_type: 'Portal Invite',
        email_subject: subject,
        email_body: plainBody,
        status: 'Pending',
        context_data: { html: safeHtml, cc: ccEmail, is_resend: true }
      });
      if (qErr) throw qErr;
      App.closeModal();
      App.toast('✅ Resend queued in Approvals', 'var(--green)');
      if (typeof Approvals !== 'undefined') setTimeout(() => Approvals.load(), 500);
    } catch (e) {
      console.error('resend portal queue', e);
      App.toast('⚠️ Could not queue — try again', 'var(--red)');
    }
  },

  // ── AUTO "DEAL UPDATED" NOTICE TO THE CLIENT ──────────────────────────────
  // Any pipeline change the buyer would actually care about (a milestone date
  // moving, a condition clearing, the price, the stage) turns into ONE short
  // email queued in Approvals: two or three lines saying what moved, plus the
  // client's existing portal link, which is already showing the new state.
  //
  // Three deliberate limits, so this never becomes nagging:
  //   1. It only points at a portal link that already exists. No token is ever
  //      created, rotated, or resent by this path.
  //   2. If a Deal Update notice for the same deal is still sitting in
  //      Approvals unsent, the new change is MERGED into it instead of adding
  //      a second email.
  //   3. Changes that already have their own dedicated letter (closing
  //      reschedule, deal closed, deal fell through) are skipped here.
  // Nothing sends on its own — Maxwell approves it like every other email.

  // Columns worth telling a client about, in the order they read best.
  // `pair` collapses the mirrored *_deadline column (migration 063) onto the
  // same line, so one deadline move is one bullet, not two.
  _UPDATE_WATCH: [
    { col: 'stage',             label: 'Stage',               kind: 'stage'  },
    { col: 'offer_amount',      label: 'Purchase price',      kind: 'money'  },
    { col: 'acceptance_date',   label: 'Offer acceptance',    kind: 'date'   },
    { col: 'financing_status',  label: 'Financing',           kind: 'condition', ckey: 'financing'  },
    { col: 'inspection_status', label: 'Inspection',          kind: 'condition', ckey: 'inspection' },
    { col: 'deposit_status',    label: 'Deposit',             kind: 'condition', ckey: 'deposit'    },
    { col: 'sale_status',       label: 'Sale of your home',   kind: 'condition', ckey: 'sale'       },
    { col: 'financing_date',    label: 'Financing deadline',  kind: 'date', pair: 'financing_deadline'  },
    { col: 'inspection_date',   label: 'Inspection deadline', kind: 'date', pair: 'inspection_deadline' },
    { col: 'deposit_due_date',  label: 'Deposit due',         kind: 'date'   },
    { col: 'sale_condition_date', label: 'Sale of your home deadline', kind: 'date' },
    { col: 'walkthrough_date',  label: 'Final walkthrough',   kind: 'date'   },
    { col: 'closing_date',      label: 'Closing date',        kind: 'date'   },
    { col: 'deposit_paid',      label: 'Deposit',             kind: 'flag', trueWord: 'received' }
  ],

  // Client-facing words for the internal stage names. 'Closed' and
  // 'Fell Through' are deliberately absent — both already have their own
  // dedicated letter, and this notice must never duplicate one.
  _STAGE_WORDS: {
    'Accepted':       'offer accepted',
    'Conditions':     'in the conditions period',
    'Under Contract': 'under contract',
    'Closing':        'in the closing stage'
  },

  // Compare the row as it was against the update about to be (or just) written.
  // Returns [{ field, text, short }] — `text` is the bullet, `short` is the same
  // news phrased to sit after the colon in a subject line.
  _describeDealChanges(before, updates) {
    if (!before || !updates) return [];
    const norm = (v) => {
      if (v === undefined || v === null || v === '') return null;
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
      if (typeof v === 'number') return v;
      return v;
    };
    const out = [];
    for (const w of Pipeline._UPDATE_WATCH) {
      const col = (w.col in updates) ? w.col : (w.pair && (w.pair in updates)) ? w.pair : null;
      if (!col) continue;
      const to   = norm(updates[col]);
      const from = norm(before[col] !== undefined ? before[col] : before[w.col]);
      if (to === from) continue;

      if (w.kind === 'stage') {
        const word = Pipeline._STAGE_WORDS[to];
        if (!word) continue;                       // Closed / Fell Through have their own letters
        out.push({ field: w.col, text: `Stage: now ${word}`, short: `now ${word}` });

      } else if (w.kind === 'condition') {
        // Only a real answer is news. Clearing a status back to null is Maxwell
        // undoing his own click, not something to email a client about.
        const meta = Pipeline.CONDITIONS[w.ckey] || {};
        if (to === 'cleared') {
          const word = (meta.clearedWord || 'cleared').toLowerCase();
          out.push({ field: w.col, text: `${w.label}: ${word}`, short: `${w.label.toLowerCase()} ${word}` });
        } else if (to === 'blocked') {
          out.push({ field: w.col, text: `${w.label}: still being worked through`,
                     short: `${w.label.toLowerCase()} still being worked through` });
        }

      } else if (w.kind === 'money') {
        if (!to) continue;
        out.push({ field: w.col, text: `${w.label}: now ${App.fmtMoney(to)}`,
                   short: `price now ${App.fmtMoney(to)}` });

      } else if (w.kind === 'flag') {
        if (to !== true) continue;                 // un-ticking a box is a correction
        out.push({ field: w.col, text: `${w.label}: ${w.trueWord}`,
                   short: `${w.label.toLowerCase()} ${w.trueWord}` });

      } else {                                     // date
        if (!to) continue;                         // a cleared date reads as noise
        const verb = from ? 'moved to' : 'set for';
        out.push({ field: w.col, text: `${w.label}: ${verb} ${App.fmtDate(to)}`,
                   short: `${w.label.toLowerCase()} ${verb} ${App.fmtDate(to)}` });
      }
    }
    return out;
  },

  // The notice itself. Short on purpose: what changed, where to look, done.
  _dealUpdateEmail(d, lines, url) {
    const first = (d.client_name || 'there').split(' ')[0];
    const addr  = d.property_address || 'your deal';
    const lead  = lines[0]?.short || (lines[0]?.text || 'an update').replace(/^[^:]+:\s*/, '');
    const subject = lines.length > 1
      ? `Update on ${addr}: ${lead} plus ${lines.length - 1} more`
      : `Update on ${addr}: ${lead}`;
    const agent = (typeof currentAgent !== 'undefined') ? currentAgent : null;

    const body =
      `Hi ${first},\n\n` +
      `A quick update on ${addr}.\n\n` +
      lines.map(l => `• ${l.text}`).join('\n') + `\n\n` +
      `Your portal is already showing this. You can open it any time here:\n${url}\n\n` +
      `Nothing is needed from you on this one. I will let you know if that changes.\n\n` +
      EmailFormat.signaturePlain(agent);

    const html =
      '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#202124;">' +
        '<div style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#5f6368;margin-bottom:4px;">Deal update</div>' +
        '<div style="font-size:17px;font-weight:600;margin-bottom:18px;">' + App.esc(addr) + '</div>' +
        '<p style="margin:0 0 14px;font-size:14px;">Hi ' + App.esc(first) + ',</p>' +
        '<p style="margin:0 0 12px;font-size:14px;">A quick update on this file:</p>' +
        '<ul style="margin:0 0 18px;padding-left:20px;font-size:14px;line-height:1.7;">' +
          lines.map(l => '<li>' + App.esc(l.text) + '</li>').join('') +
        '</ul>' +
        '<p style="text-align:center;margin:22px 0;"><a href="' + url + '" style="background:#0F172A;color:#fff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;font-size:14px;">See where your deal stands →</a></p>' +
        '<p style="margin:0 0 6px;font-size:13px;color:#5f6368;">Your portal is already up to date. It is the same private link as before, no login needed.</p>' +
        '<p style="margin:0;font-size:14px;">Nothing is needed from you on this one. I will let you know if that changes.</p>' +
        EmailFormat.signatureHTML(agent) +
      '</div>';

    return { subject, body, html };
  },

  // Look up the client portal link already issued for this deal. Returns null
  // when there is none (or it expired / was revoked) — in which case no notice
  // goes out, because there would be nothing for the client to click.
  async _clientPortalUrl(dealId) {
    const { data, error } = await db.from('deal_stakeholders')
      .select('token')
      .eq('pipeline_id', dealId)
      .eq('role', 'client')
      .is('revoked_at', null)
      .gt('token_expires', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.token) return null;
    return `${location.origin}/portal.html?t=${data.token}`;
  },

  // The one entry point. Call it right AFTER a successful pipeline write and
  // BEFORE the local record is mutated, passing the same `updates` object that
  // was just saved. Entirely best-effort: a failure here never breaks the save.
  async notifyDealUpdate(dealId, updates) {
    try {
      if (localStorage.getItem('df-deal-update-emails') === 'off') return;
      const d = (Pipeline.all || []).find(x => x.id === dealId);
      if (!d || !d.client_email) return;
      if (['Closed', 'Fell Through'].includes(d.stage) && !updates.stage) return;

      let lines = Pipeline._describeDealChanges(d, updates);
      if (!lines.length) return;

      const url = await Pipeline._clientPortalUrl(dealId);
      if (!url) return;   // no portal link issued yet — nothing to point at

      const user    = await App.getAuthUser();
      const agentId = user?.id || (typeof currentAgent !== 'undefined' && currentAgent ? currentAgent.id : null);
      if (!agentId) return;

      // Merge into the notice still waiting in Approvals, if there is one, so
      // three edits in one sitting stay one email. Newer wording for the same
      // field replaces the older line; the rest are kept in watch-list order.
      const { data: pending } = await db.from('approval_queue')
        .select('id, context_data')
        .eq('agent_id', agentId)
        .eq('related_id', dealId)
        .eq('approval_type', 'Deal Update')
        .eq('status', 'Pending')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (pending?.id) {
        let ctx = {};
        try { ctx = typeof pending.context_data === 'string' ? JSON.parse(pending.context_data) : (pending.context_data || {}); } catch {}
        const prev = Array.isArray(ctx.update_lines) ? ctx.update_lines : [];
        const byField = new Map();
        [...prev, ...lines].forEach(l => byField.set(l.field, l));
        const order = Pipeline._UPDATE_WATCH.map(w => w.col);
        lines = [...byField.values()].sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field));

        const merged = Pipeline._dealUpdateEmail(d, lines, url);
        ctx.html = btoa(unescape(encodeURIComponent(merged.html)));
        ctx.update_lines = lines;
        const { error: upErr } = await db.from('approval_queue').update({
          email_subject: merged.subject,
          email_body:    merged.body,
          context_data:  ctx,
          updated_at:    new Date().toISOString()
        }).eq('id', pending.id);
        if (upErr) { console.warn('[deal update] merge failed:', upErr); return; }
        if (typeof Approvals !== 'undefined' && Approvals.load) Approvals.load();
        App.toast('📝 Added to the update waiting in Approvals', 'var(--accent2)');
        return;
      }

      const mail = Pipeline._dealUpdateEmail(d, lines, url);
      const ok = await Notify.queue(
        'Deal Update', d.client_id, d.client_name, d.client_email,
        mail.subject, mail.body, dealId, mail.html
      );
      if (!ok) return;

      // Stash the bullet list on the queued row so a follow-up change can be
      // merged into it rather than parsed back out of the email body.
      const { data: row } = await db.from('approval_queue')
        .select('id, context_data')
        .eq('agent_id', agentId)
        .eq('related_id', dealId)
        .eq('approval_type', 'Deal Update')
        .eq('status', 'Pending')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (row?.id) {
        let ctx = {};
        try { ctx = typeof row.context_data === 'string' ? JSON.parse(row.context_data) : (row.context_data || {}); } catch {}
        ctx.update_lines = lines;
        await db.from('approval_queue').update({ context_data: ctx }).eq('id', row.id);
      }
      await App.logActivity('DEAL_UPDATE_QUEUED', d.client_name, d.client_email,
        `Client update queued (${lines.map(l => l.text).join('; ')}) on ${d.property_address}`, d.client_id);
    } catch (e) {
      console.warn('[deal update] notice skipped (non-fatal):', e);
    }
  },
  // ── PDF Deal Summary ──────────────────────────────────────────────────────
  exportPdf(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) { App.toast('Deal not found', 'var(--red)'); return; }

    const esc  = s => (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const fmtD = s => s ? new Date(s+'T12:00:00').toLocaleDateString('en-CA',{weekday:'short',month:'short',day:'numeric',year:'numeric'}) : '—';
    const fmtM = n => n ? '$' + Number(n).toLocaleString() : '—';
    const today = new Date().toISOString().slice(0,10);

    const milestones = [
      { label: 'Offer Accepted',       icon: '✅', date: d.acceptance_date  },
      { label: 'Financing Condition',  icon: '🏦', date: d.financing_date   },
      { label: 'Inspection Condition', icon: '🔍', date: d.inspection_date  },
      { label: 'Final Walkthrough',    icon: '🚶', date: d.walkthrough_date },
      { label: 'Closing Day',          icon: '🔑', date: d.closing_date     }
    ];
    const done = milestones.filter(m => m.date && m.date <= today).length;
    const pct  = Math.round(done / milestones.length * 100);

    const msRows = milestones.map(m => {
      const isDone  = m.date && m.date <= today;
      const isToday = m.date === today;
      return `<tr>
        <td style="padding:8px 12px;font-size:13px;">${m.icon} ${m.label}</td>
        <td style="padding:8px 12px;font-size:13px;font-weight:${isDone?700:400};color:${isDone?'#10b981':isToday?'#f59e0b':'#374151'};">${fmtD(m.date)}</td>
        <td style="padding:8px 12px;font-size:12px;color:${isDone?'#10b981':'#9ca3af'};font-weight:700;">${isDone?'✓ Done':'Pending'}</td>
      </tr>`;
    }).join('');

    const agentName = currentAgent?.name || 'Maxwell Delali Midodzi';  // agents.name; there is no full_name
    const agentEmail = currentAgent?.email || '';
    const agentPhone = currentAgent?.phone || '';
    const now = new Date().toLocaleDateString('en-CA',{month:'long',day:'numeric',year:'numeric'});

    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
    <title>Deal Summary — ${esc(d.client_name||'Deal')}</title>
    <style>
      *{box-sizing:border-box;margin:0;padding:0;}
      body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fff;color:#111;padding:32px;}
      .header{display:flex;align-items:center;gap:14px;margin-bottom:28px;padding-bottom:20px;border-bottom:2px solid #5b5bd6;}
      .logo{width:44px;height:44px;background:#5b5bd6;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:900;color:#fff;}
      h1{font-size:22px;font-weight:800;color:#111;}
      .sub{font-size:12px;color:#6b7280;margin-top:2px;}
      .section{margin-bottom:24px;}
      .section-title{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:#6b7280;margin-bottom:10px;}
      .info-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
      .info-box{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px;}
      .info-lbl{font-size:10px;font-weight:700;text-transform:uppercase;color:#9ca3af;margin-bottom:3px;}
      .info-val{font-size:14px;font-weight:700;color:#111;}
      table{width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;}
      th{background:#f3f4f6;padding:9px 12px;text-align:left;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:#6b7280;}
      tr:nth-child(even){background:#fff;}
      .prog-bar{height:8px;background:#e5e7eb;border-radius:8px;overflow:hidden;margin:6px 0;}
      .prog-fill{height:100%;background:#5b5bd6;border-radius:8px;}
      .agent-box{display:flex;align-items:center;gap:14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:14px 16px;}
      .agent-av{width:42px;height:42px;border-radius:50%;background:#5b5bd6;display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;font-weight:800;}
      .footer{margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:11px;color:#9ca3af;text-align:center;}
      @media print{body{padding:20px;}button{display:none;}}
    </style>
    </head><body>
    <div class="header">
      <div class="logo">MD</div>
      <div>
        <h1>${esc(d.client_name||'Deal Summary')}</h1>
        <div class="sub">📍 ${esc(d.property_address||'—')} · Stage: ${esc(d.stage||'—')} · Generated ${now}</div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Deal Overview</div>
      <div class="info-grid">
        <div class="info-box"><div class="info-lbl">Offer Amount</div><div class="info-val">${fmtM(d.offer_amount)}</div></div>
        <div class="info-box"><div class="info-lbl">Stage</div><div class="info-val">${esc(d.stage||'—')}</div></div>
        <div class="info-box"><div class="info-lbl">Deposit Paid</div><div class="info-val">${d.deposit_paid?'Yes':'No'}</div></div>
        <div class="info-box">
          <div class="info-lbl">Progress (${pct}%)</div>
          <div class="prog-bar"><div class="prog-fill" style="width:${pct}%;"></div></div>
          <div style="font-size:11px;color:#6b7280;">${done} of ${milestones.length} milestones</div>
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Milestone Dates</div>
      <table><thead><tr><th>Milestone</th><th>Date</th><th>Status</th></tr></thead><tbody>${msRows}</tbody></table>
    </div>

    <div class="section">
      <div class="section-title">Your Agent</div>
      <div class="agent-box">
        <div class="agent-av">${(agentName||'MA').split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase()}</div>
        <div>
          <div style="font-size:14px;font-weight:700;">${esc(agentName)}</div>
          <div style="font-size:12px;color:#6b7280;">eXp Realty${agentEmail?' · '+esc(agentEmail):''}${agentPhone?' · '+esc(agentPhone):''}</div>
        </div>
      </div>
    </div>

    <div class="footer">Generated by Maxwell DealFlow CRM · Confidential</div>

    <div style="text-align:center;margin-top:20px;">
      <button onclick="window.print()" style="padding:10px 24px;background:#5b5bd6;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer;">🖨️ Print / Save PDF</button>
    </div>
    </body></html>`;

    const w = window.open('', '_blank');
    w.document.write(html);
    w.document.close();
  },

  // ── STAKEHOLDER INVITE FLOW (V2 audit · Phase 1) ─────────────────────
  // Invite a mortgage broker / inspector / lawyer / builder to a deal.
  // Creates a stakeholder row via stakeholder_create RPC, queues a branded
  // invite email in Approvals (Maxwell taps approve to send).
  ROLE_LABELS: {
    mortgage_broker: '🏦 Mortgage Broker',
    inspector:       '🔍 Inspector',
    lawyer:          '⚖️ Lawyer / Notary',
    builder:         '🏗️ Builder',
  },

  async inviteStakeholder(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) return;

    // Pre-load this client's saved contacts so we can pre-fill on role change.
    Pipeline._currentInviteContacts = {};
    if (d.client_id) {
      const { data: contacts } = await db.from('client_contacts')
        .select('role, name, email, phone')
        .eq('client_id', d.client_id);
      (contacts || []).forEach(r => { Pipeline._currentInviteContacts[r.role] = r; });
    }

    const initialRole = 'mortgage_broker';
    const seed = Pipeline._currentInviteContacts[initialRole] || {};
    const known = Object.keys(Pipeline._currentInviteContacts).length;
    const knownNote = known > 0
      ? `<div style="margin-top:8px;font-size:11px;color:var(--accent2);font-style:italic;">💾 ${known} contact${known>1?'s':''} on file — pre-filled when you pick the role.</div>`
      : `<div style="margin-top:8px;font-size:11px;color:var(--text3);font-style:italic;">💡 Tip: save this contact on the client record (Edit Client → Their Stakeholders) so it pre-fills next time.</div>`;

    App.openModal(`
      <div class="modal-title">📨 Invite a stakeholder</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
        Add a broker, inspector, or lawyer to <strong>${App.esc(d.client_name||'this deal')}</strong>.
        They'll get a private portal link by email.
      </div>
      <div class="form-group">
        <label class="form-label">ROLE</label>
        <select class="form-input" id="sh-role" onchange="Pipeline._fillFromContacts()">
          <option value="mortgage_broker">🏦 Mortgage Broker</option>
          <option value="inspector">🔍 Inspector</option>
          <option value="lawyer">⚖️ Lawyer / Notary</option>
          <option value="builder">🏗️ Builder</option>
        </select>
        ${knownNote}
      </div>
      <div class="form-group">
        <label class="form-label">NAME</label>
        <input class="form-input" id="sh-name" placeholder="e.g. Sarah Johnson" value="${App.esc(seed.name||'')}">
      </div>
      <div class="form-group">
        <label class="form-label">EMAIL</label>
        <input class="form-input" id="sh-email" type="email" placeholder="sarah@bank.com" value="${App.esc(seed.email||'')}">
      </div>
      <div class="form-group">
        <label class="form-label">PHONE (OPTIONAL)</label>
        <input class="form-input" id="sh-phone" placeholder="(709) 555-0100" value="${App.esc(seed.phone||'')}">
      </div>
      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="btn btn-primary btn-block" onclick="Pipeline.submitStakeholderInvite('${d.id}')">📨 Send invite</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
      <div id="sh-msg" style="margin-top:10px;font-size:12px;"></div>
    `);
  },

  // Fired when the role <select> changes — pre-fill name/email/phone from the
  // saved client_contacts row for that role (if one exists).
  _fillFromContacts() {
    const role = document.getElementById('sh-role')?.value;
    const c = (Pipeline._currentInviteContacts || {})[role];
    if (!c) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el && !el.value.trim()) el.value = v || ''; };
    // Always overwrite — switching role should pull that role's contact fresh.
    document.getElementById('sh-name').value  = c.name  || '';
    document.getElementById('sh-email').value = c.email || '';
    document.getElementById('sh-phone').value = c.phone || '';
  },

  async submitStakeholderInvite(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) return;
    const role  = document.getElementById('sh-role').value;
    const name  = document.getElementById('sh-name').value.trim();
    const email = document.getElementById('sh-email').value.trim();
    const phone = document.getElementById('sh-phone').value.trim() || null;
    const msg   = document.getElementById('sh-msg');
    if (!name || !email) {
      msg.style.color = 'var(--red)';
      msg.textContent = '⚠️ Name and email required.';
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      msg.style.color = 'var(--red)';
      msg.textContent = '⚠️ That email doesn\'t look right.';
      return;
    }

    // Auto-link client_id if missing (same self-heal as sharePortal)
    if (!d.client_id && d.client_name) {
      const { data: rows } = await db.from('clients')
        .select('id, full_name, email')
        .ilike('full_name', d.client_name).limit(2);
      if (rows && rows.length === 1) {
        d.client_id = rows[0].id;
        await db.from('pipeline').update({ client_id: d.client_id }).eq('id', d.id);
      }
    }

    msg.style.color = 'var(--text2)';
    msg.textContent = 'Creating portal link…';

    const { data, error } = await db.rpc('stakeholder_create', {
      p_pipeline_id: d.id,
      p_client_id:   d.client_id,
      p_agent_id:    currentAgent?.id,
      p_role:        role,
      p_name:        name,
      p_email:       email,
      p_phone:       phone,
      p_notes:       'Invited via Pipeline → Add Stakeholder'
    });
    if (error || !data || !data.ok) {
      msg.style.color = 'var(--red)';
      msg.textContent = (error?.message) || (data?.error) || 'Could not create portal link.';
      return;
    }
    const url = data.portal_url;

    // Queue branded email in Approvals
    const roleLbl = Pipeline.ROLE_LABELS[role] || role;
    const property = d.property_address || 'a deal';
    const subject = `${roleLbl.replace(/^[^\w]+/,'').trim()} portal — ${property}`;
    const body =
`Hi ${name.split(' ')[0]},

Maxwell Delali (eXp Realty) has set up a private portal so you can manage your part of the deal on ${property}.

Open your portal:
   👉 ${url}

You'll see the deal context, your specific tasks, and a "Mark my lane done" button when you're finished. The link is private and expires in 90 days (auto-extends each time you visit).

Any questions, just reply to this email.

— Maxwell Delali Midodzi
REALTOR® · eXp Realty · (709) 325-0545`;

    if (typeof Notify !== 'undefined' && Notify.queue) {
      await Notify.queue(`${roleLbl} portal invite 📨`, d.client_id, name, email,
        subject, body, d.id);
    }

    msg.style.color = 'var(--green)';
    msg.textContent = `✅ Portal link created. Email queued in Approvals — tap Approve to send.`;
    setTimeout(() => { App.closeModal(); Pipeline.load(); }, 1400);
  },

  // ── OFFER ACCEPTED — full handoff workflow ───────────────────────────
  // Single tap that gathers documents + dates + per-stakeholder dispatch,
  // then queues every email Maxwell needs (broker, inspector, lawyer, client
  // congrats) — each branded, each with the right attachments, each with
  // optional CC to the client. All routed through the existing Approval queue
  // so Maxwell still taps Approve before any email ships.
  async markAcceptedFlow(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) return;

    // Fetch saved stakeholder contacts for this deal's client
    const contacts = {};
    if (d.client_id) {
      const { data: rows } = await db.from('client_contacts')
        .select('role, name, email, phone')
        .eq('client_id', d.client_id);
      (rows || []).forEach(r => { contacts[r.role] = r; });
    }

    // Pre-existing deal documents we can re-use
    const { data: existingDocs } = await db.from('deal_documents')
      .select('id, doc_type, file_name, file_path')
      .eq('pipeline_id', dealId);
    const hasOffer = (existingDocs || []).some(x => x.doc_type === 'accepted_offer');
    const hasMLS   = (existingDocs || []).some(x => x.doc_type === 'mls_listing');

    const stakeRow = (role, label, icon, hint) => {
      const c = contacts[role];
      // Nothing on file (a brand-new client, e.g. from a signed APS): type them
      // in here. Used for this deal and saved on the client for the next one.
      // Left empty, the role is skipped as before.
      const who = c
        ? `<div style="font-size:12px;color:var(--text);font-weight:600;">${App.esc(c.name||'')} · ${App.esc(c.email||'')}</div>`
        : `<div style="font-size:10.5px;color:var(--text3);font-style:italic;">None on file. Type them in, or leave empty to skip.</div>`;
      return `
        <div style="padding:10px;border:1px ${c ? 'solid' : 'dashed'} var(--border);border-radius:8px;margin-bottom:8px;background:rgba(15,23,42,0.04);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <div>
              <div style="font-size:11px;font-weight:700;color:var(--accent);">${icon} ${label.toUpperCase()}</div>
              ${who}
            </div>
            <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text2);">
              <input type="checkbox" id="oa-${role}-on" checked> Send
            </label>
          </div>
          ${c ? '' : `
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px;">
            <input class="form-input" id="oa-${role}-new-name"  placeholder="Name"  style="font-size:12px;padding:7px;">
            <input class="form-input" id="oa-${role}-new-email" placeholder="Email" type="email" style="font-size:12px;padding:7px;">
          </div>
          <input class="form-input" id="oa-${role}-new-phone" placeholder="Phone (optional)" style="font-size:12px;padding:7px;margin-bottom:6px;width:100%;">`}
          <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--text2);">
            <label style="display:flex;align-items:center;gap:4px;">
              <input type="radio" name="oa-${role}-mode" value="email"  checked> 📧 Email only
            </label>
            <label style="display:flex;align-items:center;gap:4px;">
              <input type="radio" name="oa-${role}-mode" value="portal"> 🔗 Email + portal link
            </label>
            <label style="display:flex;align-items:center;gap:4px;margin-left:auto;">
              <input type="checkbox" id="oa-${role}-cc"${role === 'lawyer' ? ' checked' : ''}> CC client
            </label>
          </div>
          ${role === 'lawyer' ? `
          <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:var(--text1);font-weight:700;">
            <input type="checkbox" id="oa-lawyer-hold" checked> ⏸ Hold the lawyer until financing is approved
          </label>
          <div style="font-size:10.5px;color:var(--text3);margin-top:2px;line-height:1.45;">
            Their email and portal link wait. They go out when you mark financing approved, and never go if the deal collapses first.
          </div>` : ''}
          ${hint ? `<div style="font-size:10px;color:var(--text3);margin-top:4px;font-style:italic;">${hint}</div>` : ''}
        </div>`;
    };

    App.openModal(`
      <div class="modal-title">✅ Mark Offer Accepted</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
        ${App.esc(d.client_name||'this client')} · ${App.esc(d.property_address||'')}
      </div>

      <!-- Documents -->
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">📑 Documents</div>
      <div style="background:rgba(15,23,42,0.04);border:1px dashed var(--accent);border-radius:8px;padding:10px;margin-bottom:14px;">
        <div style="font-size:11px;color:var(--text2);margin-bottom:6px;">Accepted offer (PDF)</div>
        ${hasOffer
          ? `<div style="font-size:12px;color:var(--green);margin-bottom:8px;">✓ Already uploaded — will be re-used</div>`
          : `<input type="file" id="oa-file-offer" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;margin-bottom:8px;color:var(--text2);">`}
        <div style="font-size:11px;color:var(--text2);margin-bottom:6px;">MLS listing (PDF)</div>
        ${hasMLS
          ? `<div style="font-size:12px;color:var(--green);">✓ Already uploaded — will be re-used</div>`
          : `<input type="file" id="oa-file-mls" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;color:var(--text2);">`}
      </div>

      <!-- Dates -->
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">📅 Key dates</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
        <div>
          <label style="font-size:10px;color:var(--text2);">Acceptance</label>
          <input type="date" id="oa-acc"  class="form-input" value="${(d.acceptance_date||new Date().toISOString().slice(0,10))}" style="font-size:13px;padding:8px;">
        </div>
        <div>
          <label style="font-size:10px;color:var(--text2);">Financing</label>
          <input type="date" id="oa-fin"  class="form-input" value="${d.financing_date||''}" style="font-size:13px;padding:8px;">
        </div>
        <div>
          <label style="font-size:10px;color:var(--text2);">Inspection (or skip)</label>
          <input type="date" id="oa-ins"  class="form-input" value="${d.inspection_date||''}" style="font-size:13px;padding:8px;">
          <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:var(--text3);margin-top:3px;">
            <input type="checkbox" id="oa-ins-skip"${d.inspection_skipped?' checked':''}> Skip inspection
          </label>
        </div>
        <div>
          <label style="font-size:10px;color:var(--text2);">Closing</label>
          <input type="date" id="oa-close" class="form-input" value="${d.closing_date||''}" style="font-size:13px;padding:8px;">
        </div>
      </div>

      <!-- Stakeholders -->
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">👥 Stakeholder dispatch</div>
      ${stakeRow('mortgage_broker','Mortgage Broker','🏦','Receives MLS + accepted offer attached')}
      ${stakeRow('inspector','Inspector','🔍','Receives MLS only — no accepted offer')}
      ${stakeRow('lawyer','Lawyer / Notary','⚖️','Receives MLS + accepted offer attached')}

      <div style="font-size:11px;color:var(--text3);margin-bottom:10px;font-style:italic;">
        Every email queues in Approvals — you tap Approve before any goes out.
      </div>

      <button class="btn btn-primary btn-block" onclick="Pipeline.submitAcceptedFlow('${dealId}')">📨 Queue all emails</button>
      <button class="btn btn-outline btn-block" style="margin-top:6px;" onclick="App.closeModal()">Cancel</button>
      <div id="oa-msg" style="margin-top:10px;font-size:12px;text-align:center;"></div>
    `);
  },

  async submitAcceptedFlow(dealId) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) return;
    const msg = document.getElementById('oa-msg');
    msg.style.color='var(--text2)'; msg.textContent='Working…';

    // 1. Read inputs
    const accDate = document.getElementById('oa-acc').value || null;
    const finDate = document.getElementById('oa-fin').value || null;
    const insDate = document.getElementById('oa-ins').value || null;
    const insSkip = document.getElementById('oa-ins-skip').checked;
    const closeDate = document.getElementById('oa-close').value || null;

    // 2. Upload any new files (if not already in deal_documents)
    const offerFile = document.getElementById('oa-file-offer')?.files?.[0];
    const mlsFile   = document.getElementById('oa-file-mls')?.files?.[0];
    const uploadOne = async (file, docType) => {
      if (!file) return null;
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
      const path = `${currentAgent.id}/${dealId}/${Date.now()}-${safe}`;
      const { error: upErr } = await db.storage.from('deal-docs').upload(path, file);
      if (upErr) { msg.style.color='var(--red)'; msg.textContent='⚠️ Upload failed: '+upErr.message; throw upErr; }
      const visible = Pipeline.DOC_VISIBILITY[docType];
      await db.from('deal_documents').insert({
        pipeline_id: dealId, agent_id: currentAgent.id, doc_type: docType,
        file_path: path, file_name: file.name, file_size_bytes: file.size,
        visible_to_roles: visible
      });
      return { name: file.name, path, file };
    };
    try {
      await uploadOne(offerFile, 'accepted_offer');
      await uploadOne(mlsFile,   'mls_listing');
    } catch (e) { return; /* error already shown */ }

    // 3. Re-fetch all current deal_documents (so we have latest list w/ paths)
    const { data: docs } = await db.from('deal_documents')
      .select('id, doc_type, file_name, file_path')
      .eq('pipeline_id', dealId);
    const offerDoc = (docs || []).find(x => x.doc_type === 'accepted_offer');
    const mlsDoc   = (docs || []).find(x => x.doc_type === 'mls_listing');

    // 4. Update pipeline (stage + dates)
    await db.from('pipeline').update({
      stage: 'Accepted',
      acceptance_date: accDate,
      financing_date:  finDate,
      inspection_date: insSkip ? null : insDate,
      // Mirror into *_deadline so daily-automation reminders + stakeholder portals see them
      financing_deadline:  finDate,
      inspection_deadline: insSkip ? null : insDate,
      inspection_skipped: insSkip,
      closing_date: closeDate,
      updated_at: new Date().toISOString()
    }).eq('id', dealId);

    // 5. Helper — base64-encode a stored file so it can ride as Gmail attachment
    const encodeForAttachment = async (storagePath, fileName) => {
      const { data, error } = await db.storage.from('deal-docs').download(storagePath);
      if (error || !data) return null;
      const buf = await data.arrayBuffer();
      // base64 (chunked to avoid stack overflow on large files)
      const bytes = new Uint8Array(buf);
      let bin = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
      }
      const base64 = btoa(bin);
      const mime = fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf'
                : fileName.toLowerCase().match(/\.(jpg|jpeg)$/) ? 'image/jpeg'
                : fileName.toLowerCase().endsWith('.png') ? 'image/png'
                : fileName.toLowerCase().endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : 'application/octet-stream';
      return { filename: fileName, mime_type: mime, data: base64 };
    };

    const offerAtt = offerDoc ? await encodeForAttachment(offerDoc.file_path, offerDoc.file_name) : null;
    const mlsAtt   = mlsDoc   ? await encodeForAttachment(mlsDoc.file_path,   mlsDoc.file_name)   : null;

    // 6. Helper — for each stakeholder, optionally create portal token + return URL
    const portalize = async (role, contact) => {
      const { data, error } = await db.rpc('stakeholder_create', {
        p_pipeline_id: dealId, p_client_id: d.client_id,
        p_agent_id: currentAgent.id, p_role: role,
        p_name: contact.name, p_email: contact.email, p_phone: contact.phone || null,
        p_notes: 'Auto-invited from Offer Accepted workflow'
      });
      if (error || !data?.ok) return null;
      return data.portal_url;
    };

    // 7. Pull saved contacts for this client
    const { data: contacts } = await db.from('client_contacts')
      .select('role, name, email, phone').eq('client_id', d.client_id || '00000000-0000-0000-0000-000000000000');
    const byRole = {};
    (contacts || []).forEach(r => { byRole[r.role] = r; });

    // Updated deal object for templates (with new dates)
    const dealForTemplate = { ...d,
      acceptance_date: accDate, financing_date: finDate,
      inspection_date: insSkip ? null : insDate, inspection_skipped: insSkip,
      closing_date: closeDate
    };
    const clientForTemplate = typeof CoBuyer !== 'undefined'
      ? await CoBuyer.attach({ full_name: d.client_name, email: d.client_email }, d.client_id)
      : { full_name: d.client_name, email: d.client_email };
    const agent = currentAgent;

    let queued = 0;

    // 8. Per-stakeholder dispatch
    for (const role of ['mortgage_broker','inspector','lawyer']) {
      let contact = byRole[role];
      if (!contact) {
        // Typed into the window because none was on file: use it, and save it on the client
        const nv = k => document.getElementById(`oa-${role}-new-${k}`)?.value.trim() || '';
        if (!nv('name') || !nv('email')) continue;
        contact = { role, name: nv('name'), email: nv('email'), phone: nv('phone') || null };
        if (d.client_id) {
          const { error: cErr } = await db.from('client_contacts').upsert({
            client_id: d.client_id, agent_id: currentAgent.id, role,
            name: contact.name, email: contact.email, phone: contact.phone,
            updated_at: new Date().toISOString()
          }, { onConflict: 'client_id,role' });
          if (cErr) console.warn('[submitAcceptedFlow] contact not saved:', cErr.message);
        }
      }
      const enabledEl = document.getElementById(`oa-${role}-on`);
      if (enabledEl && !enabledEl.checked) continue;
      if (role === 'lawyer' && document.getElementById('oa-lawyer-hold')?.checked) {
        await Pipeline.holdLawyerEmail({
          dealId, clientId: d.client_id || null,
          clientName: d.client_name, clientEmail: d.client_email,
          ccClient: !!document.getElementById(`oa-${role}-cc`)?.checked,
          name: contact.name, email: contact.email, phone: contact.phone || null,
          wantPortal: document.querySelector(`input[name="oa-${role}-mode"]:checked`)?.value === 'portal',
          client: clientForTemplate, deal: dealForTemplate,
          attachments: [offerAtt, mlsAtt].filter(Boolean)
        });
        continue;
      }
      const modeEl = document.querySelector(`input[name="oa-${role}-mode"]:checked`);
      const isPortal = modeEl?.value === 'portal';
      const ccClient = document.getElementById(`oa-${role}-cc`)?.checked;

      let portalUrl = null;
      if (isPortal) portalUrl = await portalize(role, contact);

      // Per-role: which attachments
      let attachments = [];
      if (role === 'inspector') {
        if (mlsAtt) attachments.push(mlsAtt);   // MLS only
      } else {
        if (offerAtt) attachments.push(offerAtt);
        if (mlsAtt)   attachments.push(mlsAtt);
      }

      // Per-role template
      const buildTmpl = (pUrl) => role === 'mortgage_broker'
        ? Notify.templates.offer_accepted_broker(contact.name, clientForTemplate, dealForTemplate, agent, pUrl)
        : role === 'inspector'
        ? Notify.templates.offer_accepted_inspector(contact.name, clientForTemplate, dealForTemplate, agent, pUrl)
        : Notify.templates.offer_accepted_lawyer(contact.name, clientForTemplate, dealForTemplate, agent, pUrl);
      const tmpl = buildTmpl(portalUrl);

      if (ccClient && d.client_email && portalUrl) {
        // Client is CC'd AND this email carries the stakeholder's PRIVATE portal
        // link. Split it so the client's copy has the link stripped (same fix as
        // confirmAcceptance) — the client never reaches the stakeholder's portal.
        await Notify.queue(
          `Offer accepted → ${role.replace('_',' ')} 📨`,
          d.client_id, contact.name, contact.email,
          tmpl.subject, tmpl.body, dealId,
          null, null, null, attachments
        );
        const clientCopy = buildTmpl('');
        await Notify.queue(
          `Offer accepted → ${role.replace('_',' ')} (client copy) 📨`,
          d.client_id, contact.name, d.client_email,
          clientCopy.subject, clientCopy.body, dealId,
          null, null, typeof CoBuyer !== 'undefined' ? CoBuyer.cc(null, clientForTemplate) : null, attachments
        );
        queued += 2;
      } else {
        let ccEmail = (ccClient && d.client_email) ? d.client_email : null;
        if (ccEmail && typeof CoBuyer !== 'undefined') ccEmail = CoBuyer.cc(ccEmail, clientForTemplate);
        await Notify.queue(
          `Offer accepted → ${role.replace('_',' ')} 📨`,
          d.client_id, contact.name, contact.email,
          tmpl.subject, tmpl.body, dealId,
          null, null, ccEmail, attachments
        );
        queued++;
      }
    }

    // 9. Client congratulations email — separate, no attachments, with portal link
    let clientPortalUrl = null;
    if (d.client_id && d.client_email) {
      const { data } = await db.rpc('stakeholder_create', {
        p_pipeline_id: dealId, p_client_id: d.client_id, p_agent_id: currentAgent.id,
        p_role: 'client', p_name: d.client_name, p_email: d.client_email,
        p_phone: null, p_notes: 'Auto-invited from Offer Accepted workflow'
      });
      if (data?.ok) clientPortalUrl = data.portal_url;
    }
    // New builds: the buyers' congratulations (with their selections) already
    // came from New Builds (selections.js), so no second one from here.
    if (d.client_email && d.deal_type !== 'new_build') {
      const t = Notify.templates.offer_accepted_client(clientForTemplate, dealForTemplate, agent, clientPortalUrl || '');
      await Notify.queue(
        'Offer accepted → client 🎉',
        d.client_id, d.client_name, d.client_email,
        t.subject, t.body, dealId
      );
      queued++;
    }

    msg.style.color='var(--green)';
    msg.textContent=`✅ ${queued} email${queued===1?'':'s'} queued in Approvals — tap Approve to send.`;
    setTimeout(() => { App.closeModal(); Pipeline.load(); }, 1600);
  },

  // ── DEAL DOCUMENTS (V2 Phase 2.A) ────────────────────────────────────
  // Default role visibility per doc type. Inspectors don't see the
  // accepted offer — they only need the MLS listing.
  DOC_VISIBILITY: {
    accepted_offer: ['client','mortgage_broker','lawyer','builder'],          // NOT inspector
    mls_listing:    ['client','mortgage_broker','inspector','lawyer','builder'],
    // Signed amendments carry price and terms — same audience as the offer.
    amendment:      ['client','mortgage_broker','lawyer','builder'],          // NOT inspector
    other:          ['client','mortgage_broker','inspector','lawyer','builder'],
  },
  DOC_TYPE_LABELS: {
    accepted_offer: '📄 Accepted Offer',
    mls_listing:    '🏠 MLS Listing',
    amendment:      '📜 Signed Amendment',
    other:          '📎 Other Document',
    welcome_home:   '🏡 Welcome Home',
  },

  // presetType preselects the document type — used by the Amendments modal so
  // "Attach signed amendment" lands on the right type without a second choice.
  async openDocs(dealId, presetType) {
    const d = (Pipeline.all || []).find(x => x.id === dealId);
    if (!d) return;
    const { data: docs } = await db.from('deal_documents')
      .select('id, doc_type, file_name, file_size_bytes, created_at, visible_to_roles')
      .eq('pipeline_id', dealId)
      .order('created_at', { ascending: false });

    const docList = (docs || []).map(doc => {
      const sizeKB = doc.file_size_bytes ? Math.round(doc.file_size_bytes / 1024) : 0;
      const visibleRoleIcons = (doc.visible_to_roles || []).map(r => {
        if (r === 'inspector') return '🔍';
        if (r === 'mortgage_broker') return '🏦';
        if (r === 'lawyer') return '⚖️';
        if (r === 'builder') return '🏗️';
        if (r === 'client') return '👤';
        return r;
      }).join(' ');
      const dt = Pipeline.DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type;
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:var(--surface);border:1px solid var(--border);border-radius:8px;margin-bottom:6px;">
        <div style="flex:1;min-width:0;">
          <div style="font-size:12px;font-weight:700;color:var(--text);">${dt}</div>
          <div style="font-size:11px;color:var(--text2);">${App.esc(doc.file_name||'')} · ${sizeKB} KB</div>
          <div style="font-size:10px;color:var(--accent2);margin-top:2px;">Allowed roles: ${visibleRoleIcons}</div>
          <div data-share="${doc.id}"></div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="btn btn-outline btn-sm" style="font-size:11px;padding:3px 8px;" onclick="Pipeline.viewDoc('${doc.id}')">👁 Open</button>
          <button class="btn btn-outline btn-sm" style="border-color:var(--red);color:var(--red);font-size:11px;padding:3px 8px;" onclick="Pipeline.deleteDoc('${doc.id}','${dealId}')">🗑</button>
        </div>
      </div>`;
    }).join('');

    App.openModal(`
      <div class="modal-title">📄 Deal Documents</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">
        Upload to <strong>${App.esc(d.client_name||'this deal')}</strong>. A document is on nobody's link until you turn it on.
      </div>

      <div style="background:rgba(15,23,42,0.06);border:1px dashed var(--accent);border-radius:10px;padding:12px;margin-bottom:14px;">
        <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Add a document</div>
        <div class="form-group" style="margin-bottom:8px;">
          <label class="form-label" style="font-size:11px;">DOCUMENT TYPE</label>
          <select class="form-input" id="dd-type" onchange="Pipeline._refreshDocVisibilityHint()">
            <option value="accepted_offer" ${presetType === 'accepted_offer' ? 'selected' : ''}>📄 Accepted Offer (broker + lawyer only — not inspector)</option>
            <option value="mls_listing" ${presetType === 'mls_listing' ? 'selected' : ''}>🏠 MLS Listing (everyone)</option>
            <option value="amendment" ${presetType === 'amendment' ? 'selected' : ''}>📜 Signed Amendment (broker + lawyer only — not inspector)</option>
            <option value="other" ${presetType === 'other' ? 'selected' : ''}>📎 Other Document (everyone)</option>
          </select>
          <div id="dd-vis-hint" style="font-size:10px;color:var(--accent2);margin-top:4px;"></div>
        </div>
        <input type="file" id="dd-file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" style="font-size:13px;margin-bottom:8px;color:var(--text2);">
        <button class="btn btn-primary btn-block" onclick="Pipeline.uploadDoc('${dealId}')">📤 Upload</button>
        <div id="dd-msg" style="margin-top:8px;font-size:12px;text-align:center;"></div>
      </div>

      <div style="font-size:11px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">
        UPLOADED (${docs?.length || 0})
      </div>
      ${docList || '<div style="text-align:center;padding:20px;color:var(--text3);font-size:12px;">No documents yet</div>'}

      <div id="dealfile-extra"></div>
      <button class="btn btn-outline btn-block" style="margin-top:12px;" onclick="App.closeModal()">Done</button>
    `);
    setTimeout(() => Pipeline._refreshDocVisibilityHint(), 50);
    if (typeof DealFile !== 'undefined') DealFile.mount(dealId);
  },

  _refreshDocVisibilityHint() {
    const sel = document.getElementById('dd-type');
    const hint = document.getElementById('dd-vis-hint');
    if (!sel || !hint) return;
    const roles = Pipeline.DOC_VISIBILITY[sel.value] || [];
    const labels = roles.map(r => {
      if (r === 'inspector')       return '🔍 Inspector';
      if (r === 'mortgage_broker') return '🏦 Broker';
      if (r === 'lawyer')          return '⚖️ Lawyer';
      if (r === 'builder')         return '🏗️ Builder';
      if (r === 'client')          return '👤 Client';
      return r;
    });
    hint.textContent = 'If you turn it on: ' + labels.join(' · ');
  },

  async uploadDoc(dealId) {
    const fileInput = document.getElementById('dd-file');
    const docType   = document.getElementById('dd-type').value;
    const msg       = document.getElementById('dd-msg');
    const file      = fileInput?.files?.[0];
    if (!file) { msg.style.color='var(--red)'; msg.textContent='⚠️ Pick a file first'; return; }
    if (file.size > 25 * 1024 * 1024) { msg.style.color='var(--red)'; msg.textContent='⚠️ File too large (max 25 MB)'; return; }

    msg.style.color = 'var(--text2)';
    msg.textContent = 'Uploading…';

    // Path: <agent_id>/<pipeline_id>/<timestamp>-<filename>
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${currentAgent.id}/${dealId}/${Date.now()}-${safe}`;
    const { error: upErr } = await db.storage.from('deal-docs').upload(path, file, {
      cacheControl: '3600', upsert: false,
    });
    if (upErr) { msg.style.color='var(--red)'; msg.textContent='⚠️ ' + upErr.message; return; }

    const visible = Pipeline.DOC_VISIBILITY[docType] || ['client','mortgage_broker','lawyer','builder'];
    const { error: dbErr } = await db.from('deal_documents').insert({
      pipeline_id: dealId,
      agent_id: currentAgent.id,
      doc_type: docType,
      file_path: path,
      file_name: file.name,
      file_size_bytes: file.size,
      visible_to_roles: visible,
    });
    if (dbErr) { msg.style.color='var(--red)'; msg.textContent='⚠️ ' + dbErr.message; return; }

    msg.style.color = 'var(--green)';
    msg.textContent = '✅ Uploaded. Only you can see it until you turn it on.';
    setTimeout(() => Pipeline.openDocs(dealId), 800);  // re-render the modal
  },

  async deleteDoc(docId, dealId) {
    if (!confirm('Delete this document?\n\nIt will be removed from all stakeholder portals.')) return;
    // Look up file_path first so we can clean up storage too
    const { data: doc } = await db.from('deal_documents').select('file_path').eq('id', docId).single();
    if (doc?.file_path) {
      await db.storage.from('deal-docs').remove([doc.file_path]);
    }
    await db.from('deal_documents').delete().eq('id', docId);
    Pipeline.openDocs(dealId);  // re-render
  },

  // Open a deal document via a short-lived signed URL (mirrors ClientDocs.download).
  // Works whether the deal-docs bucket is public or private — after migration 065
  // flips it private, this becomes the ONLY way to open a deal file.
  async viewDoc(docId) {
    const { data: doc, error } = await db.from('deal_documents')
      .select('file_path').eq('id', docId).single();
    if (error || !doc?.file_path) { App.toast('⚠️ Could not open file', 'var(--red)'); return; }
    const { data, error: sErr } = await db.storage.from('deal-docs').createSignedUrl(doc.file_path, 300);
    if (sErr || !data?.signedUrl) { App.toast('⚠️ Could not open file', 'var(--red)'); return; }
    window.open(data.signedUrl, '_blank');
  },

  // ══════════════════════════════════════════════════════════════════════
  // LAWYER HELD UNTIL FINANCING IS APPROVED
  // ══════════════════════════════════════════════════════════════════════
  // A buyer can hold a pre-approval and still have financing fail on the
  // actual property. Engaging the lawyer the day the offer is accepted means
  // that when financing falls over, the lawyer has opened a file, possibly
  // billed for it, and has to be told to stop. So the lawyer's acceptance
  // email is parked as a 'Held' row in approval_queue and only goes when
  // financing is marked approved (or waived). If the deal collapses first, it
  // is cancelled and the lawyer never hears a thing.
  //
  // What is stored is the INTENT, not just a rendered email: the letter quotes
  // the closing and financing dates, and those move. releaseHeld rebuilds it
  // from the deal as it stands on the day it is released.

  async holdLawyerEmail(o) {
    const base = {
      role: 'lawyer', name: o.name, email: o.email, phone: o.phone || null,
      want_portal: !!o.wantPortal, client_id: o.clientId || null,
      client: {
        full_name: o.client?.full_name || o.clientName || '',
        email:     o.client?.email || o.clientEmail || '',
        phone:     o.client?.phone || '',
        co_buyer:  o.client?.co_buyer || null   // kept in the hold, so the released email still names both
      },
      deal: o.deal || {}, held_at: new Date().toISOString()
    };
    const ccList = (o.ccClient && o.clientEmail && typeof CoBuyer !== 'undefined') ? CoBuyer.cc(o.clientEmail, base.client) : o.clientEmail;
    const t = Notify.templates.offer_accepted_lawyer(o.name, base.client, base.deal, currentAgent, '');
    const type = 'Offer accepted → lawyer 📨';
    // The same split the live send uses: when the client is copied AND a portal
    // link is involved, the client's copy must not carry the lawyer's link.
    const split = !!(o.ccClient && o.clientEmail && o.wantPortal);
    let n = 0;
    if (await Notify.queue(type, o.clientId, o.name, o.email, t.subject, t.body, o.dealId,
        null, null, (!split && o.ccClient && o.clientEmail) ? ccList : null,
        o.attachments?.length ? o.attachments : null, null, { held: base })) n++;
    if (split && await Notify.queue(`${type} (client copy)`, o.clientId, o.name, o.clientEmail,
        t.subject, t.body, o.dealId, null, null, typeof CoBuyer !== 'undefined' ? CoBuyer.cc(null, base.client) : null,
        o.attachments?.length ? o.attachments : null, null, { held: { ...base, is_client_copy: true } })) n++;
    await App.logActivity('LAWYER_HELD', base.client.full_name, base.client.email,
      `Lawyer email to ${o.name} held until financing is approved`, o.clientId || null);
    return n;
  },

  async _heldFor(dealId) {
    const { data } = await db.from('approval_queue')
      .select('id, related_id, context_data').eq('related_id', dealId).eq('status', 'Held');
    return data || [];
  },

  _heldLawyerRow(dealId) {
    const held = (Pipeline._heldByDeal || {})[dealId] || [];
    const h = held.find(x => !x.context_data?.held?.is_client_copy);
    if (!h) return '';
    return `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;padding:3px 0;">
      <span style="color:var(--text);"><strong>${Pipeline.ROLE_LABELS.lawyer}</strong> · ${App.esc(h.context_data?.held?.name || '')}</span>
      <span style="display:flex;align-items:center;gap:8px;">
        <span style="color:var(--yellow);font-weight:700;">⏸ Held until financing</span>
        <button class="btn btn-outline btn-sm" style="font-size:10px;padding:2px 8px;" onclick="Pipeline.sendHeldEarly('${dealId}')">Send now</button>
      </span>
    </div>`;
  },

  // Send the held lawyer email before financing is approved. Maxwell's call:
  // some files need the lawyer engaged early. The email says financing is still
  // in progress, and approving financing later offers the lawyer an update.
  async sendHeldEarly(dealId) {
    const held = await Pipeline._heldFor(dealId);
    if (!held.length) { App.toast('Nothing is held on this deal any more'); return; }
    const lawyer = held.find(h => !h.context_data?.held?.is_client_copy)?.context_data?.held || {};
    const d = (Pipeline.all || []).find(x => x.id === dealId) || {};
    App.openModal(`
      <div class="modal-title">⚖️ Send the lawyer email now?</div>
      <div style="font-size:12.5px;color:var(--text2);margin-bottom:12px;">${App.esc(d.client_name || '')} · ${App.esc(d.property_address || '')}</div>
      <div style="border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.55;">
        <strong>${App.esc(lawyer.name || 'Lawyer')}</strong> · ${App.esc(lawyer.email || '')}<br>
        It goes out with today's dates and says financing is still in progress${d.financing_date ? ` (deadline ${App.esc(App.fmtDate(d.financing_date))})` : ''}.
        When you mark financing approved, you will be offered a short update to send them.
      </div>
      <button class="btn btn-green btn-block" style="padding:13px;font-size:15px;" onclick="App.closeModal();Pipeline.releaseHeld('${dealId}','send',{early:true}).then(n=>{if(n)App.toast('✅ Lawyer email sent');Pipeline.render(Pipeline.all);})">Send it now</button>
      <button class="btn btn-outline btn-block" style="margin-top:8px;" onclick="App.closeModal();Pipeline.releaseHeld('${dealId}','review',{early:true}).then(n=>{if(n)App.toast('📬 Lawyer email is in Approvals');Pipeline.render(Pipeline.all);})">Let me review it in Approvals first</button>
      <button class="btn btn-outline btn-block" style="margin-top:8px;" onclick="App.closeModal()">Keep holding it</button>
    `);
  },

  // A lawyer email that went out before financing (sendHeldEarly). Found when
  // financing is approved, so the lawyer can be told.
  async _earlyLawyerFor(dealId) {
    const { data } = await db.from('approval_queue')
      .select('id, context_data').eq('related_id', dealId).eq('status', 'Approved')
      .not('context_data->>released_early', 'is', null);
    return (data || []).find(h => !h.context_data?.held?.is_client_copy && !h.context_data?.financing_update_queued) || null;
  },

  _askLawyerUpdate(id, early) {
    const lawyer = early.context_data?.held || {};
    App.openModal(`
      <div class="modal-title">🏦 Financing approved</div>
      <div style="border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.55;">
        You sent <strong>${App.esc(lawyer.name || 'the lawyer')}</strong> the file before financing was approved.
        Send them a short update that financing is now approved?
      </div>
      <button class="btn btn-green btn-block" style="padding:13px;font-size:15px;" onclick="App.closeModal();Pipeline.confirmCondition('${id}','financing',{heldChecked:true,updateChecked:true,lawyerUpdate:true})">✅ Approve and put the update in Approvals</button>
      <button class="btn btn-outline btn-block" style="margin-top:8px;" onclick="App.closeModal();Pipeline.confirmCondition('${id}','financing',{heldChecked:true,updateChecked:true})">Approve, no update</button>
      <button class="btn btn-outline btn-block" style="margin-top:8px;" onclick="App.closeModal()">Cancel</button>
    `);
  },

  async queueLawyerFinancingUpdate(id) {
    const early = await Pipeline._earlyLawyerFor(id);
    if (!early) return false;
    const m = early.context_data?.held || {};
    const d = (Pipeline.all || []).find(x => x.id === id) || {};
    const first = (m.name || '').split(' ')[0] || 'there';
    const buyer = d.client_name || m.client?.full_name || 'my buyer';
    const subject = `Financing approved: ${d.property_address || ''}`;
    const body = `Hi ${first},\n\nA quick update on ${buyer}'s purchase of ${d.property_address || 'the property'}: financing has now been approved.\n\nClosing is still set for ${d.closing_date ? App.fmtDate(d.closing_date) : 'the date in the file'}. Please let me know if you need anything else from me.\n\n${EmailFormat.signaturePlain(currentAgent)}`;
    const ok = await Notify.queue('Financing approved → lawyer 📨', d.client_id || null, m.name || 'Lawyer', m.email, subject, body, id);
    if (ok) {
      await db.from('approval_queue').update({ context_data: { ...early.context_data, financing_update_queued: new Date().toISOString() } }).eq('id', early.id);
    }
    return !!ok;
  },

  _askReleaseHeld(id, held) {
    const d = (Pipeline.all || []).find(x => x.id === id) || {};
    const lawyer = held.find(h => !h.context_data?.held?.is_client_copy)?.context_data?.held || {};
    const copy = held.some(h => h.context_data?.held?.is_client_copy);
    App.openModal(`
      <div class="modal-title">🏦 Financing approved</div>
      <div style="font-size:12.5px;color:var(--text2);margin-bottom:12px;">${App.esc(d.client_name || '')} · ${App.esc(d.property_address || '')}</div>
      <div style="border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.55;">
        The lawyer email was held until now.
        <div style="margin-top:6px;"><strong>⚖️ ${App.esc(lawyer.name || 'Lawyer')}</strong> · ${App.esc(lawyer.email || '')}${copy ? ' <span style="color:var(--text2);">(plus the client’s copy)</span>' : ''}</div>
        ${lawyer.want_portal ? '<div style="font-size:11.5px;color:var(--text2);margin-top:4px;">Their portal link is created now and goes in the email.</div>' : ''}
      </div>
      <button class="btn btn-green btn-block" style="padding:13px;font-size:15px;"
        onclick="App.closeModal();Pipeline.confirmCondition('${id}','financing',{heldChecked:true,release:'send'})">✅ Approve and send it now</button>
      <button class="btn btn-outline btn-block" style="margin-top:8px;"
        onclick="App.closeModal();Pipeline.confirmCondition('${id}','financing',{heldChecked:true,release:'review'})">Approve, I will review the email first</button>
      <button class="btn btn-outline btn-block" style="margin-top:8px;" onclick="App.closeModal()">Cancel</button>
    `);
  },

  // Rebuilds each held email from the deal as it stands today, creates the
  // lawyer's portal link if one was wanted, and moves it into Approvals. With
  // mode 'send' it goes straight out: his tap on "Approve and send" IS the
  // approval, made with the recipient named in front of him.
  async releaseHeld(dealId, mode = 'review', opts = {}) {
    const held = await Pipeline._heldFor(dealId);
    if (!held.length) return 0;
    const rec = (Pipeline.all || []).find(x => x.id === dealId) || {};
    const now = new Date().toISOString();
    let portalUrl = '';
    const lawyerMeta = held.find(h => !h.context_data?.held?.is_client_copy)?.context_data?.held;
    if (lawyerMeta?.want_portal && lawyerMeta.client_id) {
      const { data } = await db.rpc('stakeholder_create', {
        p_pipeline_id: dealId, p_client_id: lawyerMeta.client_id,
        p_agent_id: currentAgent.id, p_role: 'lawyer',
        p_name: lawyerMeta.name, p_email: lawyerMeta.email, p_phone: lawyerMeta.phone || null,
        p_notes: 'Invited when financing was approved'
      });
      if (data?.ok) portalUrl = data.portal_url;
    }
    let released = 0;
    for (const h of held) {
      const meta = h.context_data?.held || {};
      const deal = { ...(meta.deal || {}), ...(opts.early ? { _early_release: true } : { _released_after_financing: true }) };
      ['financing_date','financing_deadline','closing_date','inspection_date','walkthrough_date','acceptance_date']
        .forEach(k => { if (rec[k]) deal[k] = rec[k]; });
      const t = Notify.templates.offer_accepted_lawyer(meta.name, meta.client || {}, deal, currentAgent,
        meta.is_client_copy ? '' : portalUrl);
      const subject = Notify.deDash(t.subject);
      const body    = Notify.tidyBody(Notify.deDash(t.body));
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${EmailFormat.styles()}</style></head><body>${EmailFormat.bodyHTML(body)}</body></html>`;
      const ctx = { ...(h.context_data || {}), html: btoa(unescape(encodeURIComponent(html))), released_from_hold: now, ...(opts.early ? { released_early: now } : {}) };
      const { error } = await db.from('approval_queue').update({
        status: 'Pending', email_subject: subject, email_body: body, context_data: ctx, updated_at: now
      }).eq('id', h.id);
      if (error) { console.error('[releaseHeld]', error); continue; }
      released++;
      if (mode === 'send' && typeof Approvals !== 'undefined') await Approvals.approve(h.id);
    }
    if (Pipeline._heldByDeal) Pipeline._heldByDeal[dealId] = [];
    if (released) {
      await App.logActivity('LAWYER_RELEASED', rec.client_name, rec.client_email,
        `${opts.early ? 'Before financing' : 'Financing approved'}; lawyer email to ${lawyerMeta?.name || 'the lawyer'} ${mode === 'send' ? 'sent' : 'moved to Approvals'}`,
        rec.client_id || null);
      if (typeof Notify !== 'undefined') Notify.updateBadge?.();
    }
    return released;
  },

  // The deal died before financing. The held email is retired, never sent, and
  // the attachment copies staged for it are removed rather than left behind.
  async cancelHeld(dealId) {
    const held = await Pipeline._heldFor(dealId);
    if (!held.length) return 0;
    const paths = [];
    held.forEach(h => (h.context_data?.attachments || []).forEach(a => { if (a?.path) paths.push(a.path); }));
    if (paths.length) await db.storage.from('email-attachments').remove(paths).catch(() => {});
    await db.from('approval_queue').update({ status: 'Cancelled', updated_at: new Date().toISOString() })
      .in('id', held.map(h => h.id));
    const rec = (Pipeline.all || []).find(x => x.id === dealId) || {};
    const name = held.find(h => !h.context_data?.held?.is_client_copy)?.context_data?.held?.name;
    await App.logActivity('LAWYER_HOLD_CANCELLED', rec.client_name, rec.client_email,
      `Deal collapsed before financing; held lawyer email${name ? ' to ' + name : ''} cancelled, never sent`,
      rec.client_id || null);
    if (Pipeline._heldByDeal) Pipeline._heldByDeal[dealId] = [];
    return held.length;
  },

  // ══════════════════════════════════════════════════════════════════════
  // THE ONE-TAP QUESTION
  // ══════════════════════════════════════════════════════════════════════
  // Opened from a phone alert (?decide=financing&deal=…) or anywhere else.
  // Three answers, nothing else on screen. iPhone web alerts cannot carry
  // their own buttons (Safari shows only "View"), so the alert opens straight
  // onto this card instead: one tap to open, one tap to answer.
  async decide(id, key = 'financing') {
    const meta0 = Pipeline.CONDITIONS[key];
    if (!meta0) return;
    let d = (Pipeline.all || []).find(x => x.id === id);
    if (!d) { await Pipeline.load(); d = (Pipeline.all || []).find(x => x.id === id); }
    if (!d) { App.toast('⚠️ That deal is no longer on your pipeline'); return; }
    if (['Closed','Fell Through'].includes(d.stage)) { App.toast(`This deal is already ${d.stage.toLowerCase()}`); return; }
    const isSell = (d.deal_side || 'buy') === 'sell';
    const meta = (isSell && meta0.sellQuestion)
      ? { ...meta0, question: meta0.sellQuestion, yesLabel: meta0.sellYesLabel || meta0.yesLabel } : meta0;
    if (Pipeline.conditionState(d, key) === 'cleared') {
      App.toast(`✅ ${meta.label} is already ${meta.clearedWord.toLowerCase()}`); return;
    }
    const held = key === 'financing' ? await Pipeline._heldFor(id) : [];
    const lawyer = held.find(h => !h.context_data?.held?.is_client_copy)?.context_data?.held;
    App.openModal(`
      <div style="text-align:center;padding:4px 2px 0;">
        <div style="font-size:42px;line-height:1;">${meta.icon}</div>
        <div style="font-size:12.5px;color:var(--text2);margin-top:9px;">${App.esc(d.client_name || '')} · ${App.esc(d.property_address || '')}</div>
        <div style="font-size:22px;font-weight:800;margin:10px 0 4px;line-height:1.3;">${meta.question}</div>
        ${d[meta.dateCol] ? `<div style="font-size:12.5px;color:var(--text2);">Deadline ${App.fmtDate(d[meta.dateCol])}</div>` : ''}
      </div>
      ${lawyer ? `<div style="margin-top:12px;padding:9px 12px;border:1px solid var(--yellow);border-radius:9px;font-size:12.5px;line-height:1.5;">⚖️ The lawyer email to <strong>${App.esc(lawyer.name || '')}</strong> is waiting on this answer.</div>` : ''}
      <button class="btn btn-green btn-block" style="font-size:17px;padding:16px;margin-top:16px;"
        onclick="App.closeModal();Pipeline.confirmCondition('${id}','${key}')">${meta.yesLabel}</button>
      <button class="btn btn-outline btn-block" style="font-size:15px;padding:13px;margin-top:9px;"
        onclick="App.closeModal();Pipeline.askConditionOutcome('${id}','${key}')">⏳ Not yet</button>
      <button class="btn btn-outline btn-block" style="font-size:15px;padding:13px;margin-top:9px;border-color:var(--red);color:var(--red);"
        onclick="Pipeline._decideNo('${id}')">❌ No, the deal is off</button>
    `);
  },

  async _decideNo(id) {
    const d = (Pipeline.all || []).find(x => x.id === id);
    if (!confirm(`Mark the deal at ${d?.property_address || 'this property'} as fallen through?\n\nThe client and anyone already working the file get a notice in Approvals. A held lawyer email is cancelled and never sent.`)) return;
    App.closeModal();
    await Pipeline.markFellThrough(id);
  },

  // Render the list of stakeholders attached to a deal — called inline by the
  // pipeline card render. Shows status (invited / accessed / completed) per role.
  renderDealStakeholders(dealId) {
    const stakes = (Pipeline._stakeholdersByPipelineId || {})[dealId] || [];
    const heldRow = Pipeline._heldLawyerRow(dealId);
    if (!stakes.length && !heldRow) return '';
    const rows = stakes.map(s => {
      const role = Pipeline.ROLE_LABELS[s.role] || s.role || 'Stakeholder';
      const status = s.completed_at
        ? '<span style="color:var(--green);font-weight:700;">✓ Done</span>'
        : s.last_accessed
          ? '<span style="color:var(--accent2);">👀 Opened</span>'
          : '<span style="color:var(--text2);">📨 Invited</span>';
      return `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;padding:3px 0;">
        <span style="color:var(--text);"><strong>${role}</strong> · ${App.esc(s.name||'')}</span>
        <span>${status}</span>
      </div>`;
    }).join('');
    return `<div style="margin:6px 0 8px;padding:6px 8px;border-left:2px solid var(--accent);background:rgba(15,23,42,0.04);">
      <div style="font-size:9px;color:var(--accent);font-weight:700;letter-spacing:1px;margin-bottom:4px;">STAKEHOLDERS</div>
      ${rows}${heldRow}
    </div>`;
  },
};

// ── PENDING REQUESTS (client offer submissions from respond page) ────────────
const PendingRequests = {
  all: [],

  async load() {
    if (!currentAgent?.id) return;
    const el = document.getElementById('requests-list');
    if (el) el.innerHTML = '<div class="loading"><div class="spinner"></div> Loading...</div>';
    const { data } = await db.from('pending_offers')
      .select('*')
      .eq('agent_id', currentAgent.id)
      .eq('status', 'Pending')
      .order('created_at', { ascending: false });
    PendingRequests.all = data || [];
    PendingRequests.render(PendingRequests.all);
    PendingRequests._updateBadge(PendingRequests.all.length);
  },

  async loadBadge() {
    if (!currentAgent?.id) return;
    const { data } = await db.from('pending_offers')
      .select('id')
      .eq('agent_id', currentAgent.id)
      .eq('status', 'Pending');
    PendingRequests._updateBadge((data || []).length);
  },

  _updateBadge(count) {
    const badge = document.getElementById('requests-badge');
    if (!badge) return;
    if (count > 0) {
      badge.textContent = count;
      badge.style.display = 'inline';
    } else {
      badge.style.display = 'none';
    }
  },

  render(list) {
    const el = document.getElementById('requests-list');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-icon">📬</div><div class="empty-text">No pending requests</div><div class="empty-sub">Client offer requests from your viewing links will appear here</div></div>`;
      return;
    }
    el.innerHTML = list.map(r => `
      <div class="card" style="margin-bottom:10px;border-left:3px solid var(--accent2);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px;">
          <div class="fw-700" style="font-size:14px;flex:1;margin-right:8px;">${r.property_address || '—'}</div>
          <span style="font-size:11px;font-weight:700;padding:3px 9px;border-radius:12px;background:var(--bg2);color:var(--accent2);">New</span>
        </div>
        <div class="text-muted" style="font-size:12px;margin-bottom:4px;">👤 ${r.client_name || '—'}</div>
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:8px;">
          <span class="text-accent fw-700">${r.offer_amount ? App.fmtMoney(r.offer_amount) : 'No amount given'}</span>
          <span class="text-muted">${App.fmtDate((r.created_at||'').slice(0,10))}</span>
        </div>
        ${r.client_note ? `<div style="background:var(--bg);border-radius:6px;padding:8px;font-size:12px;color:var(--text2);margin-bottom:8px;">💬 "${App.esc(r.client_note)}"</div>` : ''}
        <div style="display:flex;gap:8px;">
          <button class="btn btn-primary btn-sm" onclick="PendingRequests.prepare('${r.id}')">📄 Prepare Offer →</button>
          <button class="btn btn-outline btn-sm" onclick="PendingRequests.dismiss('${r.id}')">✕ Dismiss</button>
        </div>
      </div>`).join('');
  },

  async prepare(id) {
    const r = PendingRequests.all.find(x => x.id === id);
    if (!r) return;
    await db.from('pending_offers').update({ status: 'Processing', updated_at: new Date().toISOString() }).eq('id', id);
    Offers._showForm(r.client_id, r.client_name);
    setTimeout(() => {
      // Pre-fill EVERYTHING the client already submitted so Maxwell isn't
      // retyping the listing's MLS or the conditions the client stated.
      const setVal = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
      setVal('of-address',     r.property_address);
      setVal('of-amount',      r.offer_amount);
      setVal('of-listprice',   r.list_price);
      setVal('of-mls',         r.mls_number);
      setVal('of-conditions',  r.conditions || r.client_notes);
      setVal('of-notes',       r.agent_notes);
    }, 150);
    PendingRequests.load();
  },

  async dismiss(id) {
    await db.from('pending_offers').update({ status: 'Dismissed', updated_at: new Date().toISOString() }).eq('id', id);
    PendingRequests.load();
  }
};
