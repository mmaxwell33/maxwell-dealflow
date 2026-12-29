// Maxwell DealFlow CRM — Clients Module
const Clients = {
  all: [],
  archived: [],
  viewMode: 'active', // 'active' or 'archived'

  // ── PR #26: stage filter + sort state, persisted in localStorage ──────
  // localStorage key: mdf-clients-view  = {"filter":"All","sort":"name"}
  // Read at load time, written on every chip click or sort change.
  filter: 'All',
  sort: 'name',
  // True only while the search box has text — makes guests searchable without
  // putting them on the roster (see _applyView).
  _searchActive: false,
  // Stage list mirrors the pipeline lifecycle so a client's displayed stage
  // matches the most-advanced deal stage everywhere in the app. Order = the
  // path a deal walks: Searching → Viewings → Offers → Accepted →
  // Under Contract (auto-set when financing date passes) → Conditions →
  // Closing → Closed (or Fell Through as the terminal-bad branch).
  _STAGE_ORDER: ['Searching', 'Viewings', 'Offers', 'Accepted', 'Under Contract', 'Conditions', 'Closing', 'Closed', 'Fell Through'],

  _loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem('mdf-clients-view') || 'null');
      if (raw && typeof raw === 'object') {
        if (typeof raw.filter === 'string') Clients.filter = raw.filter;
        if (typeof raw.sort === 'string') Clients.sort = raw.sort;
      }
    } catch (_) {}
  },
  _savePrefs() {
    try {
      localStorage.setItem('mdf-clients-view', JSON.stringify({
        filter: Clients.filter, sort: Clients.sort
      }));
    } catch (_) {}
  },

  async load() {
    if (!currentAgent?.id) return;
    // Pull clients + live activity in parallel so we can derive the TRUE stage.
    // clients.stage is a stale manual field — source of truth lives in
    // pipeline / offers / viewings tables.
    const [clientsRes, offersRes, pipelineRes, viewingsRes] = await Promise.all([
      db.from('clients').select('*').eq('agent_id', currentAgent.id).order('full_name'),
      db.from('offers').select('client_id,status').eq('agent_id', currentAgent.id),
      db.from('pipeline').select('client_id,stage').eq('agent_id', currentAgent.id),
      db.from('viewings').select('client_id')  // viewings has no agent_id; RLS scopes via client_id
    ]);
    const all      = clientsRes.data   || [];
    const offers   = offersRes.data    || [];
    const pipeline = pipelineRes.data  || [];
    const viewings = viewingsRes.data  || [];

    // Annotate each client with a derived stage reflecting real activity
    all.forEach(c => { c._derivedStage = Clients._deriveStage(c, offers, pipeline, viewings); });

    // Self-heal: correct any stored clients.stage that has drifted from the
    // true derived stage, so the accurate status persists everywhere.
    Clients.reconcileStages(all).catch(() => {});

    Clients.all      = all.filter(c => c.status !== 'Archived');
    Clients.archived = all.filter(c => c.status === 'Archived');

    // Keep the broker's portal in sync: for any client shared with the broker,
    // push the current derived deal stage onto their referral row (the broker
    // can't read clients/pipeline directly). Fire-and-forget, non-blocking.
    Clients.syncBrokerStages(all).catch(() => {});

    // PR #26: load persisted filter + sort preferences before first render
    Clients._loadPrefs();
    const sortSel = document.getElementById('clients-sort');
    if (sortSel) sortSel.value = Clients.sort;

    if (Clients.viewMode === 'archived') {
      Clients.renderArchived();
    } else {
      Clients.renderStageChips();
      Clients.render(Clients.all);
    }
    Clients.updateArchiveBadge();
  },

  // ── PR #26: stage filter chips + sort handlers ──────────────────────────

  renderStageChips() {
    const wrap = document.getElementById('clients-stage-chips');
    if (!wrap) return;
    // Toolbar only makes sense on the Active view
    const toolbar = document.getElementById('clients-toolbar');
    if (toolbar) toolbar.style.display = (Clients.viewMode === 'archived') ? 'none' : 'flex';

    // Count clients per derived stage. Guests (migration 088) are counted on
    // their own chip only — "All" means the real roster, which is the whole
    // point of keeping guests separate.
    const roster = Clients.all.filter(c => !c.is_guest);
    const counts = { All: roster.length, Guest: Clients.all.length - roster.length };
    Clients._STAGE_ORDER.forEach(s => counts[s] = 0);
    roster.forEach(c => {
      const stage = c._derivedStage || c.stage || 'Searching';
      if (counts.hasOwnProperty(stage)) counts[stage]++;
    });

    const chip = (label, count) => {
      const pressed = (Clients.filter === label) ? 'true' : 'false';
      const labelAttr = App.escAttr(label);
      return `<button class="cl-chip" aria-pressed="${pressed}"
                onclick="Clients.setFilter('${labelAttr}')">
                ${App.esc(label)}<span class="cl-chip-count">${count}</span>
              </button>`;
    };

    const chips = ['All', ...Clients._STAGE_ORDER, 'Guest']
      // Hide zero-count chips to reduce noise (always keep "All")
      .filter(s => s === 'All' || counts[s] > 0)
      .map(s => chip(s, counts[s]))
      .join('');
    wrap.innerHTML = chips;
  },

  setFilter(stage) {
    Clients.filter = stage || 'All';
    Clients._savePrefs();
    Clients.renderStageChips();
    Clients.render(Clients.all);
  },

  setSort(value) {
    Clients.sort = value || 'name';
    Clients._savePrefs();
    Clients.render(Clients.all);
  },

  // Apply current filter + sort to a list. Pure function — no DOM writes.
  _applyView(list) {
    let out = list;
    // Viewing guests (migration 088) are kept off the roster until promoted.
    // They surface on the "Guest" chip, and always in search results — a name
    // you typed must never come back empty just because they're a guest.
    if (Clients.filter === 'Guest') {
      out = out.filter(c => c.is_guest);
    } else {
      if (!Clients._searchActive) out = out.filter(c => !c.is_guest);
      if (Clients.filter && Clients.filter !== 'All') {
        out = out.filter(c => (c._derivedStage || c.stage || 'Searching') === Clients.filter);
      }
    }
    if (Clients.sort === 'recent') {
      // Newest created_at first; missing dates sink to the bottom
      out = [...out].sort((a, b) => {
        const ax = a.created_at ? new Date(a.created_at).getTime() : 0;
        const bx = b.created_at ? new Date(b.created_at).getTime() : 0;
        return bx - ax;
      });
    } else if (Clients.sort === 'stage') {
      // Most advanced first (Closing → Searching). Use _STAGE_ORDER index inverted.
      const rank = (s) => {
        const i = Clients._STAGE_ORDER.indexOf(s);
        return i === -1 ? 99 : (Clients._STAGE_ORDER.length - i);
      };
      out = [...out].sort((a, b) => {
        const ar = rank(a._derivedStage || a.stage);
        const br = rank(b._derivedStage || b.stage);
        if (br !== ar) return br - ar;
        // tie-break by name
        return (a.full_name || '').localeCompare(b.full_name || '');
      });
    }
    // 'name' is the default — load() already sorted by full_name from Supabase
    return out;
  },

  // Derive the TRUE stage of a client from the most advanced activity found
  // across pipeline → offers → viewings. Falls back to stored clients.stage.
  //
  // Order matters here. Closed and Fell Through are checked FIRST because
  // they represent terminal pipeline states — a client whose deal closed
  // should display "Closed" even if they also had viewings or earlier
  // pipeline activity. Without this check the function falls through to the
  // stale clients.stage column, which was the bug that left James Owusu's
  // closed deal showing the wrong stage in the Clients list.
  _deriveStage(c, offers, pipeline, viewings) {
    const pipes = pipeline.filter(p => p.client_id === c.id);
    const offs  = offers.filter(o => o.client_id === c.id);
    const views = viewings.filter(v => v.client_id === c.id);

    // Terminal pipeline states win — most recent deal outcome is source of truth.
    // 'Done' is treated as a Closed alias because the deal-progress code uses
    // both ('isFullyClosed = stage==="Closed" || stage==="Done"', offers.js).
    // 'Withdrawn' is a Fell-Through alias for the same reason.
    if (pipes.some(p => p.stage === 'Closed' || p.stage === 'Done'))             return 'Closed';
    if (pipes.some(p => p.stage === 'Fell Through' || p.stage === 'Withdrawn'))  return 'Fell Through';

    // In-progress pipeline, most-advanced first. CRITICAL: Under Contract has
    // to be checked BEFORE the offer-status fallback below, otherwise clients
    // whose pipeline auto-advanced from Accepted → Under Contract still match
    // the 'Accepted' offer record and silently display the wrong stage.
    if (pipes.some(p => p.stage === 'Closing'))         return 'Closing';
    if (pipes.some(p => p.stage === 'Conditions'))      return 'Conditions';
    if (pipes.some(p => p.stage === 'Under Contract'))  return 'Under Contract';
    if (pipes.some(p => p.stage === 'Accepted'))        return 'Accepted';

    // Accepted offer that hasn't hit the pipeline yet
    if (offs.some(o => o.status === 'Accepted'))                      return 'Accepted';
    if (offs.some(o => ['Submitted','Countered'].includes(o.status))) return 'Offers';

    if (views.length) return 'Viewings';

    return c.stage || 'Searching';
  },

  updateArchiveBadge() {
    const badge = document.getElementById('archive-badge');
    if (badge) {
      badge.textContent = Clients.archived.length;
      badge.style.display = Clients.archived.length > 0 ? 'inline' : 'none';
    }
  },

  showActive() {
    Clients.viewMode = 'active';
    // Toggle button styles
    const btnActive  = document.getElementById('btn-view-active');
    const btnArchive = document.getElementById('btn-view-archive');
    if (btnActive)  { btnActive.style.background  = 'var(--accent)';  btnActive.style.color  = '#fff'; }
    if (btnArchive) { btnArchive.style.background = 'var(--card)';    btnArchive.style.color = 'var(--text2)'; }
    Clients.renderStageChips();
    Clients.render(Clients.all);
  },

  showArchived() {
    Clients.viewMode = 'archived';
    const btnActive  = document.getElementById('btn-view-active');
    const btnArchive = document.getElementById('btn-view-archive');
    if (btnActive)  { btnActive.style.background  = 'var(--card)';    btnActive.style.color  = 'var(--text2)'; }
    if (btnArchive) { btnArchive.style.background = 'var(--accent)';  btnArchive.style.color = '#fff'; }
    // PR #26: hide chip+sort toolbar on archived view (different list shape)
    const toolbar = document.getElementById('clients-toolbar');
    if (toolbar) toolbar.style.display = 'none';
    Clients.renderArchived();
  },

  render(list) {
    const el = document.getElementById('clients-list');
    // PR #26: apply filter + sort BEFORE checking empty state, so we can
    // distinguish "no clients at all" from "no clients matching this filter".
    const baseCount = list.length;
    const view = Clients._applyView(list);
    if (!view.length) {
      if (baseCount === 0) {
        el.innerHTML = `<div class="empty-state">
          <div class="empty-icon">👥</div>
          <div class="empty-text">No clients yet</div>
          <div class="empty-sub">Tap + Add to add your first client</div>
        </div>`;
      } else {
        el.innerHTML = `<div class="empty-state">
          <div class="empty-icon">🔎</div>
          <div class="empty-text">No clients in “${App.esc(Clients.filter)}”</div>
          <div class="empty-sub">Click <strong>All</strong> above to see everyone.</div>
        </div>`;
      }
      return;
    }
    list = view;
    // Phase 2.B: .card2 wrapper + .pill2 stage indicator built from
    // _derivedStage (true live stage) instead of stale c.stage.
    // Closed → green (success). Fell Through → red (negative outcome).
    // Under Contract → coral (signals "in motion, not yet final").
    const stagePill = (s) => {
      const stage = s || 'Searching';
      const variant = stage === 'Closed'         ? 'pill2-green'
                    : stage === 'Fell Through'   ? 'pill2-red'
                    : stage === 'Closing'        ? 'pill2-indigo'
                    : stage === 'Conditions'     ? 'pill2-amber'
                    : stage === 'Under Contract' ? 'pill2-coral'
                    : stage === 'Accepted'       ? 'pill2-green'
                    : stage === 'Offers'         ? 'pill2-indigo'
                    : stage === 'Viewings'       ? 'pill2-neutral'
                    : /* Searching */              'pill2-neutral';
      return `<span class="pill2 ${variant}">${stage}</span>`;
    };
    el.innerHTML = `<div class="card2" style="padding:0 16px;">` +
      list.map(c => `
        <div class="client-row" onclick="Clients.openDetail('${c.id}')">
          <div class="client-avatar" style="background:${App.avatarColor(c.full_name)}">
            ${App.initials(c.full_name)}
          </div>
          <div style="flex:1;min-width:0;">
            <div class="client-name">${App.privateName(c.full_name)}</div>
            <div class="client-meta">${App.privateContact(c.email, c.phone)}</div>
          </div>
          ${c.is_guest ? `<span class="pill2 pill2-amber">${c.linked_client_id ? '🔗 Stand-in' : '✨ Guest'}</span>` : stagePill(c._derivedStage || c.stage)}
        </div>`).join('') + `</div>`;
  },

  renderArchived() {
    const el = document.getElementById('clients-list');
    if (!Clients.archived.length) {
      el.innerHTML = `<div class="empty-state">
        <div class="empty-icon">🗂</div>
        <div class="empty-text">No archived clients</div>
        <div class="empty-sub">Archived clients will appear here</div>
      </div>`;
      return;
    }
    el.innerHTML = `<div class="card2" style="padding:0 16px;">` +
      Clients.archived.map(c => `
        <div class="client-row" style="opacity:0.75;">
          <div class="client-avatar" style="background:#64748b;">
            ${App.initials(c.full_name)}
          </div>
          <div style="flex:1;min-width:0;">
            <div class="client-name">${App.privateName(c.full_name)}</div>
            <div class="client-meta">${App.privateContact(c.email, c.phone)}</div>
            ${c.archived_at ? `<div style="font-size:11px;color:var(--text2);">Archived ${App.fmtDate(c.archived_at)}</div>` : ''}
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0;">
            <button class="btn2 btn2-ghost btn2-sm" style="font-size:11px;" onclick="event.stopPropagation();Clients.restore('${c.id}','${App.escAttr(c.full_name)}')">♻️ Restore</button>
            <button class="btn2 btn2-coral btn2-sm" style="font-size:11px;" onclick="event.stopPropagation();Clients.permanentDelete('${c.id}','${App.escAttr(c.full_name)}')">🗑 Delete</button>
          </div>
        </div>`).join('') + `</div>`;
  },

  search(q) {
    if (Clients.viewMode === 'archived') {
      const filtered = Clients.archived.filter(c =>
        c.full_name?.toLowerCase().includes(q.toLowerCase()) ||
        c.email?.toLowerCase().includes(q.toLowerCase()) ||
        c.phone?.includes(q)
      );
      // Re-render archived with filter
      const el = document.getElementById('clients-list');
      if (!filtered.length) {
        el.innerHTML = `<div class="empty-state"><div class="empty-icon">🗂</div><div class="empty-text">No matches</div></div>`;
        return;
      }
      el.innerHTML = `<div class="card2" style="padding:0 16px;">` +
        filtered.map(c => `
          <div class="client-row" style="opacity:0.75;">
            <div class="client-avatar" style="background:#64748b;">${App.initials(c.full_name)}</div>
            <div style="flex:1;min-width:0;">
              <div class="client-name">${App.privateName(c.full_name)}</div>
              <div class="client-meta">${App.privateContact(c.email, c.phone)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="btn2 btn2-ghost btn2-sm" style="font-size:11px;" onclick="event.stopPropagation();Clients.restore('${c.id}','${App.escAttr(c.full_name)}')">♻️ Restore</button>
              <button class="btn2 btn2-coral btn2-sm" style="font-size:11px;" onclick="event.stopPropagation();Clients.permanentDelete('${c.id}','${App.escAttr(c.full_name)}')">🗑 Delete</button>
            </div>
          </div>`).join('') + `</div>`;
      return;
    }
    // While a query is active, guests are searchable too (see _applyView).
    Clients._searchActive = !!q.trim();
    const filtered = Clients.all.filter(c =>
      c.full_name?.toLowerCase().includes(q.toLowerCase()) ||
      c.email?.toLowerCase().includes(q.toLowerCase()) ||
      c.phone?.includes(q)
    );
    Clients.render(filtered);
  },

  // How a client likes to be written to (migration 113). A style, never an age:
  // the record should never label a person "older". Notify.queue reads it.
  COMM_STYLES: {
    standard: 'Standard',
    plain:    'Plain and detailed (step by step, no jargon)',
    brief:    'Brief and quick (straight to the point)'
  },

  commStyleField(id, current) {
    return `<div class="form-group">
        <label class="form-label">✍️ Communication style</label>
        <select class="form-input form-select" id="${id}">
          ${Object.entries(Clients.COMM_STYLES).map(([k, v]) =>
            `<option value="${k}" ${(current || 'standard') === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <div style="font-size:11px;color:var(--text2);margin-top:4px;">Emails to them are rewritten in this style and wait in Approvals for your look.</div>
      </div>`;
  },

  openAdd() {
    App.openModal(`
      <div class="modal-title">➕ Add Client</div>
      <div class="form-group">
        <label class="form-label">Full Name *</label>
        <input class="form-input" id="cf-name" placeholder="James Owusu">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Email</label>
          <input class="form-input" id="cf-email" type="email" placeholder="james@email.com">
        </div>
        <div class="form-group">
          <label class="form-label">Phone</label>
          <input class="form-input" id="cf-phone" type="tel" placeholder="(709) 555-1234">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Budget Min</label>
          <input class="form-input" id="cf-bmin" type="number" placeholder="300000">
        </div>
        <div class="form-group">
          <label class="form-label">Budget Max</label>
          <input class="form-input" id="cf-bmax" type="number" placeholder="500000">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">They are</label>
        <select class="form-input form-select" id="cf-type" onchange="document.getElementById('cf-sell-wrap').style.display=this.value==='buyer'?'none':'block'">
          <option value="buyer">Buying</option>
          <option value="seller">Selling</option>
          <option value="both">Buying and selling</option>
        </select>
      </div>
      <div class="form-group" id="cf-sell-wrap" style="display:none;">
        <label class="form-label">Home they are selling <span style="color:var(--text2);font-weight:400;">(optional)</span></label>
        <input class="form-input" id="cf-sell-addr" placeholder="45 Elm St, St. John's NL">
      </div>
      ${Clients.commStyleField('cf-style', 'standard')}
      <div class="form-group">
        <label class="form-label">Stage</label>
        <select class="form-input form-select" id="cf-stage">
          <option value="Searching">Searching</option>
          <option value="Viewings">Viewings</option>
          <option value="Offers">Offers</option>
          <option value="Accepted">Accepted</option>
          <option value="Conditions">Conditions</option>
          <option value="Closing">Closing</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">City / Area</label>
        <input class="form-input" id="cf-city" placeholder="St. John's NL">
      </div>
      <div class="form-group">
        <label class="form-label">Notes</label>
        <textarea class="form-input" id="cf-notes" rows="3" placeholder="Any notes..."></textarea>
      </div>
      <button class="btn2 btn2-primary" style="width:100%;justify-content:center;" onclick="Clients.save()">Save Client</button>
      <div id="cf-status" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
  },

  async save() {
    const name = document.getElementById('cf-name').value.trim();
    if (!name) { document.getElementById('cf-status').textContent = '⚠️ Name is required'; return; }
    const statusEl = document.getElementById('cf-status');
    statusEl.textContent = 'Saving...';
    const { data, error } = await db.from('clients').insert({
      agent_id: currentAgent.id,
      full_name: name,
      email: document.getElementById('cf-email').value.trim(),
      phone: document.getElementById('cf-phone').value.trim(),
      price_range: `$${document.getElementById('cf-bmin').value||'0'} – $${document.getElementById('cf-bmax').value||'0'}`,
      stage: document.getElementById('cf-stage').value,
      city: document.getElementById('cf-city').value.trim(),
      notes: document.getElementById('cf-notes').value.trim(),
      client_type: document.getElementById('cf-type')?.value || 'buyer',
      status: 'Active'
    }).select().single();

    if (error) { statusEl.style.color='var(--red)'; statusEl.textContent = error.message; return; }
    await App.logActivity('CLIENT_ADDED', name, data.email, `New client added: ${name}`, data.id);

    // Communication style lives in a column added by migration 113. Written
    // separately and best-effort, so the client still saves before it is run.
    const style = document.getElementById('cf-style')?.value || 'standard';
    if (style !== 'standard') {
      const { error: sErr } = await db.from('clients').update({ comm_style: style }).eq('id', data.id);
      if (sErr) console.warn('Communication style not saved. Run migration 113_sale_condition_and_comm_style.sql:', sErr.message);
      else data.comm_style = style;
    }

    // Selling too: open their listing record now, the same one a seller intake
    // would have made, so the selling side has somewhere to live.
    const sellAddr = document.getElementById('cf-sell-addr')?.value.trim();
    if (sellAddr && data.client_type !== 'buyer' && typeof FormResponses !== 'undefined') {
      const res = await FormResponses._ensureSellerListing({ intake_type: 'seller', property_address: sellAddr }, data.id);
      if (res === 'created' && typeof Listings !== 'undefined') Listings.load();
    }

    // Queue welcome email for approval if client has an email
    if (data.email && typeof Notify !== "undefined") {
      await Notify.onClientAdded(data, {});
    }

    App.closeModal();
    App.toast('✅ Client added! Welcome email queued for approval.', 'var(--green)');
    Clients.load();
    App.loadOverview();
  },

  // ── Returning clients (migration 094) ───────────────────────────────────
  // Send a past client a personal intake link so a new enquiry attaches to the
  // record they already have, instead of arriving as a second copy of them.
  //
  // The link carries their intake_token. That token is what proves identity, so
  // the public form never has to look anyone up from a typed email, which would
  // turn it into a client-list harvester for anyone who found the page.
  async sendIntakeInvite(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    if (!c.email) { App.toast('⚠️ No email on file for this client', 'var(--red)'); return; }

    // The token lives on the client row. Older rows created before migration 094
    // have one from the column default, but fetch rather than assume.
    const { data: row, error } = await db.from('clients')
      .select('intake_token').eq('id', id).single();
    if (error || !row?.intake_token) {
      App.toast('⚠️ ' + (error?.message || 'No invite token on this client. Has migration 094 been applied?'), 'var(--red)');
      return;
    }

    const url = `${App.intakeUrl()}${App.intakeUrl().includes('?') ? '&' : '?'}c=${row.intake_token}`;
    const first = (c.full_name || '').split(' ')[0] || 'there';
    const sig = (typeof EmailFormat !== 'undefined' && EmailFormat.signaturePlain)
      ? '\n\n' + EmailFormat.signaturePlain(currentAgent)
      : '\n\nMaxwell Midodzi\nREALTOR, eXp Realty\n(709) 325-0545';

    const subject = 'A quick form before we get started';
    const body = `Hi ${first},\n\nGreat to hear from you again. When you have a few minutes, please fill out this short form so I have the details of what you are planning this time:\n\n${url}\n\nIt already has your contact details on it, so you only need to change anything that has moved. Once it is in, I will follow up with your next steps.` + sig;

    App.openModal(`
      <div class="modal-title">📨 Send intake form</div>
      <div style="font-size:14px;color:var(--text2);margin-bottom:14px;line-height:1.6;">
        This link is personal to <strong>${App.esc(c.full_name)}</strong>. When they open it the form
        greets them by name, fills in what you already hold, and files whatever they send
        against their existing record rather than creating a second ${App.esc(c.full_name.split(' ')[0])}.
      </div>
      <div style="font-size:12px;font-family:monospace;background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:10px 12px;word-break:break-all;color:var(--accent2);margin-bottom:14px;">${App.esc(url)}</div>
      <button class="btn2 btn2-primary" style="width:100%;justify-content:center;" onclick="Clients._queueIntakeInvite('${id}','${App.escAttr(subject)}')">📧 Queue the email for approval</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;" onclick="navigator.clipboard.writeText('${App.escAttr(url)}').then(()=>App.toast('✅ Link copied'))">🔗 Just copy the link</button>
      <div id="ci-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
    Clients._pendingInvite = { id, subject, body, client: c };
  },

  async _queueIntakeInvite(id) {
    const p = Clients._pendingInvite;
    if (!p || p.id !== id) { App.toast('⚠️ Something went stale, try again', 'var(--red)'); return; }
    const msg = document.getElementById('ci-msg');
    if (msg) { msg.style.color = 'var(--text2)'; msg.textContent = 'Queueing...'; }
    if (typeof Notify === 'undefined') { App.toast('⚠️ Email system unavailable', 'var(--red)'); return; }
    await Notify.queue('Intake Link', p.client.id, p.client.full_name, p.client.email, p.subject, p.body, p.client.id);
    await App.logActivity('INTAKE_INVITE_SENT', p.client.full_name, p.client.email,
      `Personal intake link queued for ${p.client.full_name}`, p.client.id);
    App.closeModal();
    App.toast('📧 Queued in Approvals for you to send');
  },

  // ── What they've told me (migration 114) ────────────────────────────────
  // For a client met in person who has never filled in the intake form.
  // Maxwell records what they said; their personal link then opens the intake
  // forms already filled in, so the client only confirms, corrects or adds.
  // Option values are copied EXACTLY from intake.html / seller-intake.html,
  // because the forms select their buttons by matching these strings.
  PREFILL_OPTS: {
    sell: {
      ptype:    ['Single Family Home','Detached','Semi-Detached','Townhouse','Row House','Condo / Apartment','Multi-Family (Duplex / Triplex)','Mobile / Manufactured','Cottage / Cabin','Vacant Land / Lot','Acreage / Farm','Commercial','Other'],
      bed:      ['1','2','3','4','5+'],
      bath:     ['1','1.5','2','2.5','3+'],
      reason:   ['Moving','Upsizing','Downsizing','Investment','Estate','Other'],
      timeline: ['ASAP','1–3 months','3–6 months','6–12 months','Just exploring']
    },
    buy: {
      living:      ['Currently Renting','Homeowner — buying another','Living with family / friends','Relocating','Investor — rental / income property'],
      ptype:       ['Single Family Home','Detached House','Semi-Detached','2-Apartment','Townhouse','Condo / Apartment','New Build','Open to anything'],
      bed:         ['1','2','2+','3','4','5+'],
      bath:        ['1','2','3','3+'],
      features:    ['Garage','Basement','Backyard','Home Office','Open Concept','Near Schools','Near Transit','Fireplace','Wheelchair Access','In-law Suite'],
      timeline:    ['ASAP — actively looking','1–3 months','3–6 months','6–12 months','Just exploring'],
      preapproval: ['Yes — fully pre-approved','In progress','Not yet — need guidance','Paying cash'],
      sell:        ['Yes — need to sell first','Yes — already listed','No — just buying']
    }
  },

  // Display words only. The stored value stays the form's exact string.
  _optLabel(v) { return String(v).replace(/\s+[—–]\s+/g, ', ').replace(/–/g, ' to '); },

  _prefillSides(c) {
    const t = c?.client_type || 'buyer';
    return { sell: t === 'seller' || t === 'both', buy: t === 'buyer' || t === 'both' };
  },

  prefillCardHTML(c) {
    if (!c || c.is_guest) return '';
    const p = c.intake_prefill || {};
    const sides = Clients._prefillSides(c);
    const s = p.sell || {}, b = p.buy || {};
    const line = (k, v) => v ? `<div style="font-size:12px;"><span style="color:var(--text2);">${k}:</span> ${App.esc(Array.isArray(v) ? v.map(Clients._optLabel).join(', ') : Clients._optLabel(v))}</div>` : '';
    const sellHtml = sides.sell ? [
      line('Home', s.address), line('Type', s.ptype),
      line('Beds / baths', [s.bed, s.bath].filter(Boolean).join(' / ')),
      line('Hoping for', s.price ? App.fmtMoney(s.price) : ''), line('Timeline', s.timeline)
    ].join('') : '';
    const buyHtml = sides.buy ? [
      line('Looking for', b.ptype), line('Beds / baths', [b.bed, b.bath].filter(Boolean).join(' / ')),
      line('Max budget', b.budget_max ? App.fmtMoney(b.budget_max) : ''), line('Areas', b.areas),
      line('Timeline', b.timeline)
    ].join('') : '';
    const has = !!(sellHtml || buyHtml);
    const sent = p.sent_at ? `<div style="font-size:11px;color:var(--text3);margin-top:6px;">Sent for confirmation ${App.fmtDate(p.sent_at)}</div>` : '';
    return `<div class="card2" style="margin-top:12px;padding:14px;">
      <div class="fw-800" style="font-size:14px;margin-bottom:6px;">📝 What they've told me</div>
      ${has
        ? `${sellHtml ? `<div style="font-size:11px;font-weight:700;color:var(--accent2);margin:4px 0 2px;">SELLING</div>${sellHtml}` : ''}
           ${buyHtml ? `<div style="font-size:11px;font-weight:700;color:var(--accent2);margin:8px 0 2px;">BUYING</div>${buyHtml}` : ''}`
        : `<div style="font-size:12px;color:var(--text2);">Met them in person? Note what they told you, then send it to them to check and add to.</div>`}
      ${sent}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
        <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="Clients.openPrefill('${c.id}')">✏️ ${has ? 'Edit' : 'Fill in'}</button>
        <button class="btn2 btn2-primary" style="justify-content:center;" onclick="Clients.sendConfirmInvite('${c.id}')" ${has && c.email ? '' : 'disabled title="Fill in their details and email first"'}>📨 Send to confirm</button>
      </div>
    </div>`;
  },

  openPrefill(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    const p = c.intake_prefill || {};
    const s = p.sell || {}, b = p.buy || {};
    const O = Clients.PREFILL_OPTS;
    const sides = Clients._prefillSides(c);
    const sel = (fid, opts, cur) => `<select class="form-input form-select" id="${fid}">
        <option value="">Not discussed</option>
        ${opts.map(o => `<option value="${App.esc(o)}" ${cur === o ? 'selected' : ''}>${App.esc(Clients._optLabel(o))}</option>`).join('')}
      </select>`;
    const checks = (name, opts, cur) => `<div style="display:flex;flex-wrap:wrap;gap:6px 12px;">
        ${opts.map(o => `<label style="display:flex;align-items:center;gap:5px;font-size:13px;"><input type="checkbox" name="${name}" value="${App.esc(o)}" ${(cur || []).includes(o) ? 'checked' : ''}> ${App.esc(Clients._optLabel(o))}</label>`).join('')}
      </div>`;
    const grp = (label, inner) => `<div class="form-group"><label class="form-label">${label}</label>${inner}</div>`;
    const v = x => App.esc(x == null ? '' : String(x));

    const sellHtml = !sides.sell ? '' : `
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin:4px 0 8px;">🏡 The home they are selling</div>
      ${grp('Address', `<input class="form-input" id="pf-s-address" value="${v(s.address)}" placeholder="45 Elm St, St. John's NL">`)}
      ${grp('Property type', sel('pf-s-ptype', O.sell.ptype, s.ptype))}
      <div class="form-row">
        ${grp('Bedrooms', sel('pf-s-bed', O.sell.bed, s.bed))}
        ${grp('Bathrooms', sel('pf-s-bath', O.sell.bath, s.bath))}
      </div>
      <div class="form-row">
        ${grp('Square feet', `<input class="form-input" id="pf-s-sqft" type="number" value="${v(s.sqft)}">`)}
        ${grp('Price they hope for ($)', `<input class="form-input" id="pf-s-price" type="number" value="${v(s.price)}">`)}
      </div>
      <div class="form-row">
        ${grp('Why selling', sel('pf-s-reason', O.sell.reason, s.reason))}
        ${grp('Timeline', sel('pf-s-timeline', O.sell.timeline, s.timeline))}
      </div>
      ${grp('Anything else about the home', `<textarea class="form-input" id="pf-s-notes" rows="2" placeholder="Updates done, condition, what they love about it...">${v(s.notes)}</textarea>`)}`;

    const buyHtml = !sides.buy ? '' : `
      <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin:${sides.sell ? '16px' : '4px'} 0 8px;">🔑 What they want to buy</div>
      ${grp('Their situation now', sel('pf-b-living', O.buy.living, b.living))}
      ${grp('Type of home', checks('pf-b-ptype', O.buy.ptype, b.ptype))}
      <div class="form-row">
        ${grp('Bedrooms', sel('pf-b-bed', O.buy.bed, b.bed))}
        ${grp('Bathrooms', sel('pf-b-bath', O.buy.bath, b.bath))}
      </div>
      <div class="form-row">
        ${grp('Max budget ($)', `<input class="form-input" id="pf-b-budget" type="number" value="${v(b.budget_max)}">`)}
        ${grp('Timeline', sel('pf-b-timeline', O.buy.timeline, b.timeline))}
      </div>
      ${grp('Areas', `<input class="form-input" id="pf-b-areas" value="${v(b.areas)}" placeholder="Mount Pearl, Paradise">`)}
      ${grp('Must-haves', checks('pf-b-features', O.buy.features, b.features))}
      <div class="form-row">
        ${grp('Pre-approval', sel('pf-b-preapproval', O.buy.preapproval, b.preapproval))}
        ${grp('Selling first?', sel('pf-b-sell', O.buy.sell, b.sell || (sides.sell ? O.buy.sell[0] : '')))}
      </div>
      ${grp('Anything else they want', `<textarea class="form-input" id="pf-b-notes" rows="2">${v(b.notes)}</textarea>`)}`;

    App.openModal(`
      <div class="modal-title">📝 What ${App.esc(c.full_name.split(' ')[0])} told me</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px;line-height:1.5;">
        Fill in only what you know. They will see it filled in on their form and can confirm, correct or add.
        ${sides.sell && sides.buy ? '' : `Selling and buying sections follow their type (${App.esc(c.client_type || 'buyer')}); change it under Edit Client.`}
      </div>
      ${sellHtml}${buyHtml}
      <button class="btn2 btn2-primary" style="width:100%;justify-content:center;" onclick="Clients.savePrefill('${id}')">💾 Save</button>
      <div id="pf-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
  },

  async savePrefill(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    const val = fid => (document.getElementById(fid)?.value || '').trim() || null;
    const num = fid => { const n = Number(String(val(fid) || '').replace(/[^0-9.]/g, '')); return n > 0 ? n : null; };
    const ticked = name => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map(x => x.value);
    const sides = Clients._prefillSides(c);
    const prev = c.intake_prefill || {};
    const next = { ...prev, updated_at: new Date().toISOString() };
    if (sides.sell) next.sell = {
      address: val('pf-s-address'), ptype: val('pf-s-ptype'), bed: val('pf-s-bed'), bath: val('pf-s-bath'),
      sqft: num('pf-s-sqft'), price: num('pf-s-price'), reason: val('pf-s-reason'),
      timeline: val('pf-s-timeline'), notes: val('pf-s-notes')
    };
    if (sides.buy) next.buy = {
      living: val('pf-b-living'), ptype: ticked('pf-b-ptype'), bed: val('pf-b-bed'), bath: val('pf-b-bath'),
      budget_max: num('pf-b-budget'), timeline: val('pf-b-timeline'), areas: val('pf-b-areas'),
      features: ticked('pf-b-features'), preapproval: val('pf-b-preapproval'), sell: val('pf-b-sell'),
      notes: val('pf-b-notes')
    };
    const msg = document.getElementById('pf-msg');
    const { error } = await db.from('clients').update({ intake_prefill: next }).eq('id', id);
    if (error) {
      if (msg) { msg.style.color = 'var(--red)'; msg.textContent = /intake_prefill/.test(error.message) ? 'Run migration 114_intake_prefill.sql first.' : error.message; }
      return;
    }
    c.intake_prefill = next;
    // The selling address also opens their listing record, same as Add Client.
    if (next.sell?.address && typeof FormResponses !== 'undefined') {
      const res = await FormResponses._ensureSellerListing({ intake_type: 'seller', property_address: next.sell.address }, id);
      if (res === 'created' && typeof Listings !== 'undefined') Listings.load();
    }
    App.closeModal();
    App.toast('✅ Saved. Send it to them to confirm when you are ready.', 'var(--green)');
    setTimeout(() => Clients.openDetail ? Clients.openDetail(id) : null, 300);
  },

  // Their personal link, pointed at the right form(s) and marked as a
  // confirmation so the form greets them with "here is what I have". On a
  // Vercel branch preview or localhost the link points at that same preview,
  // so the whole loop can be tested before it reaches the live site.
  _confirmUrl(c, token) {
    const h = location.hostname;
    const preview = h === 'localhost' || h === '127.0.0.1' || (h.endsWith('.vercel.app') && h.includes('-git-'));
    const base = preview ? location.origin : 'https://maxwellmidodzi.com';
    const q = `c=${token}&confirm=1${currentAgent?.id ? '&a=' + currentAgent.id : ''}`;
    const t = c.client_type || 'buyer';
    if (t === 'both')   return `${base}/seller-intake.html?then=buy&${q}`;
    if (t === 'seller') return `${base}/seller-intake.html?${q}`;
    return `${base}/intake.html?type=buy&${q}`;
  },

  async sendConfirmInvite(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    if (!c.email) { App.toast('⚠️ No email on file for this client', 'var(--red)'); return; }
    const { data: row, error } = await db.from('clients').select('intake_token').eq('id', id).single();
    if (error || !row?.intake_token) { App.toast('⚠️ ' + (error?.message || 'No invite token on this client'), 'var(--red)'); return; }

    const url = Clients._confirmUrl(c, row.intake_token);
    const first = (c.full_name || '').split(' ')[0] || 'there';
    const sides = Clients._prefillSides(c);
    const what = sides.sell && sides.buy ? 'your home and the home you are looking for'
               : sides.sell ? 'your home' : 'the home you are looking for';
    const after = sides.sell
      ? 'Once it is in, I will prepare the assessment of your home and we will go over the next steps together.'
      : 'Once it is in, I will line up homes that fit and we will go over the next steps together.';
    const sig = (typeof EmailFormat !== 'undefined' && EmailFormat.signaturePlain)
      ? '\n\nWarm regards,\n\n' + EmailFormat.signaturePlain(currentAgent)
      : '\n\nWarm regards,\nMaxwell Midodzi\nREALTOR, eXp Realty';
    const subject = 'Everything in one place for your move';
    const both = sides.sell && sides.buy;
    const body = `Hi ${first},\n\nThank you again for taking the time to meet with me. To keep everything organized, I have put what you shared about ${what} into ${both ? 'a short form in two parts' : 'one short form'}:\n\n${url}\n\nHere is how it works:\n\n1. Open the link. Your details and what you told me are already filled in.\n2. Check that everything is accurate, and correct anything that is not.\n3. Add anything I missed, then press Submit.${both ? '\n4. You will then see a button to the second part, about the home you are looking for. It is filled in the same way.' : ''}\n\nIt takes about ${both ? 'ten' : 'five'} minutes. ${after}` + sig;

    App.openModal(`
      <div class="modal-title">📨 Send for confirmation</div>
      <div style="font-size:14px;color:var(--text2);margin-bottom:12px;line-height:1.6;">
        <strong>${App.esc(c.full_name)}</strong> gets a link that opens ${sides.sell && sides.buy ? 'the selling form, then the buying form,' : 'their form'} already filled in with what you noted.
        Whatever they send comes back on their record in Form Responses. Nothing about commission is asked.
      </div>
      <div class="form-group">
        <label class="form-label">Email</label>
        <textarea class="form-input" id="cc-body" rows="12" style="font-size:13px;line-height:1.6;">${App.esc(body)}</textarea>
      </div>
      <button class="btn2 btn2-primary" style="width:100%;justify-content:center;" onclick="Clients._queueConfirmInvite('${id}')">📧 Queue for approval</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;" onclick="navigator.clipboard.writeText('${App.escAttr(url)}').then(()=>App.toast('✅ Link copied'))">🔗 Just copy the link</button>
      <div id="cc-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
    Clients._pendingConfirm = { id, subject, client: c };
  },

  async _queueConfirmInvite(id) {
    const p = Clients._pendingConfirm;
    if (!p || p.id !== id) { App.toast('⚠️ Something went stale, try again', 'var(--red)'); return; }
    const body = document.getElementById('cc-body')?.value.trim();
    if (!body) return;
    const msg = document.getElementById('cc-msg');
    if (msg) { msg.style.color = 'var(--text2)'; msg.textContent = 'Queueing...'; }
    const ok = await Notify.queue('Intake Confirmation', p.client.id, p.client.full_name, p.client.email, p.subject, body, p.client.id);
    if (ok === false) { if (msg) { msg.style.color = 'var(--red)'; msg.textContent = 'Could not queue it. Try again.'; } return; }
    const sentAt = new Date().toISOString();
    const pre = { ...(p.client.intake_prefill || {}), sent_at: sentAt };
    const { error } = await db.from('clients').update({ intake_prefill: pre }).eq('id', id);
    if (!error) p.client.intake_prefill = pre;
    await App.logActivity('INTAKE_CONFIRM_SENT', p.client.full_name, p.client.email,
      `Pre-filled intake sent to ${p.client.full_name} to confirm`, p.client.id);
    App.closeModal();
    App.toast('📧 Queued in Approvals for you to send');
  },

  // ── Guest viewings (migration 088) ──────────────────────────────────────
  // Turn a viewing guest into a real client. This is the "one button" — the
  // clients row already exists and already carries the viewing, so nothing has
  // to be copied or re-keyed; the flag flips and they appear on the roster.
  //
  // Called two ways:
  //   • explicitly, from the guest card on the viewing (opts.silent falsy)
  //   • automatically, when an offer is written for a guest — at that point
  //     they are unambiguously a client (opts.silent = true, no toast)
  //
  // The .eq('is_guest', true) guard makes this a no-op for anyone who is
  // already a full client, so the automatic call can never overwrite the
  // consent record of an established client.
  async promoteGuest(id, opts = {}) {
    const now = new Date();
    const { data, error } = await db.from('clients').update({
      is_guest: false,
      promoted_at: now.toISOString(),
      // They are now in an ongoing business relationship, so the same implied
      // consent every other client carries applies, dated from TODAY.
      email_consent: 'implied',
      consent_source: 'promoted from viewing guest',
      consent_at: now.toISOString(),
      consent_expires_at: new Date(now.getTime() + 730 * 86400000).toISOString()
    }).eq('id', id).eq('is_guest', true).select();

    if (error) {
      if (!opts.silent) App.toast('⚠️ ' + error.message, 'var(--red)');
      return false;
    }
    if (!data?.length) return false; // already a full client — nothing to do

    const row = data[0];
    await App.logActivity('GUEST_PROMOTED', row.full_name, row.email || null,
      `Guest promoted to client: ${row.full_name}`, id);
    const local = Clients.all.find(x => x.id === id);
    if (local) { local.is_guest = false; local.promoted_at = row.promoted_at; }

    if (!opts.silent) {
      App.closeModal();
      App.toast(`⭐ ${row.full_name.split(' ')[0]} is now a client`, 'var(--green)');
      await Clients.load();
      // Land them on the client record so the budget / area / notes that a
      // guest booking never asked for can be filled in right away.
      setTimeout(() => Clients.openDetail(id), 300);
    } else {
      Clients.load();
    }
    return true;
  },

  // ── Standing-in guests (migration 097) ──────────────────────────────────
  // The other exit from a guest booking, and the common one: the guest was
  // never the buyer. They walked the property for someone already on the
  // roster (a sister who couldn't make the showing). Linking says exactly
  // that — the deal belongs to the client, the guest stays a guest.
  //
  // Nothing about the guest row changes except the link: still is_guest,
  // still email_consent 'none', still out of Broadcast and the re-engagement
  // nudges. The only new power the link carries is being copied on the
  // client's mail, and only while cc_on_emails is on.

  // Everyone this guest could be standing in for: the real roster, minus
  // guests (a guest cannot stand in for a guest) and minus themselves.
  _linkCandidates(guestId) {
    return Clients.all
      .filter(c => !c.is_guest && c.id !== guestId)
      .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
  },

  // The guests standing in for a given client. Used by the client card and by
  // Notify.queue to decide who gets copied.
  linkedGuestsFor(clientId) {
    if (!clientId) return [];
    return Clients.all.filter(c => c.is_guest && c.linked_client_id === clientId);
  },

  openLinkGuest(guestId) {
    const g = Clients.all.find(c => c.id === guestId);
    if (!g) return;
    const candidates = Clients._linkCandidates(guestId);
    if (!candidates.length) {
      App.toast('⚠️ No clients on the roster to link to yet', 'var(--yellow)');
      return;
    }
    const first = g.full_name.split(' ')[0];
    App.openModal(`
      <div class="modal-title">🔗 Link ${App.esc(first)} to a client</div>
      <div style="font-size:12px;color:var(--text2);line-height:1.6;margin-bottom:14px;">
        ${App.esc(first)} attended on someone else's behalf. Pick the client this showing really belongs to. The offer, pipeline and stage all run under that client. ${App.esc(first)} stays a guest.
      </div>
      <div class="form-group">
        <label class="form-label">Client they are standing in for *</label>
        <select class="form-input form-select" id="lg-client">
          <option value="">-- Select client --</option>
          ${candidates.map(c => `<option value="${c.id}">${App.esc(c.full_name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Relationship <span style="color:var(--text2);font-weight:400;">(optional)</span></label>
        <input class="form-input" id="lg-rel" placeholder="Sister, husband, business partner...">
      </div>
      <label style="display:flex;gap:10px;align-items:flex-start;padding:12px;background:var(--bg);border-radius:8px;margin-bottom:14px;cursor:pointer;">
        <input type="checkbox" id="lg-cc" checked style="margin-top:2px;">
        <span style="font-size:12px;line-height:1.5;">
          <span class="fw-700">Copy ${App.esc(first)} on emails to this client</span><br>
          <span style="color:var(--text2);">Added as CC on anything addressed to the client. You can still change or clear it on each email in Approvals.</span>
        </span>
      </label>
      <button class="btn btn-primary btn-block" onclick="Clients.saveGuestLink('${guestId}')">🔗 Link and continue</button>
      <div id="lg-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
  },

  async saveGuestLink(guestId) {
    const msgEl    = document.getElementById('lg-msg');
    const clientId = document.getElementById('lg-client')?.value;
    const rel      = document.getElementById('lg-rel')?.value.trim() || null;
    const cc       = !!document.getElementById('lg-cc')?.checked;
    if (!clientId) {
      if (msgEl) { msgEl.style.color = 'var(--red)'; msgEl.textContent = '⚠️ Pick the client first'; }
      return;
    }
    const { data, error } = await db.from('clients').update({
      linked_client_id: clientId,
      linked_at: new Date().toISOString(),
      link_relationship: rel,
      cc_on_emails: cc
    }).eq('id', guestId).eq('is_guest', true).select();

    if (error) {
      if (msgEl) { msgEl.style.color = 'var(--red)'; msgEl.textContent = '⚠️ ' + error.message; }
      return;
    }
    if (!data?.length) {
      if (msgEl) { msgEl.style.color = 'var(--red)'; msgEl.textContent = '⚠️ Only a guest can be linked to a client'; }
      return;
    }

    const guest  = data[0];
    const client = Clients.all.find(c => c.id === clientId);
    Object.assign(Clients.all.find(c => c.id === guestId) || {}, {
      linked_client_id: clientId, linked_at: guest.linked_at,
      link_relationship: rel, cc_on_emails: cc
    });
    await App.logActivity('GUEST_LINKED', guest.full_name, guest.email || null,
      `${guest.full_name} stands in for ${client?.full_name || 'a client'}${rel ? ` (${rel})` : ''}`, clientId);

    App.closeModal();
    App.toast(`🔗 ${guest.full_name.split(' ')[0]} now stands in for ${(client?.full_name || '').split(' ')[0]}`, 'var(--green)');
    await Clients.load();
    // Straight into the offer for the real buyer — this is the whole reason
    // the link gets made, so don't make Maxwell go find them.
    if (client && typeof Offers !== 'undefined') {
      setTimeout(() => Offers.openAddForClient(client.id, client.full_name), 300);
    }
  },

  async unlinkGuest(guestId) {
    const g = Clients.all.find(c => c.id === guestId);
    if (!confirm(`Unlink ${g?.full_name || 'this guest'}? Offers already filed under the client stay where they are.`)) return;
    const { error } = await db.from('clients').update({
      linked_client_id: null, linked_at: null, link_relationship: null, cc_on_emails: false
    }).eq('id', guestId);
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    Object.assign(Clients.all.find(c => c.id === guestId) || {}, {
      linked_client_id: null, linked_at: null, link_relationship: null, cc_on_emails: false
    });
    App.closeModal();
    App.toast('🔗 Link removed');
    Clients.load();
  },

  // The per-link copy switch. The per-email switch is the CC box in Approvals.
  async toggleGuestCc(guestId) {
    const g = Clients.all.find(c => c.id === guestId);
    if (!g) return;
    const next = !g.cc_on_emails;
    const { error } = await db.from('clients').update({ cc_on_emails: next }).eq('id', guestId);
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    g.cc_on_emails = next;
    App.toast(next ? `📧 ${g.full_name.split(' ')[0]} will be copied` : `📧 ${g.full_name.split(' ')[0]} will not be copied`);
    Clients.openDetail(g.linked_client_id || guestId);
  },

  // The guest card shown on the viewing detail and on the guest's own record.
  // Two states: unlinked (choose a path) and linked (work the client's file).
  guestCardHTML(guest) {
    if (!guest?.is_guest) return '';
    const first = App.esc(guest.full_name.split(' ')[0]);
    const principal = guest.linked_client_id
      ? Clients.all.find(c => c.id === guest.linked_client_id)
      : null;

    if (principal) {
      const pName = App.esc(principal.full_name);
      return `
      <div class="card2" style="padding:12px;margin-bottom:12px;border-color:var(--accent2);">
        <div style="display:flex;gap:10px;align-items:center;">
          <span style="font-size:18px;">🔗</span>
          <div style="flex:1;min-width:0;">
            <div class="fw-700" style="font-size:13px;">${App.esc(guest.full_name)} is standing in for ${pName}</div>
            <div style="font-size:12px;color:var(--text2);">${guest.link_relationship ? App.esc(guest.link_relationship) + ' · ' : ''}Stays a guest. Offers, pipeline and stage run under ${pName}.</div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
          <button class="btn2 btn2-primary" style="justify-content:center;" onclick="App.closeModal();Offers.openAddForClient('${principal.id}','${App.escAttr(principal.full_name)}')">📄 Offer for ${App.esc(principal.full_name.split(' ')[0])}</button>
          <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="App.closeModal();setTimeout(()=>Clients.openDetail('${principal.id}'),300)">👤 Open record</button>
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:8px;">
          <button class="btn2 btn2-ghost btn2-sm" style="flex:1;justify-content:center;" onclick="Clients.toggleGuestCc('${guest.id}')">${guest.cc_on_emails ? '📧 Copied on emails · on' : '📧 Copied on emails · off'}</button>
          <button class="btn2 btn2-ghost btn2-sm" style="flex:none;" onclick="Clients.unlinkGuest('${guest.id}')">Unlink</button>
        </div>
      </div>`;
    }

    return `
      <div class="card2" style="padding:12px;margin-bottom:12px;border-color:var(--accent2);">
        <div style="display:flex;gap:10px;align-items:center;">
          <span style="font-size:18px;">✨</span>
          <div style="flex:1;min-width:0;">
            <div class="fw-700" style="font-size:13px;">${App.esc(guest.full_name)} is a guest</div>
            <div style="font-size:12px;color:var(--text2);">Not on your roster. If they came for someone else, link them to that client and the offer runs under that client instead.</div>
          </div>
        </div>
        <button class="btn2 btn2-primary" style="justify-content:center;width:100%;margin-top:10px;" onclick="Clients.openLinkGuest('${guest.id}')">🔗 Link to an existing client</button>
        <button class="btn2 btn2-ghost" style="justify-content:center;width:100%;margin-top:8px;" onclick="Clients.promoteGuest('${guest.id}')">⭐ ${first} is the buyer, promote to client</button>
      </div>`;
  },

  // Mirror of the guest card, shown on the CLIENT's record: who is standing in
  // for them, and whether that person is being copied.
  proxyCardHTML(client) {
    if (!client || client.is_guest) return '';
    const guests = Clients.linkedGuestsFor(client.id);
    if (!guests.length) return '';
    return `
      <div class="card2" style="margin-top:12px;padding:12px;border-color:var(--accent2);">
        <div class="fw-700" style="font-size:13px;">🔗 Standing in for ${App.esc(client.full_name.split(' ')[0])}</div>
        ${guests.map(g => `
        <div style="display:flex;gap:8px;align-items:center;margin-top:8px;">
          <div style="flex:1;min-width:0;">
            <div class="fw-700" style="font-size:13px;">${App.esc(g.full_name)}${g.link_relationship ? ` <span style="font-weight:400;color:var(--text2);">· ${App.esc(g.link_relationship)}</span>` : ''}</div>
            <div style="font-size:12px;color:var(--text2);">${g.email ? App.esc(g.email) : 'No email on file'} · guest</div>
          </div>
          <button class="btn2 btn2-ghost btn2-sm" style="flex:none;" onclick="Clients.toggleGuestCc('${g.id}')">${g.cc_on_emails ? '📧 Copied' : '📧 Not copied'}</button>
        </div>`).join('')}
        <div style="font-size:11px;color:var(--text2);margin-top:8px;">Copied addresses land in the CC box of every email to ${App.esc(client.full_name.split(' ')[0])}, where you can still change or clear them before sending.</div>
      </div>`;
  },

  async openDetail(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    const { count: vc } = await db.from('viewings').select('*',{count:'exact',head:true}).eq('client_id',id);
    const { count: oc } = await db.from('offers').select('*',{count:'exact',head:true}).eq('client_id',id);

    // Financing snapshot from the broker's lane (matched by email). Show ONLY the
    // 3 shared fields — amount, status, rate-hold. Nothing else crosses over.
    let fin = null;
    if (c.email) {
      const { data: frs } = await db.from('broker_referral_requests')
        .select('snapshot_max_amount,snapshot_status,snapshot_rate_hold,snapshot_updated_at')
        .eq('agent_id', currentAgent.id).ilike('client_email', c.email)
        .order('snapshot_updated_at', { ascending: false, nullsFirst: false }).limit(1)
        .then(x => x, () => ({ data: [] }));
      if (frs && frs.length && (frs[0].snapshot_status || frs[0].snapshot_max_amount != null)) fin = frs[0];
    }
    // A seller's home lives on its walkthrough record (the property file: the
    // walkthrough, prep visits, the agreed record). Surfaced here so Maxwell
    // never has to go back through Form Responses to find it.
    const { data: wts } = await db.from('walkthroughs')
      .select('id, property_address, status').eq('client_id', id).is('archived_at', null)
      .order('created_at', { ascending: false }).limit(3)
      .then(x => x, () => ({ data: [] }));
    const _wtStat = { draft: 'Walkthrough in progress', sent_to_seller: 'Sent to seller for review', seller_reviewed: 'Seller has reviewed', certified: 'Consultation complete' };
    const sellHTML = (wts || []).map(w => `
      <div class="card2" style="margin-top:12px;padding:14px;border:1px solid var(--accent2);">
        <div class="fw-800" style="font-size:14px;">🏡 Selling: ${App.esc(w.property_address)}</div>
        <div style="font-size:12px;color:var(--text2);margin:3px 0 10px;">${_wtStat[w.status] || 'Walkthrough'}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button class="btn2 btn2-primary" style="justify-content:center;" onclick="App.closeModal();App.switchTab('walkthrough');Walkthrough.open('${w.id}')">📂 Open property file</button>
          <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="PrepVisit.bookFrom('${w.id}')">🧽 Book prep visit</button>
        </div>
      </div>`).join('');
    const _finStat = { pre_approved:'Pre-approved', conditional:'Conditional', soft_prequal:'Soft pre-qual', declined:'Declined' };
    const finHTML = fin ? `
      <div class="card2" style="margin-top:12px;padding:14px;border:1px solid var(--green);">
        <div class="fw-800" style="font-size:14px;margin-bottom:10px;color:var(--green);">🏦 Financing (from your broker)</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
          <div><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.4px;">Max amount</div><div class="fw-800" style="font-size:16px;">${fin.snapshot_max_amount!=null?'$'+Number(fin.snapshot_max_amount).toLocaleString():'not set'}</div></div>
          <div><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.4px;">Status</div><div class="fw-800" style="font-size:16px;">${fin.snapshot_status?(_finStat[fin.snapshot_status]||fin.snapshot_status):'not set'}</div></div>
          <div><div style="font-size:10px;color:var(--text2);text-transform:uppercase;letter-spacing:.4px;">Rate hold</div><div class="fw-800" style="font-size:16px;">${fin.snapshot_rate_hold?App.fmtDate(fin.snapshot_rate_hold):'not set'}</div></div>
        </div>
        ${fin.snapshot_updated_at?`<div style="font-size:11px;color:var(--text3);margin-top:9px;">Updated ${App.fmtDate(fin.snapshot_updated_at)} by your broker</div>`:''}
      </div>` : '';

    // Phase 2.B.4: stage pill uses same variant mapping as the Clients list
    // (see Clients.render) so detail + list stay visually consistent.
    // Closed → green, Fell Through → red, Under Contract → coral.
    const stage = c.stage || 'Searching';
    const stageVariant = stage === 'Closed'         ? 'pill2-green'
                       : stage === 'Fell Through'   ? 'pill2-red'
                       : stage === 'Closing'        ? 'pill2-indigo'
                       : stage === 'Conditions'     ? 'pill2-amber'
                       : stage === 'Under Contract' ? 'pill2-coral'
                       : stage === 'Accepted'       ? 'pill2-green'
                       : stage === 'Offers'         ? 'pill2-indigo'
                       : stage === 'Viewings'       ? 'pill2-neutral'
                       : /* Searching */              'pill2-neutral';

    App.openModal(`
      <div class="card2" style="padding:16px;margin-bottom:12px;">
        <div class="card2-header">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="client-avatar" style="background:${App.avatarColor(c.full_name)};width:52px;height:52px;font-size:20px;">
              ${App.initials(c.full_name)}
            </div>
            <div>
              <div class="card2-title" style="font-size:18px;">${c.full_name}</div>
              <div class="card2-sub">${stage}</div>
            </div>
          </div>
          <span class="pill2 ${stageVariant}">${stage}</span>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px;">
        <div class="card2" style="padding:12px 8px;text-align:center;">
          <div class="fw-800" style="font-size:20px;color:var(--accent2);">${vc||0}</div>
          <div style="font-size:11px;color:var(--text2);">Viewings</div>
        </div>
        <div class="card2" style="padding:12px 8px;text-align:center;">
          <div class="fw-800" style="font-size:20px;color:var(--purple);">${oc||0}</div>
          <div style="font-size:11px;color:var(--text2);">Offers</div>
        </div>
        <div class="card2" style="padding:12px 8px;text-align:center;">
          <div class="fw-800" style="font-size:20px;color:var(--green);">${c.status||'Active'}</div>
          <div style="font-size:11px;color:var(--text2);">Status</div>
        </div>
      </div>
      ${sellHTML}
      <div class="divider"></div>
      ${c.email ? `<div class="activity-row"><span style="font-size:18px;">📧</span><div><div class="activity-title">Email</div><div class="activity-meta">${c.email}</div></div></div>` : ''}
      ${c.phone ? `<div class="activity-row"><span style="font-size:18px;">📞</span><div><div class="activity-title">Phone</div><div class="activity-meta">${c.phone}</div></div></div>` : ''}
      ${c.comm_style && c.comm_style !== 'standard' ? `<div class="activity-row"><span style="font-size:18px;">✍️</span><div><div class="activity-title">Writes to them</div><div class="activity-meta">${App.esc(Clients.COMM_STYLES[c.comm_style] || c.comm_style)}</div></div></div>` : ''}
      ${c.price_range ? `<div class="activity-row"><span style="font-size:18px;">💰</span><div><div class="activity-title">Budget</div><div class="activity-meta">${c.price_range}</div></div></div>` : ''}
      ${c.city ? `<div class="activity-row"><span style="font-size:18px;">📍</span><div><div class="activity-title">Area</div><div class="activity-meta">${c.city}</div></div></div>` : ''}
      ${c.notes ? `<div class="card2" style="margin-top:12px;padding:12px;"><div style="font-size:11px;color:var(--text2);margin-bottom:4px;">NOTES</div><div style="font-size:13px;">${c.notes}</div></div>` : ''}
      <div id="client-events-${c.id}"></div>
      ${Clients.prefillCardHTML(c)}
      ${finHTML}
      ${c.is_guest ? `<div style="margin-top:12px;">${Clients.guestCardHTML(c)}</div>` : Clients.proxyCardHTML(c)}
      <div class="card2" style="margin-top:12px;padding:12px;">
        <div class="fw-800" style="font-size:14px;margin-bottom:8px;">📁 Client Folder</div>
        <div id="client-folder-${c.id}"><div style="font-size:12px;color:var(--text2);">Loading…</div></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:16px;">
        <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="Viewings.openAddForClient('${c.id}','${c.full_name}')">📅 Book Viewing</button>
        <button class="btn2 btn2-primary" style="justify-content:center;" onclick="Offers.openAddForClient('${c.id}','${c.full_name}')">📄 Add Offer</button>
      </div>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;border-color:var(--accent2);color:var(--accent2);" onclick="Clients.sendIntakeInvite('${c.id}')">📨 Send intake form (they're coming back)</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;" onclick="Clients.openEdit('${c.id}')">✏️ Edit Client</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;border-color:var(--accent);color:var(--accent);" onclick="App.closeModal();Reviews.requestSearch('${c.id}')">📨 Mid-search Check-in</button>
      <button class="btn2 btn2-primary" style="width:100%;justify-content:center;margin-top:8px;" onclick="App.closeModal();Clients.sendWelcome('${c.id}')">📧 Send Welcome Email</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;border-color:var(--accent2);color:var(--accent2);" onclick="App.closeModal();Clients.sendBrokerIntro('${c.id}')">🏦 Send to mortgage broker</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;" onclick="Clients.transferToBroker('${c.id}')">🔄 Transfer to my broker's lane</button>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
        <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="App.closeModal();Clients.archive('${c.id}','${App.escAttr(c.full_name)}')">🗂 Archive</button>
        <button class="btn2 btn2-coral" style="justify-content:center;" onclick="App.closeModal();Clients.confirmDelete('${c.id}','${App.escAttr(c.full_name)}')">🗑 Delete</button>
      </div>
    `);
    if (typeof ClientDocs !== 'undefined') ClientDocs.load(id);
    if (typeof Gatherings !== 'undefined') Gatherings.clientLine(id);
  },

  // Transfer a client into your mortgage broker's lane (e.g. their other broker
  // fell through). Appears as an active client in the broker's portal.
  async transferToBroker(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    if (!(currentAgent && currentAgent.broker_email)) { App.toast('⚠️ Save your broker in Settings → Mortgage Broker Referral first.', 'var(--yellow)'); return; }
    // Resolve the broker's login from the saved broker email (the active broker).
    const { data: bk } = await db.from('agents').select('id')
      .eq('role', 'broker').ilike('email', currentAgent.broker_email).limit(1);
    const brokerId = (bk && bk[0] && bk[0].id) || null;
    if (!brokerId) { App.toast('⚠️ Your saved broker has no portal login yet. Set it up in Settings.', 'var(--yellow)'); return; }
    if (!confirm(`Transfer ${c.full_name} to your mortgage broker's lane?\n\nThey'll appear as an active client in the broker's portal.`)) return;
    const token = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
    const { error } = await db.from('broker_referral_requests').insert({
      agent_id: currentAgent.id, broker_id: brokerId, client_id: c.id,
      client_name: c.full_name || null, client_email: c.email || null, client_phone: c.phone || null,
      token, status: 'approved', source: 'transfer', approved_by: 'maxwell', approved_at: new Date().toISOString(),
      deal_stage: c._derivedStage || c.stage || 'Searching'
    });
    if (error) {
      if (error.code === '23505' || /duplicate|unique/i.test(error.message || '')) App.toast('Already in your broker\'s lane', 'var(--yellow)');
      else App.toast('⚠️ ' + error.message, 'var(--red)');
      return;
    }
    App.toast('🔄 Transferred to your broker', 'var(--green)');
    App.closeModal();
  },

  // Push the current derived deal stage onto any referral shared with the broker,
  // so his portal shows where each shared client stands (Under Contract, Closed…).
  // Fire-and-forget from Clients.load(); the broker can't read clients/pipeline.
  async syncBrokerStages(clients) {
    if (!currentAgent?.id || !clients || !clients.length) return;
    const { data: refs } = await db.from('broker_referral_requests')
      .select('id,client_id,deal_stage').eq('agent_id', currentAgent.id).not('client_id', 'is', null)
      .then(x => x, () => ({ data: [] }));
    if (!refs || !refs.length) return;
    const stageById = {};
    clients.forEach(c => { stageById[c.id] = c._derivedStage || c.stage || 'Searching'; });
    for (const r of refs) {
      const s = stageById[r.client_id];
      if (s && s !== r.deal_stage) {
        await db.from('broker_referral_requests').update({ deal_stage: s }).eq('id', r.id);
      }
    }
  },

  // Self-healing stage sync. The TRUE stage is derived from live activity
  // (pipeline → offers → viewings); this writes that derived value back onto
  // the stored clients.stage column whenever they disagree, so EVERY screen —
  // including any that read the raw column — stays accurate, and a manual stage
  // that has fallen out of date is corrected to match where the deal really is.
  // Only drifted rows are touched (steady state writes nothing). updated_at is
  // deliberately left alone so a stage correction never looks like fresh contact.
  // Fire-and-forget, non-blocking.
  async reconcileStages(clients) {
    if (!currentAgent?.id || !clients || !clients.length) return;
    const drift = clients.filter(c => c._derivedStage && c._derivedStage !== c.stage);
    for (const c of drift) {
      try {
        await db.from('clients').update({ stage: c._derivedStage }).eq('id', c.id);
        c.stage = c._derivedStage; // keep the in-memory copy consistent
      } catch (e) { console.warn('[stage sync] skipped', c.id, e?.message || e); }
    }
  },

  async openEdit(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;

    // Load existing stakeholder contacts for this client (if any)
    const { data: contacts } = await db.from('client_contacts')
      .select('role, name, email, phone')
      .eq('client_id', id);
    const byRole = {};
    (contacts || []).forEach(r => { byRole[r.role] = r; });
    const get = (role, field) => (byRole[role]?.[field] || '');

    const stakeRow = (role, label, icon) => `
      <div style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:8px;">
        <div style="font-size:11px;font-weight:700;color:var(--accent);margin-bottom:6px;letter-spacing:.06em;">
          ${icon} ${label.toUpperCase()}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <input class="form-input" id="ce-${role}-name"  placeholder="Name"  value="${App.esc(get(role,'name'))}"  style="font-size:13px;padding:8px;">
          <input class="form-input" id="ce-${role}-email" placeholder="Email" type="email" value="${App.esc(get(role,'email'))}" style="font-size:13px;padding:8px;">
        </div>
        <input class="form-input" id="ce-${role}-phone" placeholder="Phone (optional)" value="${App.esc(get(role,'phone'))}" style="font-size:13px;padding:8px;margin-top:6px;">
      </div>`;

    App.openModal(`
      <div class="modal-title">✏️ Edit Client</div>
      <div class="form-group">
        <label class="form-label">Full Name *</label>
        <input class="form-input" id="ce-name" value="${c.full_name||''}">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Email</label>
          <input class="form-input" id="ce-email" type="email" value="${c.email||''}">
        </div>
        <div class="form-group">
          <label class="form-label">Phone</label>
          <input class="form-input" id="ce-phone" value="${c.phone||''}">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Stage</label>
        <select class="form-input form-select" id="ce-stage">
          ${['Searching','Viewings','Offers','Accepted','Conditions','Closing'].map(s=>
            `<option ${c.stage===s?'selected':''}>${s}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">They are</label>
        <select class="form-input form-select" id="ce-type">
          ${[['buyer','Buying'],['seller','Selling'],['both','Buying and selling']].map(([k,v])=>
            `<option value="${k}" ${(c.client_type||'buyer')===k?'selected':''}>${v}</option>`).join('')}
        </select>
      </div>
      ${Clients.commStyleField('ce-style', c.comm_style)}
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Min Budget ($)</label>
          <input class="form-input" id="ce-bmin" type="number" value="${c.budget_min!=null?c.budget_min:''}">
        </div>
        <div class="form-group">
          <label class="form-label">Max Budget ($)</label>
          <input class="form-input" id="ce-bmax" type="number" value="${c.budget_max!=null?c.budget_max:''}">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Pre-Approval Status</label>
        <select class="form-input form-select" id="ce-preapproval">
          ${['','Yes — fully pre-approved','In progress','Not yet — need guidance','Paying cash'].map(o=>
            `<option value="${o}" ${(c.preapproval||'')===o?'selected':''}>${o||'— Not set —'}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Notes</label>
        <textarea class="form-input" id="ce-notes" rows="3">${c.notes||''}</textarea>
      </div>

      <!-- Partner buying with them (role co_buyer, see cobuyer.js) -->
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:4px;">
          💑 Buying With a Partner
        </div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:10px;font-style:italic;">
          Leave empty if buying alone. The lawyer email names both of them as joint purchasers and copies both.
        </div>
        ${stakeRow('co_buyer', 'Partner / Co-Buyer', '💑')}
      </div>

      <!-- Someone copied on every email to this client (role family_copy) -->
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:4px;">
          📨 Also Copy On Every Email
        </div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:10px;font-style:italic;">
          A sister, parent or anyone else who should get every email you send this client. They are copied (CC) automatically, and you can untick them on any single email in Approvals. Leave empty for no one.
        </div>
        ${stakeRow('family_copy', 'Also copy (e.g. sister)', '📨')}
      </div>

      <!-- Their Stakeholders — saved once, reused on every deal -->
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:4px;">
          👥 Their Stakeholders
        </div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:10px;font-style:italic;">
          Save each contact once — every future deal pre-fills the Add-Stakeholder modal.
        </div>
        ${stakeRow('mortgage_broker', 'Mortgage Broker', '🏦')}
        ${stakeRow('lawyer',          'Lawyer / Notary', '⚖️')}
        ${stakeRow('inspector',       'Inspector',       '🔍')}
        ${stakeRow('builder',         'Builder',         '🏗️')}
      </div>

      <!-- Assisting agent — another agent helping on this file. Sees nothing
           about this client unless you tick "copy" on an email in Approvals. -->
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:4px;">
          🤝 Assisting Agent
        </div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:10px;font-style:italic;">
          Nothing is shared automatically. Each email in Approvals gets a box to copy them, unticked. Leave all fields empty and save to remove them.
        </div>
        ${stakeRow('assisting_agent', 'Assisting Agent', '🤝')}
        ${byRole.assisting_agent?.email ? `<button class="btn2 btn2-ghost" style="width:100%;justify-content:center;" onclick="Clients.composeToAssist('${c.id}')">📎 Send ${App.esc(byRole.assisting_agent.name || 'them')} documents</button>` : ''}
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px;">
        <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="Clients.archive('${c.id}','${App.escAttr(c.full_name)}')">🗂 Archive</button>
        <button class="btn2 btn2-primary" style="justify-content:center;" onclick="Clients.update('${c.id}')">💾 Save</button>
      </div>
      <div id="ce-status" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
  },

  // ── Assisting agent: send documents on purpose ─────────────────────────────
  // The only other way they hear anything is a ticked copy in Approvals. This
  // goes through Approvals too, so it still waits for Maxwell's Approve. The
  // deal's own documents are offered unticked, the same files stakeholders get.
  async composeToAssist(clientId) {
    const c = Clients.all.find(x => x.id === clientId);
    const { data: helper } = await db.from('client_contacts')
      .select('name, email').eq('client_id', clientId).eq('role', 'assisting_agent').maybeSingle();
    if (!helper?.email) { App.toast('⚠️ Save an assisting agent with an email first', 'var(--yellow)'); return; }
    const { data: deals } = await db.from('pipeline').select('id').eq('client_id', clientId);
    const dealIds = (deals || []).map(d => d.id);
    let docs = [];
    if (dealIds.length) {
      const { data } = await db.from('deal_documents')
        .select('id, file_name, file_path, doc_type').in('pipeline_id', dealIds)
        .order('created_at', { ascending: false });
      docs = data || [];
    }
    Clients._assistDocs = docs;
    const first = (c?.full_name || 'the client').split(' ')[0];
    App.openModal(`
      <div class="modal-title">📎 Send to ${App.esc(helper.name || 'assisting agent')}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:12px;">✉️ ${App.esc(helper.email)} · Assisting agent on ${App.esc(c?.full_name || 'this client')}</div>
      <div class="form-group">
        <label class="form-label">Subject</label>
        <input class="form-input" id="ca-subject" value="${App.esc('Documents: ' + first + ' file')}">
      </div>
      <div class="form-group">
        <label class="form-label">Message</label>
        <textarea class="form-input" id="ca-body" rows="6" placeholder="What you need them to do with these"></textarea>
      </div>
      ${docs.length ? `
      <div class="form-group">
        <label class="form-label">Deal documents (tick what they may see)</label>
        ${docs.map((d, i) => `
          <label style="display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;font-size:13px;cursor:pointer;">
            <input type="checkbox" id="ca-doc-${i}"> 📄 ${App.esc(d.file_name || d.doc_type || 'Document')}
          </label>`).join('')}
      </div>` : ''}
      <div class="form-group">
        <label class="form-label">Other files</label>
        <input type="file" id="ca-files" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="font-size:12px;color:var(--text2);">
      </div>
      <div style="font-size:11px;color:var(--text3);margin-bottom:12px;font-style:italic;">Goes to Approvals first. Nothing reaches them until you tap Approve.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-primary" onclick="Clients.queueToAssist('${clientId}')">Queue for approval</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
      <div id="ca-status" style="text-align:center;margin-top:8px;font-size:12px;"></div>
    `);
    Clients._assistHelper = helper;
  },

  async queueToAssist(clientId) {
    const st = document.getElementById('ca-status');
    const helper = Clients._assistHelper;
    const c = Clients.all.find(x => x.id === clientId);
    const subject = document.getElementById('ca-subject')?.value.trim();
    const bodyText = document.getElementById('ca-body')?.value.trim() || '';
    if (!helper?.email || !subject) { st.style.color = 'var(--red)'; st.textContent = '⚠️ Subject is required'; return; }
    st.style.color = 'var(--text2)'; st.textContent = 'Preparing files...';
    const toB64 = blob => new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = e => res(String(e.target.result).split(',')[1]);
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
    const files = [];
    // Ticked deal documents: the deal-docs bucket is private, so download as Maxwell.
    for (const [i, d] of (Clients._assistDocs || []).entries()) {
      if (!document.getElementById(`ca-doc-${i}`)?.checked) continue;
      const { data: blob, error } = await db.storage.from('deal-docs').download(d.file_path);
      if (error || !blob) { st.style.color = 'var(--red)'; st.textContent = `❌ Couldn't load ${d.file_name || 'a document'}. Nothing was queued.`; return; }
      files.push({ filename: d.file_name || 'document.pdf', mime_type: blob.type || 'application/octet-stream', data: await toB64(blob) });
    }
    for (const f of Array.from(document.getElementById('ca-files')?.files || [])) {
      if (f.size > 20 * 1024 * 1024) { App.toast(`⚠️ ${f.name} is over 20 MB, skipped`, 'var(--yellow)'); continue; }
      files.push({ filename: f.name, mime_type: f.type || 'application/octet-stream', data: await toB64(f) });
    }
    const { plainSig, fullBody } = EmailSend.buildSignedBody(bodyText, '', null);
    const html = EmailSend.wrapHtml(bodyText, plainSig, '');
    st.textContent = 'Sending to Approvals...';
    const ok = await Notify.queue('Assisting Agent', clientId, helper.name || 'Assisting agent', helper.email,
      subject, fullBody, null, html, null, null, files.length ? files : null);
    if (ok === false) { st.style.color = 'var(--red)'; st.textContent = '❌ Could not queue it'; return; }
    App.logActivity('EMAIL_QUEUED', helper.name || 'Assisting agent', helper.email,
      `Assisting agent email queued for ${c?.full_name || 'client'}: ${subject}${files.length ? ` (${files.length} file${files.length > 1 ? 's' : ''})` : ''}`, clientId);
    App.closeModal();
    App.toast('✅ Queued in Approvals. Tap Approve to send.', 'var(--green)');
    if (typeof Notify !== 'undefined' && Notify.updateBadge) Notify.updateBadge();
  },

  async update(id) {
    const st = document.getElementById('ce-status');
    st.textContent = 'Saving...';
    // Budget columns already exist on clients, so they go in the main update.
    const parseNum = (v) => { const n = Number(String(v||'').replace(/[^0-9.]/g,'')); return Number.isFinite(n) && n > 0 ? n : null; };
    const { error } = await db.from('clients').update({
      full_name: document.getElementById('ce-name').value.trim(),
      email: document.getElementById('ce-email').value.trim(),
      phone: document.getElementById('ce-phone').value.trim(),
      stage: document.getElementById('ce-stage').value,
      budget_min: parseNum(document.getElementById('ce-bmin')?.value),
      budget_max: parseNum(document.getElementById('ce-bmax')?.value),
      notes: document.getElementById('ce-notes').value.trim(),
      client_type: document.getElementById('ce-type')?.value || 'buyer',
      updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) { st.style.color='var(--red)'; st.textContent = error.message; return; }

    // Communication style (migration 113), best-effort like pre-approval below.
    const comm_style = document.getElementById('ce-style')?.value || 'standard';
    const { error: csErr } = await db.from('clients').update({ comm_style }).eq('id', id);
    if (csErr) console.warn('Communication style not saved. Run migration 113_sale_condition_and_comm_style.sql:', csErr.message);

    // Pre-approval lives in a column added by migration 049. Write it
    // separately + best-effort, so if that migration hasn't been run yet the
    // main save above still succeeds (we just log a hint).
    const preapproval = document.getElementById('ce-preapproval')?.value || null;
    const { error: paErr } = await db.from('clients').update({ preapproval }).eq('id', id);
    if (paErr) console.warn('Pre-approval not saved — run migration 049_client_preapproval.sql:', paErr.message);

    // Upsert any stakeholder contacts entered. Skip empty rows.
    const roles = ['co_buyer','family_copy','mortgage_broker','lawyer','inspector','builder','assisting_agent'];
    // An emptied assisting agent is a removal, not a skip: otherwise the old
    // agent would keep being offered copies after Maxwell cleared them.
    const assistEmpty = ['name','email','phone'].every(f => !(document.getElementById(`ce-assisting_agent-${f}`)?.value.trim()));
    if (assistEmpty) {
      const { error: dErr } = await db.from('client_contacts').delete().eq('client_id', id).eq('role', 'assisting_agent');
      if (dErr) console.warn('assisting agent remove:', dErr);
    }
    // Same for the partner: emptied means they are no longer buying together
    if (['name','email','phone'].every(f => !(document.getElementById(`ce-co_buyer-${f}`)?.value.trim()))) {
      const { error: pErr } = await db.from('client_contacts').delete().eq('client_id', id).eq('role', 'co_buyer');
      if (pErr) console.warn('co-buyer remove:', pErr);
    }
    // And the "also copy" person: emptied means stop copying them
    if (['name','email','phone'].every(f => !(document.getElementById(`ce-family_copy-${f}`)?.value.trim()))) {
      const { error: fErr } = await db.from('client_contacts').delete().eq('client_id', id).eq('role', 'family_copy');
      if (fErr) console.warn('also-copy remove:', fErr);
    }
    const contactRows = roles.map(role => {
      const name  = document.getElementById(`ce-${role}-name`)?.value.trim()  || '';
      const email = document.getElementById(`ce-${role}-email`)?.value.trim() || '';
      const phone = document.getElementById(`ce-${role}-phone`)?.value.trim() || '';
      if (!name && !email && !phone) return null;  // skip empty
      return {
        client_id: id, agent_id: currentAgent.id, role,
        name: name || null, email: email || null, phone: phone || null,
        updated_at: new Date().toISOString()
      };
    }).filter(Boolean);
    if (contactRows.length) {
      // upsert by (client_id, role) unique key
      const { error: cErr } = await db.from('client_contacts')
        .upsert(contactRows, { onConflict: 'client_id,role' });
      if (cErr) console.warn('client_contacts upsert:', cErr);
    }
    // Sync any pending approval emails for this client with updated name/email
    const newName  = document.getElementById('ce-name').value.trim();
    const newEmail = document.getElementById('ce-email').value.trim();
    const oldClient = Clients.all.find(x => x.id === id);
    if (oldClient) {
      await db.from('approval_queue')
        .update({ client_name: newName, client_email: newEmail, updated_at: new Date().toISOString() })
        .eq('agent_id', currentAgent.id)
        .eq('client_name', oldClient.full_name)
        .eq('status', 'Pending');
    }

    // Keep the original intake submission (Form Responses) in sync with the
    // edit, so the same person never shows two different budgets/contact/etc.
    // client_intake has no client_id — it's matched by the client's OLD email.
    // Best-effort: a failure here never blocks the client save.
    if (oldClient?.email) {
      // NOTE: client_intake has NO budget_min column (budget_min lives only on
      // clients). Including it made the whole update fail with a 42703 column
      // error — which is why the submission never synced. Only set columns that
      // actually exist on client_intake.
      const intakeSync = {
        full_name:  newName,
        email:      newEmail,
        phone:      document.getElementById('ce-phone').value.trim() || null,
        budget_max: parseNum(document.getElementById('ce-bmax')?.value),
        preapproval: document.getElementById('ce-preapproval')?.value || null
      };
      // Match the submission by email — case-insensitive + trimmed (the stored
      // value can differ in case/whitespace). .select() so we can see how many
      // rows actually matched, and surface any error instead of swallowing it.
      const { data: synced, error: inErr } = await db.from('client_intake')
        .update(intakeSync)
        .ilike('email', (oldClient.email || '').trim())
        .select('id');
      if (inErr) {
        console.warn('[intake sync] error:', inErr);
        App.toast('⚠️ Submission sync ERROR: ' + (inErr.message || inErr.code || 'unknown'), 'var(--red)');
      } else if (!synced || !synced.length) {
        console.warn('[intake sync] 0 rows matched for', oldClient.email);
        App.toast('ℹ️ No matching Form Response found for ' + oldClient.email, 'var(--yellow)');
      } else {
        const b = parseNum(document.getElementById('ce-bmax')?.value);
        App.toast(`✅ Submission synced (${synced.length}) — budget now $${(b||0).toLocaleString()}`, 'var(--green)');
      }
    }

    App.closeModal(); App.toast('✅ Client updated!');
    Clients.load(); App.loadOverview();
    if (typeof FormResponses !== 'undefined' && FormResponses.load) FormResponses.load();
  },

  // ── SEND WELCOME EMAIL to existing client ───────────────────────────────────
  async sendWelcome(id) {
    const c = Clients.all.find(x => x.id === id);
    if (!c) return;
    if (!c.email) { App.toast('⚠️ This client has no email on file', 'var(--red)'); return; }
    if (typeof Notify !== "undefined") {
      await Notify.onClientAdded(c, {
        budget_max: c.budget_max || null,
        preferred_areas: c.preferred_areas || c.city || null,
        bedrooms: c.bedrooms || null,
        must_haves: null,
        timeline: null,
        property_types: null
      });
      App.switchTab('approvals');
      App.toast(`📧 Welcome email queued for ${c.full_name} — go approve it!`, 'var(--green)');
    }
  },

  // ── SEND MORTGAGE BROKER INTRO ────────────────────────────────────────────────
  // Manually (re)queue the warm broker intro for an existing client — e.g. when a
  // lender lead was added before the broker email was set. Routes through the same
  // Notify.onBrokerReferral → approval_queue path, so Maxwell approves before send.
  async sendBrokerIntro(id) {
    if (!(currentAgent && currentAgent.broker_email)) {
      App.toast('⚠️ No broker email set. Add it in Settings → Mortgage broker first, then try again.', 'var(--yellow)');
      return;
    }
    let c = Clients.all.find(x => x.id === id);
    if (!c) {
      const { data } = await db.from('clients').select('id, full_name, email').eq('id', id).single();
      c = data;
    }
    if (!c) { App.toast('⚠️ Client not found', 'var(--red)'); return; }
    if (typeof Notify === "undefined" || !Notify.onBrokerReferral) { App.toast('⚠️ Broker referral unavailable', 'var(--red)'); return; }
    const ok = await Notify.onBrokerReferral(c, {});   // template ignores the intake arg
    if (ok) {
      App.switchTab('approvals');
      App.toast(`🏦 Broker intro queued for ${c.full_name} — approve it in Approvals to send.`, 'var(--green)');
    } else {
      App.toast('⚠️ Could not queue the broker intro — check the broker email in Settings.', 'var(--yellow)');
    }
  },

  // ── ARCHIVE (soft delete) ────────────────────────────────────────────────────
  async archive(id, name) {
    if (!confirm(`Archive ${name}?\n\nThey will be moved to the Archive tab. All their viewings, offers and history are preserved. You can restore them anytime.`)) return;
    await db.from('clients').update({
      status: 'Archived',
      archived_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }).eq('id', id);
    App.closeModal();
    App.toast(`🗂 ${name} archived. Tap Archive tab to restore.`, 'var(--accent2)');
    Clients.load();
    App.loadOverview();
  },

  // ── RESTORE from archive ─────────────────────────────────────────────────────
  async restore(id, name) {
    await db.from('clients').update({
      status: 'Active',
      archived_at: null,
      stage: 'Searching',
      updated_at: new Date().toISOString()
    }).eq('id', id);
    App.toast(`✅ ${name} reactivated — ready for a new search!`, 'var(--green)');
    Clients.load();
    App.loadOverview();
  },

  // ── PERMANENT DELETE (full cascade) ──────────────────────────────────────────
  // Removes the client AND everything tied to them — the original intake
  // submission, viewings, offers, pipeline deals (+ their children), saved
  // stakeholder contacts, queued emails, and activity. "Delete everywhere."
  // Best-effort per table so a missing table/column never blocks the delete.
  async permanentDelete(id, name) {
    const ok = await App.requireDeletePin({
      title: 'Delete Client',
      message: `Permanently delete "${name}" and EVERYTHING tied to them — intake submission, viewings, offers, pipeline deals, saved contacts, and queued emails. This cannot be undone. (Use Archive to just hide them.)`
    });
    if (!ok) return;

    const c = Clients.all.find(x => x.id === id);
    const email = c?.email || null;
    const safe = async (label, fn) => {
      try { const res = await fn(); if (res && res.error) console.warn(`[client delete] ${label}:`, res.error.message); }
      catch (e) { console.warn(`[client delete] ${label}:`, e?.message || e); }
    };

    // Pipeline deals for this client + each deal's children (checklist, docs,
    // stakeholders, reviews, commission, etc.) via the shared pipeline cascade.
    try {
      const { data: pRows } = await db.from('pipeline').select('*').eq('client_id', id);
      for (const p of (pRows || [])) {
        if (typeof Pipeline !== 'undefined' && Pipeline._cascadeChildren) {
          await Pipeline._cascadeChildren(p, { deleteOffer: false });
        }
        await safe('pipeline', () => db.from('pipeline').delete().eq('id', p.id));
      }
    } catch (e) { console.warn('[client delete] pipeline lookup:', e?.message || e); }

    // Records keyed by client_id.
    await safe('offers',            () => db.from('offers').delete().eq('client_id', id));
    await safe('viewing_responses', () => db.from('viewing_responses').delete().eq('client_id', id));
    await safe('viewings',          () => db.from('viewings').delete().eq('client_id', id));
    await safe('client_contacts',   () => db.from('client_contacts').delete().eq('client_id', id));
    await safe('client_responses',  () => db.from('client_responses').delete().eq('client_id', id));
    await safe('activity_log',      () => db.from('activity_log').delete().eq('client_id', id));

    // Records keyed by email (the intake submission has no client_id — it's
    // matched on email — so this is the row still showing in Form Responses).
    if (email) {
      await safe('client_intake',  () => db.from('client_intake').delete().eq('email', email));
      await safe('approval_queue', () => db.from('approval_queue').delete().eq('agent_id', currentAgent.id).eq('client_email', email));
    }

    // Finally the client row itself — the only step whose error must surface.
    const { error } = await db.from('clients').delete().eq('id', id);
    if (error) { App.toast(`❌ Error: ${error.message}`, 'var(--red)'); return; }

    App.toast(`🗑 ${name} and all linked records permanently deleted.`, 'var(--red)');
    Clients.load();
    if (typeof FormResponses !== 'undefined' && FormResponses.load) FormResponses.load();
    App.loadOverview();
  },

  confirmDelete(id, name) {
    App.openModal(`
      <div class="modal-title">🗑 Delete Client</div>
      <p style="color:var(--text2);margin-bottom:20px;">Permanently delete <strong>${App.esc(name)}</strong> and <strong>everything tied to them</strong> — intake submission, viewings, offers, pipeline deals, saved contacts, and queued emails? This cannot be undone. Use <strong>Archive</strong> instead to just hide them.</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn2 btn2-ghost" style="justify-content:center;" onclick="App.closeModal()">Cancel</button>
        <button class="btn2 btn2-coral" style="justify-content:center;" onclick="App.closeModal();Clients.permanentDelete('${id}','${App.escAttr(name)}')">🗑 Yes, Delete</button>
      </div>
    `);
  },

  // Legacy method kept for backward compatibility
  async delete(id, name) {
    return Clients.archive(id, name);
  }
};

// ── CLIENT FOLDER (Phase 1) ──────────────────────────────────────────────────
// Per-client document folder. Files live in the private client-docs bucket;
// metadata in client_documents. Rendered inside the client detail modal.
const ClientDocs = {
  _docsById: {},
  CATEGORIES: [
    { key: 'preapproval',    label: 'Pre-Approval' },
    { key: 'offer_letter',   label: 'Offer Letter' },
    { key: 'mls',            label: 'MLS Listing' },
    { key: 'aps',            label: 'Agreement of Purchase & Sale' },
    { key: 'rejected_offer', label: 'Rejected Offer' },
    { key: 'id_kyc',         label: 'ID / KYC' },
    { key: 'intake',         label: 'Intake / Info' },
    { key: 'marketing',      label: 'Marketing / Social Post' },
    { key: 'other',          label: 'Other' },
  ],
  catLabel(k) { return (ClientDocs.CATEGORIES.find(c => c.key === k) || {}).label || k; },

  async load(clientId) {
    const el = document.getElementById('client-folder-' + clientId);
    if (!el) return;
    const { data, error } = await db.from('client_documents')
      .select('*').eq('client_id', clientId).order('created_at', { ascending: false });
    if (error) {
      // Table/bucket not created yet — guide the agent instead of a blank error.
      el.innerHTML = `<div style="font-size:12px;color:var(--yellow);">⚠️ Client folder isn't set up yet — run migration 057 in Supabase. (${error.message || 'table missing'})</div>`;
      return;
    }
    (data || []).forEach(d => { ClientDocs._docsById[d.id] = d; });
    el.innerHTML = ClientDocs.renderList(clientId, data || []);
  },

  renderList(clientId, docs) {
    const upload = `
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:10px;flex-wrap:wrap;">
        <select id="cf-cat-${clientId}" class="form-input" style="flex:1;min-width:120px;font-size:12px;padding:6px;">
          ${ClientDocs.CATEGORIES.map(c => `<option value="${c.key}">${c.label}</option>`).join('')}
        </select>
        <input type="file" id="cf-file-${clientId}" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" style="font-size:12px;flex:2;min-width:140px;">
        <button class="btn2 btn2-primary" style="padding:6px 12px;" onclick="ClientDocs.doUpload('${clientId}')">⬆︎ Upload</button>
      </div>`;
    if (!docs.length) {
      return upload + `<div style="font-size:12px;color:var(--text2);padding:6px 0;">No documents yet. Upload the client's pre-approval, offers, or ID to start their folder.</div>`;
    }
    const zipBtn = `<div style="display:flex;justify-content:flex-end;margin-bottom:6px;"><button class="btn2 btn2-ghost" style="padding:5px 11px;font-size:12px;" onclick="ClientDocs.downloadFolder('${clientId}')">⬇︎ Download Folder (ZIP)</button></div>`;
    const rows = zipBtn + docs.map(d => `
      <div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);">
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:600;">${ClientDocs.catLabel(d.category)}${d.status ? ` · <span style="color:var(--coral);">${d.status}</span>` : ''}</div>
          <div style="font-size:11px;color:var(--text2);overflow:hidden;text-overflow:ellipsis;">${d.file_name || 'file'}${d.property_address ? ' · ' + d.property_address : ''} · ${App.fmtDate ? App.fmtDate(d.created_at) : String(d.created_at || '').slice(0, 10)}</div>
        </div>
        <button class="btn2 btn2-ghost" style="padding:4px 9px;" title="Download" onclick="ClientDocs.download('${d.id}')">⬇︎</button>
        <button class="btn2 btn2-ghost" style="padding:4px 9px;color:var(--red);" title="Remove" onclick="ClientDocs.remove('${d.id}','${clientId}')">🗑</button>
      </div>`).join('');
    return upload + rows;
  },

  async doUpload(clientId) {
    const fileInput = document.getElementById('cf-file-' + clientId);
    const catSel    = document.getElementById('cf-cat-' + clientId);
    const file = fileInput?.files?.[0];
    if (!file) { App.toast('Pick a file first', 'var(--yellow)'); return; }
    if (file.size > 20 * 1024 * 1024) { App.toast('⚠️ File is over 20 MB — too large to store', 'var(--red)'); return; }
    const category = catSel?.value || 'other';
    const user = await App.getAuthUser();
    const uid = user?.id || currentAgent?.id;
    if (!uid) { App.toast('Not signed in', 'var(--red)'); return; }
    const safe = (file.name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${uid}/${clientId}/${Date.now()}-${safe}`;
    App.toast('Uploading…', 'var(--accent2)');
    const { error: upErr } = await db.storage.from('client-docs').upload(path, file);
    if (upErr) { App.toast('⚠️ Upload failed: ' + (upErr.message || 'denied'), 'var(--red)'); return; }
    const { error: insErr } = await db.from('client_documents').insert({
      agent_id: uid, client_id: clientId, category, source: 'manual',
      file_path: path, file_name: file.name, file_size_bytes: file.size,
    });
    if (insErr) { App.toast('⚠️ Save failed: ' + insErr.message, 'var(--red)'); return; }
    App.toast('📁 Added to client folder', 'var(--green)');
    ClientDocs.load(clientId);
  },

  async download(id) {
    const doc = ClientDocs._docsById[id];
    if (!doc) return;
    const { data, error } = await db.storage.from('client-docs').createSignedUrl(doc.file_path, 300);
    if (error || !data?.signedUrl) { App.toast('⚠️ Could not open file', 'var(--red)'); return; }
    window.open(data.signedUrl, '_blank');
  },

  async remove(id, clientId) {
    const doc = ClientDocs._docsById[id];
    if (!doc) return;
    if (!confirm(`Remove "${doc.file_name || 'this file'}" from the client folder?`)) return;
    await db.storage.from('client-docs').remove([doc.file_path]).catch(() => {});
    const { error } = await db.from('client_documents').delete().eq('id', id);
    if (error) { App.toast('⚠️ Delete failed: ' + error.message, 'var(--red)'); return; }
    delete ClientDocs._docsById[id];
    App.toast('Removed from folder', 'var(--text2)');
    ClientDocs.load(clientId);
  },

  // ── ZIP export (Phase 3) — self-contained, no external library ──────────────
  _crcTable: null,
  _crc32(u8) {
    if (!ClientDocs._crcTable) {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
      ClientDocs._crcTable = t;
    }
    const t = ClientDocs._crcTable; let crc = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) crc = (crc >>> 8) ^ t[(crc ^ u8[i]) & 0xFF];
    return (crc ^ 0xFFFFFFFF) >>> 0;
  },
  // Build a valid STORE (uncompressed) ZIP from [{name, data:Uint8Array}].
  // PDFs/images are already compressed, so STORE keeps it simple and dependency-free.
  _makeZip(entries) {
    const enc = new TextEncoder();
    const u16 = n => { const a = new Uint8Array(2); a[0] = n & 255; a[1] = (n >>> 8) & 255; return a; };
    const u32 = n => { const a = new Uint8Array(4); a[0] = n & 255; a[1] = (n >>> 8) & 255; a[2] = (n >>> 16) & 255; a[3] = (n >>> 24) & 255; return a; };
    const local = [], cdir = []; let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.name), crc = ClientDocs._crc32(e.data), sz = e.data.length;
      [u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(sz), u32(sz), u16(name.length), u16(0), name, e.data].forEach(p => local.push(p));
      [u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(sz), u32(sz), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name].forEach(p => cdir.push(p));
      offset += 30 + name.length + sz;
    }
    const cdBytes = cdir.reduce((s, p) => s + p.length, 0);
    const eocd = [u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cdBytes), u32(offset), u16(0)];
    const all = [...local, ...cdir, ...eocd];
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let pos = 0; for (const p of all) { out.set(p, pos); pos += p.length; }
    return new Blob([out], { type: 'application/zip' });
  },

  async downloadFolder(clientId) {
    const { data: list } = await db.from('client_documents')
      .select('*').eq('client_id', clientId).order('created_at', { ascending: true });
    if (!list || !list.length) { App.toast('Folder is empty', 'var(--yellow)'); return; }
    App.toast('Preparing ZIP…', 'var(--accent2)');
    const entries = [], used = {};
    for (const d of list) {
      try {
        const { data: blob, error } = await db.storage.from('client-docs').download(d.file_path);
        if (error || !blob) continue;
        const buf = new Uint8Array(await blob.arrayBuffer());
        let name = `${ClientDocs.catLabel(d.category)} - ${d.file_name || 'file'}`.replace(/[\/\\]/g, '-');
        if (used[name]) { const n = ++used[name]; const dot = name.lastIndexOf('.'); name = dot > 0 ? name.slice(0, dot) + ` (${n})` + name.slice(dot) : name + ` (${n})`; }
        else used[name] = 1;
        entries.push({ name, data: buf });
      } catch (e) { console.warn('[zip] skipped', d.file_name, e?.message || e); }
    }
    if (!entries.length) { App.toast('⚠️ Could not read any files', 'var(--red)'); return; }
    const client = (Clients.all || []).find(c => c.id === clientId);
    const zipName = `${(client?.full_name || 'client').replace(/[^a-zA-Z0-9._-]/g, '_')}-folder.zip`;
    const url = URL.createObjectURL(ClientDocs._makeZip(entries));
    const a = document.createElement('a'); a.href = url; a.download = zipName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    App.toast(`⬇︎ Downloaded ${entries.length} file${entries.length === 1 ? '' : 's'} as ZIP`, 'var(--green)');
  },
};
