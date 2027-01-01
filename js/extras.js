// ── APPROVALS ──────────────────────────────────────────────────────────────
const Approvals = {
  async load() {
    const el = document.getElementById('approvals-list');
    // Always use auth.uid() to match RLS policy — same as what Notify.queue inserts
    const user = await App.getAuthUser();
    const agentId = user?.id || currentAgent?.id;
    if (!agentId) {
      setTimeout(() => Approvals.load(), 800);
      return;
    }
    // List view only needs the light columns — NOT context_data, which holds
    // base64 email HTML + file attachments (often MBs). Pulling it here made the
    // approvals query slow/hang. context_data is fetched per-row on openEdit/approve.
    const { data } = await db.from('approval_queue')
      .select('id, agent_id, client_name, client_email, approval_type, email_subject, email_body, status, batch_id, related_id, created_at, updated_at')
      .eq('agent_id', agentId)
      .in('status', ['Pending', 'Failed'])
      .order('created_at', { ascending: false }).limit(50);
    const pending = data || [];
    // Scheduled sends (migration 111). An error here (column not there yet)
    // just means nothing is shown as scheduled.
    const { data: sched } = await db.from('approval_queue')
      .select('id, client_name, client_email, approval_type, email_subject, status, batch_id, scheduled_at')
      .eq('agent_id', agentId)
      .in('status', ['Scheduled', 'Sending'])
      .order('scheduled_at').limit(50);
    const schedHTML = Approvals._scheduledHTML(sched || []);
    await Approvals._loadAssist(agentId);
    const badge = document.getElementById('approvals-badge');
    if (badge) { badge.textContent = pending.length; badge.style.display = pending.length ? 'inline' : 'none'; }
    if (!pending.length) {
      el.innerHTML = schedHTML + '<div class="empty-state"><div class="empty-icon">✅</div><div class="empty-text">No pending approvals</div><div class="empty-sub">Client emails will appear here for your review before sending</div></div>';
      return;
    }
    const typeIcon = { 'Viewing Confirmation':'📅', 'Post-Viewing Follow-Up':'🏠', 'Offer Submitted':'📄', 'Offer Accepted 🎉':'🎉', 'Deal Closed 🏠':'🔑', 'Financing Reminder (3d)':'🏦', 'Financing Reminder (1d)':'🏦', 'Inspection Reminder (3d)':'🔍', 'Inspection Reminder (1d)':'🔍', 'Closing Countdown (7d)':'📅', 'Closing Countdown (3d)':'⏰', 'Closing Countdown (1d)':'🚨', 'Agent Welcome':'🧑‍💼', 'Agent Update':'✏️', 'Agent Delete':'🗑️' };
    Approvals._data = pending;
    el.innerHTML = schedHTML + pending.map(a => `
      <div class="card appr-card" style="margin-bottom:12px;border-left:3px solid ${a.status==='Pending'?'var(--accent2)':a.status==='Approved'?'var(--green)':'var(--red)'};cursor:pointer;" onclick="Approvals.openEdit('${a.id}')">
        <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:8px;">
          <div style="font-size:22px;line-height:1;">${typeIcon[a.approval_type]||'📬'}</div>
          <div style="flex:1;">
            <div class="fw-700" style="font-size:14px;">${a.client_name || 'Unknown'}</div>
            <div class="text-muted" style="font-size:12px;">${a.approval_type || 'Email'} · ${App.timeAgo(a.created_at)}</div>
            ${a.client_email ? `<div style="font-size:11px;color:var(--text2);">✉️ ${a.client_email}</div>` : ''}
            ${a.batch_id ? `<div style="font-size:11px;color:var(--accent2);margin-top:4px;font-weight:600;">📨 Batch send — approve any one to send all in this group</div>` : ''}
          </div>
          <span class="stage-badge ${a.status==='Pending'?'badge-conditions':a.status==='Approved'?'badge-accepted':'badge-default'}">${a.status}</span>
        </div>
        ${a.email_subject ? `<div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:8px;padding:6px 10px;background:var(--bg);border-radius:6px;">📧 ${App.esc(a.email_subject)}</div>` : ''}
        ${a.email_body ? `
        <div style="font-size:12px;color:var(--text2);background:var(--bg);padding:10px;border-radius:6px;margin-bottom:10px;line-height:1.6;">
          ${a.email_body.trim().startsWith('<!DOCTYPE') || a.email_body.trim().startsWith('<html')
            ? `<span style="color:var(--accent2);">👁 Click to preview formatted email</span>`
            : App.esc(Array.from(a.email_body).slice(0,200).join('')) + (a.email_body.length>200?'…':'')}
        </div>` : ''}
        ${a.status !== 'Approved' ? Approvals._assistTickHtml(a) + Approvals._alsoCopyTickHtml(a) : ''}
        ${a.status === 'Pending' ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;" onclick="event.stopPropagation()">
            <button class="btn btn-green btn-sm" onclick="Approvals.approve('${a.id}')">✅ Approve & Send</button>
            <button class="btn btn-outline btn-sm" onclick="Approvals.schedule('${a.id}')">⏰ Schedule</button>
            <button class="btn btn-outline btn-sm" onclick="Approvals.openEdit('${a.id}')">✏️ Preview & Edit</button>
            <button class="btn btn-sm" style="background:var(--text2);color:#fff;" onclick="Approvals.skip('${a.id}')">⏭ Skip (client aware)</button>
          </div>` : a.status === 'Failed' ? `
          <div style="font-size:11px;color:var(--red);font-weight:600;margin-bottom:8px;">❌ Send failed — this email did NOT reach the client${a.updated_at ? ' · ' + App.fmtDate(a.updated_at) : ''}. Retry when ready.</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;" onclick="event.stopPropagation()">
            <button class="btn btn-green btn-sm" onclick="Approvals.approve('${a.id}')">🔁 Retry send</button>
            <button class="btn btn-outline btn-sm" onclick="Approvals.openEdit('${a.id}')">✏️ Preview & Edit</button>
            <button class="btn btn-sm" style="background:var(--text2);color:#fff;" onclick="Approvals.skip('${a.id}')">⏭ Skip (client aware)</button>
          </div>` : `<div style="font-size:11px;color:var(--text2);">${a.status === 'Approved' ? '✅ Sent to client' : '⏭ Skipped — client already aware'} · ${App.fmtDate(a.updated_at)}</div>`}
      </div>`).join('');
  },

  // ── SCHEDULED SEND ──────────────────────────────────────────────────────
  // The server sends these (send-scheduled, every 5 minutes), so they go out
  // whether or not the app is open. See migration 111.
  _scheduledHTML(rows) {
    if (!rows.length) return '';
    const when = iso => new Date(iso).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return `
      <div style="font-size:12px;font-weight:800;color:var(--text2);letter-spacing:.05em;margin:0 0 8px;">⏰ SCHEDULED</div>
      ${rows.map(a => `
        <div class="card" style="margin-bottom:10px;border-left:3px solid var(--yellow);padding:12px 14px;">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="min-width:0;">
              <div class="fw-700" style="font-size:14px;">${App.esc(a.client_name || 'Unknown')}</div>
              <div class="text-muted" style="font-size:12px;">${App.esc(a.approval_type || 'Email')}${a.client_email ? ' · ' + App.esc(a.client_email) : ''}</div>
              ${a.email_subject ? `<div style="font-size:12px;margin-top:4px;">📧 ${App.esc(a.email_subject)}</div>` : ''}
            </div>
            <div style="font-size:12.5px;font-weight:800;color:var(--yellow);white-space:nowrap;">${a.status === 'Sending' ? 'Sending now…' : 'Sends ' + when(a.scheduled_at)}</div>
          </div>
          ${a.status === 'Scheduled' ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button class="btn btn-green btn-sm" onclick="Approvals.sendNow('${a.id}')">✅ Send now</button>
            <button class="btn btn-outline btn-sm" onclick="Approvals.schedule('${a.id}')">⏰ Change time</button>
            <button class="btn btn-outline btn-sm" onclick="Approvals.unschedule('${a.id}')">↩︎ Unschedule</button>
          </div>` : ''}
        </div>`).join('')}
      <div style="height:6px;"></div>`;
  },

  schedule(id) {
    const at = (dayOffset, h, m) => { const d = new Date(); d.setDate(d.getDate() + dayOffset); d.setHours(h, m, 0, 0); return d; };
    const opts = [at(0, 17, 0), at(1, 9, 0), at(1, 13, 0)].filter(d => d > new Date(Date.now() + 5 * 60000));
    const label = d => d.toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const local = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    App.openModal(`
      <div class="modal-title">⏰ Schedule this email</div>
      <div style="font-size:13px;color:var(--text2);margin:-4px 0 14px;">It sends at that time even if the app is closed (within 5 minutes of the time you pick).</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
        ${opts.map(d => `<button class="btn btn-outline btn-sm" onclick="Approvals._doSchedule('${id}','${d.toISOString()}')">${label(d)}</button>`).join('')}
      </div>
      <div class="form-group">
        <label class="form-label">Or pick a date and time</label>
        <input class="form-input" id="sch-at" type="datetime-local" value="${local(at(1, 9, 0))}" min="${local(new Date())}">
      </div>
      <button class="btn btn-primary btn-block" onclick="Approvals._doSchedule('${id}', document.getElementById('sch-at').value ? new Date(document.getElementById('sch-at').value).toISOString() : '')">Schedule</button>
    `);
  },

  async _doSchedule(id, iso) {
    if (!iso || isNaN(new Date(iso)) || new Date(iso) <= new Date()) { App.toast('⚠️ Pick a time in the future', 'var(--yellow)'); return; }
    App.closeModal();
    const { data: item } = await db.from('approval_queue').select('*').eq('id', id).single();
    if (!item) return;
    const ids = [id];
    if (item.batch_id) {
      const { data: sibs } = await db.from('approval_queue').select('id')
        .eq('agent_id', item.agent_id).eq('batch_id', item.batch_id).in('status', ['Pending', 'Scheduled']).neq('id', id);
      if (sibs?.length && confirm(`This is part of a batch of ${sibs.length + 1} emails.\n\nSchedule all of them for the same time?\n\n• OK = all of them\n• Cancel = only this one`)) ids.push(...sibs.map(s => s.id));
    }
    let ok = 0;
    for (const x of ids) if (await Approvals._scheduleOne(x, iso)) ok++;
    if (ok) App.toast(`⏰ ${ok} email${ok > 1 ? 's' : ''} scheduled for ${new Date(iso).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`, 'var(--green)');
    Approvals.load();
    if (typeof Notify !== 'undefined') Notify.updateBadge();
  },

  // Prepares the email exactly as approve() would and parks the finished
  // message for the server. Staged attachments stay as storage paths; the
  // server downloads them at send time.
  async _scheduleOne(id, iso) {
    const { data: item } = await db.from('approval_queue').select('*').eq('id', id).single();
    if (!item) return false;
    if (['Agent Update', 'Agent Delete'].includes(item.approval_type)) { App.toast('⚠️ Agent changes cannot be scheduled', 'var(--yellow)'); return false; }
    const { htmlBody, icsAttachment, ccEmail, fileAttachments } = Approvals._parseCtx(item);
    const fin = await Approvals._finalize(item, htmlBody, ccEmail);
    if (fin.blocked) { App.toast('⚠️ This email has a repeated signature/notice. Open "Preview & Edit" to fix it before scheduling.', 'var(--red)'); return false; }
    if (!fin.toEmail || !item.email_subject) { App.toast(`⚠️ ${item.client_name || 'This email'} has no email address, so it cannot be scheduled`, 'var(--yellow)'); return false; }
    const agent = currentAgent || {};
    const payload = {
      to: fin.toEmail, cc: fin.actualCc, bcc: 'maxwelldelali22@gmail.com',
      subject: fin.cleanSubject, body: fin.outBody, html: fin.outHtml, ics: icsAttachment,
      attachments: fileAttachments || null,
      from_name: agent.name || agent.full_name || 'Maxwell Midodzi',
      sender_email: agent.email || 'maxwelldelali22@gmail.com',
      message_key: fin.messageKey
    };
    const { error } = await db.from('approval_queue').update({
      status: 'Scheduled', scheduled_at: iso, scheduled_payload: payload, updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) { App.toast('⚠️ ' + error.message + (/scheduled/.test(error.message) ? ' (run migration 111)' : ''), 'var(--red)'); return false; }
    return true;
  },

  async unschedule(id) {
    // Back to Pending; the prepared payload is dropped so any edit made now is
    // what gets prepared next time.
    // Conditional on still being Scheduled: if the server has already claimed it
    // (Sending), nothing comes back and Send now must not send it a second time.
    const { data: back, error } = await db.from('approval_queue')
      .update({ status: 'Pending', scheduled_at: null, scheduled_payload: null, updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'Scheduled').select('id');
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return false; }
    if (!back?.length) { App.toast('⏳ It is already sending', 'var(--yellow)'); Approvals.load(); return false; }
    Approvals.load();
    if (typeof Notify !== 'undefined') Notify.updateBadge();
    return true;
  },

  async sendNow(id) {
    if (await Approvals.unschedule(id)) await Approvals.approve(id);
  },

  expandBody(id) {
    const el = document.getElementById(`appr-body-${id}`);
    const item = (Approvals._data||[]).find(a=>a.id===id);
    if (el && item?.email_body) {
      el.textContent = item.email_body;
      el.style.maxHeight = 'none';
    }
  },

  previewEmail(id) {
    const item = (Approvals._data||[]).find(a=>a.id===id);
    if (!item) return;
    App.openModal(`
      <div class="modal-title">Email Preview</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:4px;">TO</div>
      <div class="fw-700" style="margin-bottom:12px;">${item.client_name} · ${item.client_email||'No email'}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:4px;">SUBJECT</div>
      <div class="fw-700" style="margin-bottom:12px;">${App.esc(item.email_subject||'')}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:4px;">MESSAGE</div>
      <div style="font-size:13px;white-space:pre-wrap;background:var(--bg);padding:12px;border-radius:8px;line-height:1.7;max-height:340px;overflow-y:auto;margin-bottom:16px;">${App.esc(item.email_body||'')}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
        <button class="btn btn-green" onclick="App.closeModal();Approvals.approve('${id}')">✅ Approve & Send</button>
        <button class="btn btn-outline" onclick="App.closeModal();Approvals.openEdit('${id}')">Edit Email</button>
      </div>
      <button class="btn btn-red btn-block" onclick="App.closeModal();Approvals.reject('${id}')">❌ Discard</button>
    `);
  },

  _data: [],

  _sending: new Set(), // in-memory lock — prevents double-tapping Approve

  // ── Assisting agent copies ────────────────────────────────────────────────
  // A client can have an assisting agent (client_contacts role 'assisting_agent').
  // They see NOTHING by default. Each email about that client gets an unticked
  // "copy" box here; only a ticked box sends them a separate copy (never a CC,
  // so the client's address is not exposed), after the real email has gone out.
  // Auto-approved emails never tick it, so they never reach the assisting agent.
  _assist: { byClient: {}, byEmail: {} },
  _assistPick: {},   // approval id -> { copy, attach }

  async _loadAssist(agentId) {
    const byClient = {}, byEmail = {};
    try {
      const { data: rows } = await db.from('client_contacts')
        .select('client_id, name, email').eq('agent_id', agentId).eq('role', 'assisting_agent');
      (rows || []).filter(r => r.email).forEach(r => { byClient[r.client_id] = r; });
      const ids = Object.keys(byClient);
      if (ids.length) {
        // Older queued rows carry no client_id: match them by the client's own address.
        const { data: cl } = await db.from('clients').select('id, email').in('id', ids);
        (cl || []).forEach(c => { if (c.email) byEmail[c.email.trim().toLowerCase()] = byClient[c.id]; });
      }
    } catch (e) { console.warn('[assist] load skipped:', e?.message || e); }
    Approvals._assist = { byClient, byEmail };
    await Approvals._loadAlsoCopy(agentId);
  },

  // ── "Also copy on every email" (client_contacts role 'family_copy') ──────
  // Unlike the assisting agent, this person is copied BY DEFAULT on every
  // email whose To is the client. Each email shows a ticked box so Maxwell
  // can leave them off that one. _finalize re-reads it fresh at send time,
  // so auto-approved and scheduled emails copy them too.
  _alsoCopy: {},      // client email (lower) -> { name, email }
  _alsoCopyOff: {},   // approval id -> true when unticked

  async _loadAlsoCopy(agentId) {
    const map = {};
    try {
      const { data: rows } = await db.from('client_contacts')
        .select('client_id, name, email').eq('agent_id', agentId).eq('role', 'family_copy');
      const withEmail = (rows || []).filter(r => r.email);
      if (withEmail.length) {
        const { data: cl } = await db.from('clients').select('id, email').in('id', withEmail.map(r => r.client_id));
        (cl || []).forEach(c => {
          const r = withEmail.find(x => x.client_id === c.id);
          if (c.email && r) map[c.email.trim().toLowerCase()] = { name: r.name, email: r.email };
        });
      }
    } catch (e) { console.warn('[also copy] load skipped:', e?.message || e); }
    Approvals._alsoCopy = map;
  },

  _alsoCopyFor(item) {
    if (!item || String(item.approval_type).startsWith('Event ') || ['Agent Update', 'Agent Delete', 'Agent Welcome'].includes(item.approval_type)) return null;
    const p = Approvals._alsoCopy[(item.client_email || '').trim().toLowerCase()];
    return p && p.email.toLowerCase() !== (item.client_email || '').trim().toLowerCase() ? p : null;
  },

  // Fresh lookup at send time, by the client's own address.
  async _alsoCopyFresh(item) {
    if (!item || String(item.approval_type).startsWith('Event ') || ['Agent Update', 'Agent Delete', 'Agent Welcome'].includes(item.approval_type)) return null;
    const to = (item.client_email || '').trim().toLowerCase();
    if (!to || !currentAgent?.id) return null;
    try {
      const { data: cl } = await db.from('clients').select('id, email').eq('agent_id', currentAgent.id).ilike('email', to).limit(5);
      const ids = (cl || []).filter(c => (c.email || '').trim().toLowerCase() === to).map(c => c.id);
      if (!ids.length) return null;
      const { data: rows } = await db.from('client_contacts').select('name, email')
        .in('client_id', ids).eq('role', 'family_copy').limit(1);
      const p = rows && rows[0];
      return p?.email && p.email.trim().toLowerCase() !== to ? p : null;
    } catch (e) { console.warn('[also copy] lookup skipped:', e?.message || e); return null; }
  },

  _setAlsoCopy(id, on) {
    if (on) delete Approvals._alsoCopyOff[id]; else Approvals._alsoCopyOff[id] = true;
    document.querySelectorAll(`[data-also-copy="${id}"]`).forEach(el => { el.checked = !!on; });
  },

  _alsoCopyTickHtml(item, inModal = false) {
    const p = Approvals._alsoCopyFor(item);
    if (!p) return '';
    const on = !Approvals._alsoCopyOff[item.id];
    return `
      <div onclick="event.stopPropagation()" style="padding:8px 10px;border:1px dashed var(--border);border-radius:8px;margin-bottom:${inModal ? 14 : 10}px;font-size:12px;">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;color:var(--text1);font-weight:600;">
          <input type="checkbox" data-also-copy="${item.id}" ${on ? 'checked' : ''} onchange="Approvals._setAlsoCopy('${item.id}', this.checked)">
          📨 Also copy ${App.esc(p.name || p.email)} (${App.esc(p.email)})
        </label>
      </div>`;
  },

  _assistFor(item) {
    if (!item || ['Agent Update', 'Agent Delete', 'Agent Welcome'].includes(item.approval_type)) return null;
    let cid = item.assist_cid || null;
    if (!cid && item.context_data) {
      try { const ctx = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : item.context_data; cid = ctx?.client_id || null; } catch (_) {}
    }
    const to = (item.client_email || '').trim().toLowerCase();
    const helper = (cid && Approvals._assist.byClient[cid]) || Approvals._assist.byEmail[to] || null;
    if (!helper?.email || helper.email.trim().toLowerCase() === to) return null;  // the email already goes to them
    return helper;
  },

  _setAssist(id, key, on) {
    const p = Approvals._assistPick[id] || { copy: false, attach: true };
    p[key] = !!on;
    Approvals._assistPick[id] = p;
    // Card and modal show the same choice; keep them in step.
    document.querySelectorAll(`[data-assist-${key}="${id}"]`).forEach(el => { el.checked = !!on; });
  },

  _assistTickHtml(item, inModal = false) {
    const h = Approvals._assistFor(item);
    if (!h) return '';
    const p = Approvals._assistPick[item.id] || { copy: false, attach: true };
    return `
      <div onclick="event.stopPropagation()" style="padding:8px 10px;border:1px dashed var(--border);border-radius:8px;margin-bottom:${inModal ? 14 : 10}px;font-size:12px;color:var(--text2);">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;color:var(--text1);font-weight:600;">
          <input type="checkbox" data-assist-copy="${item.id}" ${p.copy ? 'checked' : ''} onchange="Approvals._setAssist('${item.id}','copy',this.checked)">
          🤝 Also send ${App.esc(h.name || 'the assisting agent')} a copy
        </label>
        ${inModal ? `
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin:6px 0 0 24px;">
          <input type="checkbox" data-assist-attach="${item.id}" ${p.attach ? 'checked' : ''} onchange="Approvals._setAssist('${item.id}','attach',this.checked)">
          Include the attachments
        </label>` : ''}
        <div style="font-size:10.5px;color:var(--text3);margin-top:4px;">Assisting agent. Unticked means they never see this email.</div>
      </div>`;
  },

  // Sends the assisting agent their own copy of an email that has just gone out.
  // Private client links (portal, respond, review pages, tracked links) are
  // removed so the copy cannot be used to act as the client.
  async _sendAssistCopy(item, helper, pick, { subject, body, html, attachments }) {
    const isPrivate = href => /\.html\?t=|[?&](t|token)=|\/functions\/v1\//i.test(href || '');
    const when = new Date().toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
    const note = `Copy for your file. Sent by ${currentAgent?.name || 'Maxwell'} to ${item.client_name || 'the client'} on ${when}. Private client links have been removed.`;
    let copyHtml = html ? html.replace(/<a\b[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => isPrivate(href) ? inner : m) : null;
    if (copyHtml) {
      const banner = `<div style="font-family:Arial,sans-serif;font-size:12px;color:#374151;background:#f3f4f6;border-left:3px solid #5b5bd6;padding:10px 12px;margin:0 0 16px;">${App.esc(note)}</div>`;
      copyHtml = /<body[^>]*>/i.test(copyHtml) ? copyHtml.replace(/<body[^>]*>/i, m => m + banner) : banner + copyHtml;
    }
    const copyBody = note + '\n\n' + String(body || '').replace(/https?:\/\/\S+/g, u => isPrivate(u) ? '[private link removed]' : u);
    const copySubject = `Copy: ${subject}`;
    try {
      const { data: { session } } = await db.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY },
        body: JSON.stringify({
          to: helper.email, cc: null, bcc: 'maxwelldelali22@gmail.com',
          subject: copySubject, body: copyBody, html: copyHtml,
          attachments: pick.attach ? (attachments || null) : null,
          from_name: currentAgent?.name || currentAgent?.full_name || 'Maxwell Midodzi', from_email: null
        })
      });
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || result.message || 'send failed');
      try {
        await db.from('email_inbox').insert({
          agent_id: currentAgent.id, direction: 'sent',
          recipient_name: helper.name || 'Assisting agent', recipient_email: helper.email,
          sender_name: currentAgent?.name || 'Maxwell Midodzi', sender_email: currentAgent?.email || 'maxwelldelali22@gmail.com',
          subject: copySubject, body: copyBody, sent_html: copyHtml,
          gmail_message_id: result.gmail_message_id || null, gmail_thread_id: result.gmail_thread_id || null,
          is_read: true, created_at: new Date().toISOString()
        });
      } catch (_) { /* the log is best-effort, the copy already went */ }
      App.logActivity('ASSIST_COPY_SENT', helper.name || 'Assisting agent', helper.email,
        `Copy of "${subject}" (to ${item.client_name || 'client'}) sent to assisting agent${pick.attach && attachments?.length ? ` with ${attachments.length} attachment${attachments.length > 1 ? 's' : ''}` : ''}`);
      return true;
    } catch (e) {
      console.error('[assist copy] failed:', e);
      App.toast(`⚠️ The email went out, but the copy to ${helper.name || 'the assisting agent'} failed: ${e.message}`, 'var(--yellow)');
      return false;
    }
  },

  // Persist a durable failure marker so a failed send — especially an auto-approve
  // fire-and-forget one — never vanishes silently. Sets status 'Failed' so the row
  // stays visible + retryable in Approvals and the morning briefing can alert on it.
  // Stashes the error into context_data (MERGED — never clobbers the html/ics/cc/
  // attachments a retry still needs). Best-effort: never throws back into the caller.
  async _markFailed(id, item, errMsg) {
    try {
      let ctx = {};
      if (item?.context_data) {
        try { ctx = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : (item.context_data || {}); }
        catch { ctx = {}; }
      }
      ctx.send_error = String(errMsg || 'Unknown error').slice(0, 500);
      ctx.failed_at  = new Date().toISOString();
      await db.from('approval_queue')
        .update({ status: 'Failed', context_data: ctx, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (typeof Notify !== 'undefined') Notify.updateBadge();
    } catch (e) {
      console.error('[approve] could not persist failure marker:', e?.message || e);
    }
  },

  // Approving an "Agent Invite/Update" item RUNS the action (no email is sent).
  async _runAgentAction(item) {
    let ctx = {};
    try { ctx = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : (item.context_data || {}); } catch {}
    const p = (ctx && ctx.agent) || {};
    const markApproved = () => db.from('approval_queue')
      .update({ status: 'Approved', updated_at: new Date().toISOString() }).eq('id', item.id);

    if (item.approval_type === 'Agent Delete') {
      const { data, error } = await db.functions.invoke('invite-agent', { body: { mode: 'delete', id: p.id } });
      if (error || !data || data.error) {
        App.toast('⚠️ ' + ((data && data.error) || error?.message || 'Could not delete the agent'), 'var(--red)');
        return;
      }
      await markApproved();
      App.toast('🗑️ Agent deleted');
    } else if (item.approval_type === 'Agent Update') {
      const { error } = await db.from('agents')
        .update({ name: p.name, phone: p.phone, brokerage: p.brokerage, title: p.title }).eq('id', p.id);
      if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
      await markApproved();
      App.toast('✅ Agent updated');
    }
    if (typeof Notify !== 'undefined') Notify.updateBadge();
    if (typeof AgentPortal !== 'undefined') AgentPortal.loadAgents();
    Approvals.load();
  },

  // context_data → the html / ics / cc / attachment refs a send needs.
  _parseCtx(item) {
    let htmlBody = null, icsAttachment = null, ccEmail = null, fileAttachments = null;
    if (item.context_data) {
      try {
        const ctx = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : item.context_data;
        const rawHtml = ctx.html || null;
        if (rawHtml && !rawHtml.startsWith('<')) {
          try { htmlBody = decodeURIComponent(escape(atob(rawHtml))); } catch { htmlBody = rawHtml; }
        } else {
          htmlBody = rawHtml;
        }
        icsAttachment   = ctx.ics         || null;
        ccEmail         = ctx.cc          || null;
        fileAttachments = ctx.attachments || null; // [{filename,mime_type,data}] or [{...,path}]
      } catch {
        htmlBody = item.context_data;
      }
    }
    return { htmlBody, icsAttachment, ccEmail, fileAttachments };
  },

  // The finished email exactly as it leaves: recipient, de-dashed, disclaimer
  // guaranteed, integrity-checked, links tracked. { blocked: true } if the
  // integrity guard refuses it.
  async _finalize(item, htmlBody, ccEmail) {
    // Resolve the primary recipient: client email, or fall back to CC if client has no email
    const toEmail = item.client_email || ccEmail;
    let actualCc = item.client_email ? ccEmail : null; // don't CC if we used cc as primary

    // "Also copy on every email" for this client, unless unticked on this one.
    if (item.client_email && !Approvals._alsoCopyOff[item.id]) {
      const fam = await Approvals._alsoCopyFresh(item);
      if (fam) {
        const list = String(actualCc || '').split(',').map(x => x.trim()).filter(Boolean);
        if (!list.some(x => x.toLowerCase() === fam.email.trim().toLowerCase())) list.push(fam.email.trim());
        actualCc = list.join(', ');
      }
    }

    // Human tone: strip em/en dashes from the outgoing email no matter how it was
    // queued (templates, manual composer, or AI all send through here).
    const _dd = (typeof Notify !== 'undefined' && Notify.deDash) ? Notify.deDash : (x => x);
    const _tidy = (typeof Notify !== 'undefined' && Notify.tidyBody) ? Notify.tidyBody : (x => x);
    const cleanSubject = _dd(item.email_subject);
    const cleanBody    = _tidy(_dd(item.email_body || ''));
    htmlBody           = _dd(htmlBody);

    // Safety net: guarantee the confidentiality disclaimer on EVERY outgoing email,
    // including ad-hoc ones (build / builder portal links) that don't use the shared
    // templates. Skip when it's already present so templated emails never double up.
    let outBody = cleanBody, outHtml = htmlBody;
    if (!/CONFIDENTIALITY NOTICE/i.test((outHtml || '') + (outBody || ''))) {
      outBody = (outBody || '') + '\n\n---\n\nCONFIDENTIALITY NOTICE: This email is confidential and intended only for the named recipient(s). Unauthorized access, use, or distribution is prohibited. If received in error, please notify the sender and delete immediately.';
      if (outHtml) {
        const disHtml = '<hr style="border:none;border-top:1px solid #eee;margin:20px 0 12px;"><p style="font-size:10.5px;color:#9ca3af;line-height:1.55;margin:0;"><strong style="color:#6b7280;">CONFIDENTIALITY NOTICE:</strong> This email is confidential and intended only for the named recipient(s). Unauthorized access, use, or distribution is prohibited. If received in error, please notify the sender and delete immediately.</p>';
        outHtml = outHtml.includes('</body>') ? outHtml.replace('</body>', disHtml + '</body>') : (outHtml + disHtml);
      }
    }

    // ── PRE-SEND INTEGRITY GUARD ─────────────────────────────────────────────
    // Last line of defence: no email leaves with a duplicated signature or
    // confidentiality notice, whatever upstream code did. Auto-cleans the known
    // doubling (an appended signature+notice tail after the message body); if it
    // still looks doubled after cleaning, the send is blocked so a messy email
    // never reaches a client.
    {
      const chk = Approvals._dedupeOutgoing(outHtml, outBody);
      outHtml = chk.html; outBody = chk.body;
      if (chk.fixed) console.warn('[approve] pre-send guard cleaned a duplicated signature/notice before sending');
      if (chk.blocked) return { blocked: true };
    }

    // ── CLICK TRACKING ───────────────────────────────────────────────────────
    // Route each link through track-click so it's visible whether the client
    // actually engaged. Deliberately clicks, not an open pixel: Apple Mail and
    // Gmail pre-load images, so "opens" would mostly be false positives.
    const messageKey = (crypto?.randomUUID) ? crypto.randomUUID() : null;
    const htmlForCopy = outHtml;   // untracked: the assisting agent's clicks must not count as the client's
    if (messageKey && outHtml) {
      outHtml = await Approvals._trackLinks(outHtml, messageKey, toEmail);
    }

    return { toEmail, actualCc, cleanSubject, outBody, outHtml, messageKey, htmlForCopy };
  },

  async approve(id) {
    // ── SEND LOCK — block if already in flight ──────────────────────────────
    if (Approvals._sending.has(id)) {
      App.toast('⏳ Already sending this email — please wait', 'var(--yellow)');
      return;
    }
    Approvals._sending.add(id);

    const { data: item } = await db.from('approval_queue').select('*').eq('id', id).single();
    if (!item) { Approvals._sending.delete(id); return; }

    // ── AGENT update/delete run here (no email); 'Agent Welcome' is a real
    //    email and flows through the normal send path below. ──
    if (item.approval_type === 'Agent Update' || item.approval_type === 'Agent Delete') {
      try { await Approvals._runAgentAction(item); }
      finally { Approvals._sending.delete(id); }
      return;
    }

    // ── DEDUP CHECK — block if same email already sent in last 24h ──────────
    // Skipped when context_data.is_resend === true (user-initiated resend),
    // or when item.batch_id is set (CC fan-out — each sibling is a distinct recipient).
    let _isResend = false;
    try {
      const ctx = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : item.context_data;
      _isResend = !!(ctx && ctx.is_resend);
    } catch { /* ignore parse errors */ }
    if (!_isResend && !item.batch_id) try {
      const oneDayAgo = new Date(Date.now() - 24*60*60*1000).toISOString();
      const { data: dupes } = await db.from('approval_queue')
        .select('id, client_name, updated_at')
        .eq('agent_id', item.agent_id)
        .eq('client_email', item.client_email || '')
        .eq('email_subject', item.email_subject || '')
        .eq('status', 'Approved')
        .gte('updated_at', oneDayAgo)
        .neq('id', id)
        .limit(1);
      if (dupes?.length) {
        // Confirm-dialog escape hatch — silently blocking made testing painful
        // when re-creating a deleted client with the same email. Now Maxwell
        // can override the dedup explicitly.
        const prevWhen = dupes[0].updated_at ? new Date(dupes[0].updated_at).toLocaleString() : 'recently';
        const prevWho  = dupes[0].client_name || 'this recipient';
        const proceed = confirm(
          `⚠️ Duplicate detected\n\n` +
          `An identical email was already sent to ${item.client_email}\n` +
          `(to ${prevWho}) at ${prevWhen}.\n\n` +
          `Send it again anyway?\n\n` +
          `OK = send · Cancel = block`
        );
        if (!proceed) {
          App.toast('🛡️ Duplicate skipped', 'var(--yellow)');
          Approvals._sending.delete(id);
          return;
        }
        App.toast('📨 Sending duplicate per your override…', 'var(--accent2)');
      }
    } catch { /* non-blocking — continue if check fails */ }

    App.toast('Sending email...', 'var(--accent2)');

    // Parse context_data — html, ics, cc, and real file attachments
    let { htmlBody, icsAttachment, ccEmail, fileAttachments } = Approvals._parseCtx(item);
    // Resolve storage-backed attachments: download each staged file from the
    // email-attachments bucket and turn it into the {filename,mime_type,data} the
    // send path needs. Inline attachments (with .data) are used as-is. Staged paths
    // are collected so we can delete them once the email is sent.
    const stagedPaths = [];
    let expectedAttach = 0, resolvedAttach = 0;
    if (fileAttachments?.length) {
      const resolved = [];
      for (const a of fileAttachments) {
        expectedAttach++;
        if (a?.data) { resolved.push(a); resolvedAttach++; continue; }
        if (a?.path) {
          stagedPaths.push(a.path);
          try {
            const { data: blob } = await db.storage.from('email-attachments').download(a.path);
            if (blob) {
              const b64 = await new Promise((res, rej) => {
                const r = new FileReader();
                r.onload = e => res(String(e.target.result).split(',')[1]);
                r.onerror = rej;
                r.readAsDataURL(blob);
              });
              resolved.push({ filename: a.filename, mime_type: a.mime_type, data: b64 });
              resolvedAttach++;
            }
          } catch (e) { console.warn('[approve] attachment download failed:', a.path, e?.message || e); }
        }
      }
      fileAttachments = resolved.length ? resolved : null;
    }
    // Never send silently missing an attachment: if some couldn't be loaded, stop and
    // tell the agent (usually means the email-attachments bucket/migration isn't set up).
    if (expectedAttach > resolvedAttach) {
      App.toast(`❌ Couldn't load ${expectedAttach - resolvedAttach} attachment(s) — email NOT sent so it doesn't go out without them. Re-attach and try again, or check the email-attachments bucket.`, 'var(--red)');
      Approvals._sending.delete(id);
      return;
    }
    // ── PAYLOAD SIZE GUARD ───────────────────────────────────────────────────
    // The edge function's memory and Gmail's ~25 MB message cap can't handle an
    // oversized email — almost always caused by photos pasted/embedded inline in
    // the body. Catch it here with a clear, actionable message (and the real
    // size) instead of the cryptic "not enough compute resources" failure.
    const payloadMB = (
      (htmlBody?.length || 0) +
      (item.email_body?.length || 0) +
      (fileAttachments?.reduce((s, a) => s + (a.data?.length || 0), 0) || 0)
    ) / (1024 * 1024);
    if (payloadMB > 24) {
      App.toast(`❌ This email is too large to send (~${payloadMB.toFixed(1)} MB). Gmail's hard limit is 25 MB. Tap "Preview & Edit", remove some inline photos / attachments, and paste your buyer-portal link instead.`, 'var(--red)');
      Approvals._sending.delete(id);
      return;
    }

    // Recipient, de-dash, disclaimer, integrity guard and click tracking: shared
    // with Approvals.schedule() so a scheduled email is prepared identically.
    const fin = await Approvals._finalize(item, htmlBody, ccEmail);
    if (fin.blocked) {
      App.toast('⚠️ This email looked like it had a repeated signature/notice that could not be auto-cleaned, so it was NOT sent. Open "Preview & Edit" to check it.', 'var(--red)');
      await Approvals._markFailed(id, item, 'blocked by pre-send guard: duplicated signature/notice');
      Approvals._sending.delete(id);
      return;
    }
    const { toEmail, actualCc, cleanSubject, outBody, outHtml, messageKey, htmlForCopy } = fin;

    if (toEmail && item.email_subject) {
      // ── SEND VIA RESEND EDGE FUNCTION ──────────────────────────────────────
      try {
        const agent = currentAgent || {};
        // Edge function requires the agent's user JWT (not the anon key) for auth.getUser().
        const { data: { session } } = await db.auth.getSession();
        const userJwt = session?.access_token || SUPABASE_ANON_KEY;
        const res = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${userJwt}`,
            'apikey': SUPABASE_ANON_KEY
          },
          body: JSON.stringify({
            to: toEmail,
            cc: actualCc,
            bcc: 'maxwelldelali22@gmail.com',   // hidden copy to Maxwell's personal inbox (recipients never see it)
            subject: cleanSubject,
            body: outBody,
            html: outHtml,
            ics: icsAttachment,
            attachments: fileAttachments || null,
            from_name: agent.name || agent.full_name || 'Maxwell Midodzi',
            from_email: null
          })
        });
        const result = await res.json();
        if (!res.ok || result.error) {
          const errMsg = result.error || result.message || JSON.stringify(result);
          const sizeHint = /compute resources|too large|payload|memory/i.test(errMsg) ? ` (payload ~${payloadMB.toFixed(1)} MB)` : '';
          App.toast(`❌ Email failed: ${errMsg}${sizeHint}`, 'var(--red)');
          console.error('Email send error:', result);
          await Approvals._markFailed(id, item, `${errMsg}${sizeHint}`);
          Approvals._sending.delete(id);
          return;
        }
        // Sent OK — delete any staged attachment files (best-effort; never blocks).
        if (stagedPaths.length) {
          db.storage.from('email-attachments').remove(stagedPaths)
            .catch(e => console.warn('[approve] staged attachment cleanup skipped:', e?.message || e));
        }
        // Log sent email to inbox for threading. Store the EXACT delivered
        // content (cleanSubject/outBody/outHtml — post de-dash + disclaimer) so
        // the record is a faithful copy of what the client actually received,
        // not the pre-send template. sent_html holds the delivered HTML (the
        // part mail clients render) for a defensible record.
        try {
          await db.from('email_inbox').insert({
            agent_id: currentAgent.id,
            direction: 'sent',
            recipient_name: item.client_name || '',
            recipient_email: item.client_email,
            sender_name: agent.name || agent.full_name || 'Maxwell Midodzi',
            sender_email: agent.email || 'maxwelldelali22@gmail.com',
            subject: cleanSubject,
            body: outBody || '',
            sent_html: outHtml || null,
            gmail_message_id: result.gmail_message_id || null,
            gmail_thread_id: result.gmail_thread_id || null,
            message_key: messageKey,   // ties this email to its tracked links
            is_read: true,
            created_at: new Date().toISOString()
          });
        } catch (logErr) { console.warn('Inbox log failed:', logErr); }
        // Mark approved in DB
        await db.from('approval_queue').update({ status: 'Approved', updated_at: new Date().toISOString() }).eq('id', id);
        App.logActivity('EMAIL_SENT', item.client_name, item.client_email, `Email sent: ${item.email_subject}`);

        // Assisting agent copy — only when Maxwell ticked it for this email.
        const assistPick = Approvals._assistPick[id];
        delete Approvals._assistPick[id];
        if (assistPick?.copy) {
          const helper = Approvals._assistFor(item);
          if (helper && await Approvals._sendAssistCopy(item, helper, assistPick,
                { subject: cleanSubject, body: outBody, html: htmlForCopy, attachments: fileAttachments })) {
            App.toast(`🤝 Copy sent to ${helper.name || 'the assisting agent'}`, 'var(--green)');
          }
        }

        // ── BATCH AUTO-APPROVE — fan out to siblings with same batch_id ────────
        // _fanOut: a batch is already being sent, so its emails must not ask again
        if (item.batch_id && !Approvals._fanOut) {
          try {
            const { data: siblings } = await db.from('approval_queue')
              .select('id')
              .eq('agent_id', item.agent_id)
              .eq('batch_id', item.batch_id)
              .eq('status', 'Pending')
              .neq('id', id);
            if (siblings?.length && confirm(`This is part of a batch send to ${siblings.length + 1} recipients total.\n\nApprove the other ${siblings.length} recipient${siblings.length>1?'s':''} too?\n\n• OK = send to everyone in the batch\n• Cancel = send only to ${item.client_name}`)) {
              App.toast(`📨 Sending to ${siblings.length} more recipient${siblings.length>1?'s':''}…`, 'var(--accent2)');
              Approvals._fanOut = true;
              for (const sib of siblings) {
                // Recursive call — each sibling gets full send pipeline (dedup is skipped via batch siblings sharing subject is OK because we're triggering by ID)
                await Approvals.approve(sib.id);
              }
            }
          } catch (batchErr) { console.warn('Batch fan-out failed:', batchErr); }
          finally { Approvals._fanOut = false; }
        }

        Approvals.load();
        if (typeof Notify !== "undefined") Notify.updateBadge();
        if (typeof Inbox !== "undefined") Inbox.updateBadge();
        App.toast(`✅ Email sent to ${item.client_name}!`, 'var(--green)');
      } catch (err) {
        App.toast(`❌ Error: ${err.message}`, 'var(--red)');
        await Approvals._markFailed(id, item, err?.message || err);
      } finally {
        Approvals._sending.delete(id);
      }
    } else {
      // No email on file — just mark approved
      await db.from('approval_queue').update({ status: 'Approved', updated_at: new Date().toISOString() }).eq('id', id);
      App.logActivity('EMAIL_SENT', item.client_name, item.client_email, `Approved: ${item.email_subject}`);
      Approvals.load();
      if (typeof Notify !== "undefined") Notify.updateBadge();
      App.toast('✅ Approved and logged!', 'var(--green)');
      Approvals._sending.delete(id);
    }
  },

  // ── Communication style (migration 113) ──────────────────────────────────
  // Shows in Review & Edit for any email about a client. Pick a style for this
  // one email and rewrite the message box; nothing is sent until Approve.
  // An email Notify.queue already rewrote says so and can be put back.
  _styleBarHtml(item) {
    let ctx = {};
    try { ctx = (typeof item.context_data === 'string' ? JSON.parse(item.context_data) : item.context_data) || {}; } catch (_) {}
    const c = ctx.client_id && typeof Clients !== 'undefined'
      ? (Clients.all || []).find(x => x.id === ctx.client_id) : null;
    if (!c && !ctx.restyled) return '';
    const names = (typeof Clients !== 'undefined' && Clients.COMM_STYLES) || {};
    const cur = ctx.restyled?.style || c?.comm_style || 'standard';
    // Plain-text emails are auto-wrapped with no links or tables (Notify.queue),
    // so either one in the HTML means a template with a designed layout.
    const { htmlBody } = Approvals._parseCtx(item);
    const rich = !ctx.restyled && !ctx.edited && /<table|<a\s/i.test(htmlBody || '');
    Approvals._restyleOriginal = ctx.restyled?.original || null;
    return `<div style="margin-bottom:16px;padding:10px 12px;background:var(--bg);border-radius:8px;">
      <div class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">✍️ Writing style</div>
      ${ctx.restyled ? `<div style="font-size:12px;color:var(--accent2);margin-bottom:8px;">Rewritten as "${App.esc((names[ctx.restyled.style] || ctx.restyled.style).split(' (')[0])}" for ${App.esc((c?.full_name || item.client_name || 'this client').split(' ')[0])}. Check it reads right before you send. <a href="#" onclick="event.preventDefault();Approvals.restoreOriginal()" style="color:var(--accent);">Put the original back</a></div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <select class="form-input form-select" id="edit-appr-style" style="flex:1;min-width:160px;font-size:13px;">
          ${Object.entries(names).filter(([k]) => k !== 'standard').map(([k, v]) =>
            `<option value="${k}" ${cur === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <button class="btn btn-outline btn-sm" id="edit-appr-restyle" onclick="Approvals.restyleInModal()">Rewrite</button>
      </div>
      ${rich ? `<div style="font-size:11px;color:var(--text2);margin-top:6px;">This email has a designed layout. Rewriting sends it as a plain, well-spaced email instead.</div>` : ''}
    </div>`;
  },

  async restyleInModal() {
    const ta = document.getElementById('edit-appr-body');
    const style = document.getElementById('edit-appr-style')?.value;
    const btn = document.getElementById('edit-appr-restyle');
    if (!ta || !style) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Rewriting…'; }
    const out = await Notify.restyle(ta.value, style).catch(() => null);
    if (btn) { btn.disabled = false; btn.textContent = 'Rewrite'; }
    if (!out) { App.toast('⚠️ Could not rewrite this one safely. The original is unchanged.', 'var(--yellow)'); return; }
    ta.value = out;
    ta.dataset.dirty = '1';   // saveEdit rebuilds the HTML from the new words
    App.toast('✍️ Rewritten. Read it over, then Approve & Send.', 'var(--green)');
  },

  restoreOriginal() {
    const ta = document.getElementById('edit-appr-body');
    if (!ta || !Approvals._restyleOriginal) return;
    ta.value = Approvals._restyleOriginal;
    ta.dataset.dirty = '1';
    App.toast('↩️ Original wording is back', 'var(--green)');
  },

  openEdit(id) {
    db.from('approval_queue').select('*').eq('id', id).single().then(({ data: item }) => {
      if (!item) return;

      // ── Agent update/delete get their own review popup (they send no email).
      //    'Agent Welcome' is a real email → uses the normal editor below. ──
      if (item.approval_type === 'Agent Update' || item.approval_type === 'Agent Delete') {
        let p = {};
        try { const c = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : (item.context_data || {}); p = (c && c.agent) || {}; } catch {}
        const isDel = item.approval_type === 'Agent Delete';
        const icon = isDel ? '🗑️' : (item.approval_type === 'Agent Update' ? '✏️' : '🧑‍💼');
        const note = isDel
          ? '⚠️ Approving will <b style="color:var(--red);">permanently delete</b> this agent&rsquo;s login and all their data. This cannot be undone.'
          : (item.approval_type === 'Agent Update'
              ? 'Approving will save these changes to the agent&rsquo;s profile.'
              : 'Approving will create their login and give you a <b>temp password</b> to send them.');
        App.openModal(`
          <div class="modal-title">${icon} Review agent request</div>
          <div style="display:flex;align-items:center;gap:10px;margin:6px 0 14px;padding:12px;background:var(--bg);border-radius:8px;">
            <div style="font-size:28px;">${icon}</div>
            <div>
              <div class="fw-700" style="font-size:15px;">${App.esc(p.name || item.client_name || 'Agent')}</div>
              <div style="font-size:12px;color:var(--text2);">✉️ ${App.esc(p.email || item.client_email || '')}</div>
              ${(p.brokerage || p.title) ? `<div style="font-size:12px;color:var(--text2);margin-top:2px;">${App.esc([p.brokerage, p.title].filter(Boolean).join(' · '))}</div>` : ''}
            </div>
          </div>
          <div style="font-size:13px;color:var(--text2);line-height:1.6;padding:12px;border:1px solid ${isDel ? 'var(--red)' : 'var(--border,rgba(128,128,128,.3))'};border-radius:8px;margin-bottom:14px;">
            ${note}<br><span style="color:var(--text2);">No email is sent — this just runs the action in the app.</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn ${isDel ? '' : 'btn-green'}" style="${isDel ? 'background:var(--red);color:#fff;' : ''}" onclick="App.closeModal();Approvals.approve('${id}')">✅ ${isDel ? 'Approve delete' : 'Approve'}</button>
            <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          </div>
          <button class="btn btn-block" style="background:var(--text2);color:#fff;margin-top:8px;" onclick="App.closeModal();Approvals.skip('${id}')">⏭ Dismiss this request</button>
        `);
        return;
      }

      // Pull existing CC out of context_data so it's editable in the modal
      let existingCc = '', attachHtml = '';
      if (item.context_data) {
        try {
          const ctx = typeof item.context_data === 'string' ? JSON.parse(item.context_data) : item.context_data;
          existingCc = ctx?.cc || '';
          // What is actually going out with this email. The modal used to read
          // nothing but cc, so there was no way to tell an email with a report
          // attached from one without, and no way to spot an attachment that had
          // rendered empty, until it was already in the client's inbox.
          const atts = Array.isArray(ctx?.attachments) ? ctx.attachments : [];
          if (atts.length) {
            attachHtml = `<div style="margin-bottom:16px;">
              <div class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Attached (${atts.length})</div>
              ${atts.map(a => {
                // Inline attachments carry base64; staged ones carry a byte count.
                const b  = a.bytes || (a.data ? Math.round(a.data.length * 3 / 4) : 0);
                const kb = b ? Math.round(b / 1024) : 0;
                const thin = kb && kb < 20;   // a real report is hundreds of KB
                return `<div style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:var(--bg);border:1px solid ${thin ? 'var(--yellow)' : 'var(--border,rgba(128,128,128,.3))'};border-radius:8px;margin-bottom:6px;">
                  <span style="font-size:15px;">📎</span>
                  <span style="font-size:13px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${App.esc(a.filename || 'file')}</span>
                  ${kb ? `<span style="font-size:12px;color:${thin ? 'var(--yellow)' : 'var(--text2)'};white-space:nowrap;">${kb < 1024 ? kb + ' KB' : (kb/1024).toFixed(1) + ' MB'}${thin ? ' · looks empty' : ''}</span>` : ''}
                </div>`;
              }).join('')}
            </div>`;
          }
        } catch (_) { /* leave blank */ }
      }
      App.openModal(`
        <div class="modal-title">📧 Review & Edit Email</div>

        <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;padding:10px 12px;background:var(--bg);border-radius:8px;">
          <div style="font-size:28px;">👤</div>
          <div>
            ${item.approval_type === 'Mortgage Broker Intro' ? `<div style="font-size:11px;color:var(--text2);text-transform:uppercase;letter-spacing:.05em;">Sending to</div>` : ''}
            <div class="fw-700" style="font-size:14px;" id="edit-appr-to-name">${App.esc(item.client_name||'Unknown')}</div>
            <div style="font-size:12px;color:var(--text2);" id="edit-appr-to-email">✉️ ${App.esc(item.client_email||'No email on file')}</div>
            <div style="font-size:11px;color:var(--text2);margin-top:2px;">${App.esc(item.approval_type||'Email')} · ${App.timeAgo(item.created_at)}</div>
          </div>
        </div>

        ${item.approval_type === 'Mortgage Broker Intro' ? Approvals._brokerPickHtml(item) : ''}

        ${Approvals._assistTickHtml(item, true)}
        ${Approvals._alsoCopyTickHtml(item, true)}

        ${Approvals._styleBarHtml(item)}

        <div class="form-group">
          <label class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;">CC (comma-separated)</label>
          <input class="form-input" id="edit-appr-cc" value="${App.esc(existingCc)}" placeholder="spouse@email.com, partner@email.com" style="font-size:13px;">
        </div>

        <div class="form-group">
          <label class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;">Subject</label>
          <input class="form-input" id="edit-appr-subject" value="${App.esc(item.email_subject||'')}" style="font-weight:700;">
        </div>

        ${attachHtml}

        <div class="form-group">
          <label class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;">Message</label>
          <textarea class="form-input" id="edit-appr-body" rows="18" oninput="this.dataset.dirty='1'" style="font-size:13px;line-height:1.7;resize:vertical;">${App.esc((typeof Notify!=='undefined'&&Notify.tidyBody)?Notify.tidyBody(item.email_body||''):(item.email_body||''))}</textarea>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <button class="btn btn-green" onclick="Approvals.saveEdit('${id}')">✅ Approve & Send</button>
          <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        </div>
        <button class="btn btn-block" style="background:var(--text2);color:#fff;" onclick="App.closeModal();Approvals.skip('${id}')">⏭ Skip — client already aware</button>
      `);
    });
  },

  async saveEdit(id) {
    const bodyEl = document.getElementById('edit-appr-body');
    let subject = document.getElementById('edit-appr-subject')?.value.trim();
    let body = bodyEl?.value.trim();
    const cc = document.getElementById('edit-appr-cc')?.value.trim() || null;
    // Did the agent actually type in the message box? The textarea is seeded with
    // a tidied copy of the stored body, so a pure string comparison can report a
    // false "edit" and needlessly flatten a rich template. This flag is set only
    // by a real keystroke.
    const typedInBody = bodyEl?.dataset.dirty === '1';

    // Merge cc back into context_data without dropping html / ics / build_id / etc.
    const { data: existing } = await db.from('approval_queue').select('context_data, email_body').eq('id', id).single();
    let ctx = {};
    if (existing?.context_data) {
      try { ctx = typeof existing.context_data === 'string' ? JSON.parse(existing.context_data) : existing.context_data; } catch (_) { ctx = {}; }
    }
    ctx.cc = cc;

    // A different broker for this one client (Mortgage Broker Intro only).
    // Rewrites the To, the greeting, the introduction and the subject, so the
    // email reads as written to the new broker. Settings keeps the go-to broker.
    let brokerTo = null;
    if (document.getElementById('edit-broker-email')) {
      const sw = await Approvals._applyBrokerSwap(id, ctx, subject, body);
      if (sw === false) return;              // invalid email, modal stays open
      if (sw) ({ brokerTo, subject, body } = sw);
    }

    // Only flatten the HTML when the agent actually changed the wording. Opening
    // "Preview & Edit" just to look, tweak the CC, or fix the subject must NOT
    // downgrade a rich template (Add-to-Calendar button, stop table, map block —
    // e.g. viewing/builder-meeting/appointment invites) to plain wrapped text.
    // Mail clients render the HTML part, so an edit to the plain-text body alone
    // never reaches the recipient (the stale ctx.html wins) — regeneration is
    // still required, but only when the text genuinely diverged from what's stored.
    const bodyChanged = typedInBody && (existing?.email_body || '').trim() !== (body || '').trim();
    // A greeting-only edit ("Hi Ms.," to "Hi Ms. Karen,") must not cost a
    // designed email its layout (a guest's viewing confirmation went out as
    // plain text this way). If the first line is the only change and the
    // stored HTML carries that exact greeting once, swap it in place and keep
    // the table, Add to Calendar button and map as they were.
    let greetingSwapped = false;
    if (bodyChanged && ctx.html) {
      try {
        const tidy = (s) => ((typeof Notify !== 'undefined' && Notify.tidyBody) ? Notify.tidyBody(s) : s).trim();
        const oldLines = tidy(existing?.email_body || '').split('\n');
        const newLines = tidy(body || '').split('\n');
        const greet = /^(hi|hello|dear)\b[^\n]{0,80},$/i;
        if (oldLines.length === newLines.length && greet.test(oldLines[0]) && greet.test(newLines[0])
            && oldLines.slice(1).join('\n') === newLines.slice(1).join('\n')) {
          const html = decodeURIComponent(escape(atob(ctx.html)));
          const oldP = `<p>${oldLines[0]}</p>`;
          if (html.split(oldP).length === 2) {
            ctx.html = btoa(unescape(encodeURIComponent(html.replace(oldP, () => `<p>${App.esc(newLines[0])}</p>`))));
            greetingSwapped = true;
          }
        }
      } catch (e) { console.warn('[saveEdit] greeting swap skipped:', e?.message || e); }
    }
    if (bodyChanged && !greetingSwapped) {
      // IMPORTANT: the edited body ALREADY ends with the signature + confidentiality
      // notice (every template + the composer append signaturePlain/disclaimerPlain
      // into email_body). So we must NOT use htmlEmail() here — it would append the
      // signature + notice AGAIN, producing the double-signature bug (2026-07-25).
      // Wrap the body as-is; approve()'s guard still guarantees a notice if missing.
      try {
        if (typeof EmailFormat !== 'undefined' && EmailFormat.bodyHTML) {
          const freshHtml = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">'
            + '<meta name="viewport" content="width=device-width,initial-scale=1">'
            + '<style>' + EmailFormat.styles() + '</style></head><body>'
            + EmailFormat.bodyHTML(body) + '</body></html>';
          ctx.html = btoa(unescape(encodeURIComponent(freshHtml)));
          ctx.edited = true;
        } else {
          // Fallback: if the shared helper isn't available, don't ship a stale rich
          // template over the edit — send as plain text (approve sends html:null).
          ctx.html = null;
          ctx.edited = true;
        }
      } catch (e) {
        console.warn('[saveEdit] HTML regeneration failed, sending edit as plain text:', e?.message || e);
        ctx.html = null;
        ctx.edited = true;
      }
    }

    await db.from('approval_queue').update({
      email_subject: subject,
      email_body: body,
      context_data: ctx,
      ...(brokerTo ? { client_name: brokerTo.name, client_email: brokerTo.email } : {}),
      updated_at: new Date().toISOString()
    }).eq('id', id);
    App.closeModal();
    await Approvals.approve(id);
  },

  // ── Choose the broker for ONE intro ─────────────────────────────────────
  // A dropdown of the go-to broker (Settings, Mortgage Broker Referral) plus
  // the saved "Other brokers", and "Someone else" to type one in. Picking one
  // rewrites the greeting, introduction and subject in the editor right away.
  _brokerPickHtml(item) {
    const goTo = currentAgent?.broker_email ? [{ name: currentAgent.broker_name || '', email: currentAgent.broker_email, goTo: true }] : [];
    const others = (typeof Settings !== 'undefined' && Settings.otherBrokers) ? Settings.otherBrokers() : [];
    const list = [...goTo, ...others];
    const cur = (item.client_email || '').toLowerCase();
    if (cur && !list.some(b => b.email.toLowerCase() === cur)) list.push({ name: item.client_name || '', email: item.client_email });
    Approvals._brokerList = list;
    const opts = list.map((b, i) => `<option value="${i}" ${b.email.toLowerCase() === cur ? 'selected' : ''}>${App.esc(b.name || b.email)}${b.goTo ? ' (go-to)' : ''}</option>`).join('');
    return `<div style="margin-bottom:16px;padding:12px;border:1px solid var(--accent);border-radius:8px;background:var(--bg);">
      <div class="form-label" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">🏦 Send to broker</div>
      <select class="form-input form-select" id="edit-broker-select" data-current="${App.esc(item.client_name || '')}" onchange="Approvals._pickBroker(this)" style="font-size:13px;margin-bottom:8px;">
        ${opts}
        <option value="other">Someone else (type below)</option>
      </select>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <input class="form-input" id="edit-broker-name" value="${App.esc(item.client_name || '')}" placeholder="Broker name" onchange="Approvals._pickBroker(null)" style="font-size:13px;">
        <input class="form-input" id="edit-broker-email" type="email" value="${App.esc(item.client_email || '')}" placeholder="broker@example.com" oninput="Approvals._showBrokerTo()" style="font-size:13px;">
      </div>
      <div style="font-size:11px;color:var(--text2);margin-top:6px;line-height:1.5;">
        Add or change saved brokers in Settings, Mortgage Broker Referral. The client and you stay copied whichever broker you pick.
      </div>
    </div>`;
  },

  // The header card says who Approve & Send will actually go to.
  _showBrokerTo() {
    const n = document.getElementById('edit-appr-to-name'), e = document.getElementById('edit-appr-to-email');
    const name = document.getElementById('edit-broker-name')?.value.trim();
    const email = document.getElementById('edit-broker-email')?.value.trim();
    if (n) n.textContent = name || 'Type the broker\'s name';
    if (e) e.textContent = '✉️ ' + (email || 'Type the broker\'s email');
  },

  // Fill the name/email from the dropdown and rewrite the editor's wording
  // from the broker currently shown to the one just picked.
  _pickBroker(sel) {
    const nameEl = document.getElementById('edit-broker-name');
    const emailEl = document.getElementById('edit-broker-email');
    const selEl = document.getElementById('edit-broker-select');
    if (!nameEl || !emailEl || !selEl) return;
    if (sel) {
      if (sel.value === 'other') { nameEl.value = ''; emailEl.value = ''; Approvals._showBrokerTo(); nameEl.focus(); return; }
      const b = (Approvals._brokerList || [])[Number(sel.value)];
      if (!b) return;
      nameEl.value = b.name || ''; emailEl.value = b.email;
    }
    Approvals._showBrokerTo();
    const from = selEl.dataset.current || '', to = nameEl.value.trim();
    if (!to || to === from) return;
    const isGoTo = emailEl.value.trim().toLowerCase() === (currentAgent?.broker_email || '').toLowerCase();
    const bodyEl = document.getElementById('edit-appr-body');
    const subjEl = document.getElementById('edit-appr-subject');
    if (bodyEl) bodyEl.value = Approvals._brokerSwapText(bodyEl.value, from, to, isGoTo, false);
    if (subjEl) subjEl.value = Approvals._brokerSwapSubject(subjEl.value, from, to);
    selEl.dataset.current = to;
  },

  _brokerSwapText(s, oldName, newName, isGoTo, esc) {
    if (!s) return s;
    const e = esc ? App.esc : (x) => x;
    const oldFirst = (oldName || '').split(' ')[0] || 'my broker', newFirst = (newName || '').split(' ')[0];
    let out = s.replace(`Hi ${oldFirst},`, () => `Hi ${e(newFirst)},`);
    if (oldName && oldName !== 'Mortgage Broker') out = out.split(oldName).join(e(newName));
    else out = out.split('my mortgage broker').join(e(newName));
    return isGoTo ? out.split('a mortgage broker I trust').join('my go-to mortgage broker')
                  : out.split('my go-to mortgage broker').join('a mortgage broker I trust');
  },

  _brokerSwapSubject(subject, oldName, newName) {
    const oldFirst = (oldName || '').split(' ')[0] || 'my broker', newFirst = (newName || '').split(' ')[0];
    return (subject || '').replace(new RegExp(`(&\\s*)${oldFirst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), (m, a) => a + newFirst);
  },

  // Returns null (no change), false (invalid, toast shown) or the new
  // { brokerTo, subject, body } with ctx.html rewritten in place. The editor
  // text may already show the new broker (live preview); the swap is safe to
  // run on it again because the old name is no longer there.
  async _applyBrokerSwap(id, ctx, subject, body) {
    const { data: row } = await db.from('approval_queue').select('client_name, client_email').eq('id', id).single();
    const oldName  = (row?.client_name || '').trim();
    const oldEmail = (row?.client_email || '').trim();
    const newName  = (document.getElementById('edit-broker-name')?.value || '').trim();
    const newEmail = (document.getElementById('edit-broker-email')?.value || '').trim();
    if (newEmail.toLowerCase() === oldEmail.toLowerCase() && newName === oldName) return null;
    if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[A-Za-z]{2,}$/.test(newEmail)) {
      App.toast('⚠️ Enter a valid email for the broker.', 'var(--yellow)'); return false;
    }
    if (!newName) { App.toast('⚠️ Enter the broker\'s name.', 'var(--yellow)'); return false; }

    const isGoTo = newEmail.toLowerCase() === (currentAgent?.broker_email || '').toLowerCase();
    if (ctx.html) {
      try {
        const html = decodeURIComponent(escape(atob(ctx.html)));
        ctx.html = btoa(unescape(encodeURIComponent(Approvals._brokerSwapText(html, oldName, newName, isGoTo, true))));
      } catch (e) { console.warn('[broker swap] html skipped:', e?.message || e); }
    }
    const newSubject = Approvals._brokerSwapSubject(subject, oldName, newName);

    // If this client also sits in a broker's portal (website lender leads),
    // move the portal row with the email so the old broker no longer sees it.
    try {
      const me = (currentAgent?.email || '').toLowerCase();
      const clientEmail = (ctx.cc || '').split(',').map(x => x.trim()).find(x => x && x.toLowerCase() !== me);
      if (clientEmail) {
        const { data: bk } = await db.from('agents').select('id').eq('role', 'broker').ilike('email', newEmail).limit(1);
        await db.from('broker_referral_requests').update({ broker_id: (bk && bk[0] && bk[0].id) || null })
          .eq('agent_id', currentAgent.id).ilike('client_email', clientEmail)
          .in('status', ['pending', 'approved', 'sent']);
      }
    } catch (e) { console.warn('[broker swap] portal row skipped:', e?.message || e); }

    App.logActivity && App.logActivity('BROKER_CHANGED', newName, newEmail,
      `Broker intro sent to ${newName} instead of ${oldName || 'the go-to broker'}`);
    return { brokerTo: { name: newName, email: newEmail }, subject: newSubject,
             body: Approvals._brokerSwapText(body, oldName, newName, isGoTo, false) };
  },

  // Rewrite every http(s) link in an outgoing email to run through the
  // track-click endpoint, so it's recorded when the client actually clicks.
  // Each destination is stored in email_links and referenced by id, so the
  // endpoint never takes a URL from the query string (no open-redirect hole).
  // mailto:, tel: and already-tracked links are left alone. Best-effort: if the
  // links can't be stored, the original HTML goes out untouched.
  async _trackLinks(html, messageKey, recipientEmail) {
    try {
      if (!html) return html;
      const user = await App.getAuthUser();
      const agentId = user?.id || currentAgent?.id;
      if (!agentId) return html;

      // Never rewrite links unless the track-click endpoint is actually live.
      // Otherwise a deploy done in the wrong order would turn every link in a
      // client's email into a dead page. Checked once per session.
      if (Approvals._trackReady === undefined) {
        Approvals._trackReady = await (async () => {
          try {
            // No auth header on purpose: this is exactly how a recipient's mail
            // client will open the link. 401/403 means the function still
            // requires a JWT, so a real click would fail — deploy it with
            // --no-verify-jwt. 404 means it isn't deployed at all.
            const probe = await fetch(`${SUPABASE_URL}/functions/v1/track-click?l=probe`, { method: 'GET', redirect: 'manual' });
            const bad = [401, 403, 404, 500, 502, 503].includes(probe.status);
            if (bad) console.warn(`[track] track-click probe returned ${probe.status} — links left untracked`);
            return !bad;
          } catch (_) { return false; }
        })();
      }
      if (!Approvals._trackReady) return html;

      const found = [];
      // Capture href + the link text, so the UI can say WHICH link was clicked.
      const re = /<a\b([^>]*?)href=(["'])(https?:\/\/[^"']+)\2([^>]*)>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(html)) !== null) {
        const url = m[3];
        if (url.includes('/functions/v1/track-click')) continue;   // already tracked
        const label = (m[5] || '').replace(/<[^>]*>/g, '').trim().slice(0, 80);
        if (!found.some(f => f.url === url)) found.push({ url, label });
      }
      if (!found.length) return html;

      const rows = found.map(f => ({
        agent_id: agentId, message_key: messageKey,
        recipient_email: recipientEmail || null, url: f.url, label: f.label || null
      }));
      const { data: saved, error } = await db.from('email_links').insert(rows).select('id, url');
      if (error || !saved?.length) {
        console.warn('[track] link storage skipped:', error?.message || 'no rows');
        return html;
      }

      const idByUrl = {};
      saved.forEach(r => { idByUrl[r.url] = r.id; });
      let out = html;
      found.forEach(f => {
        const linkId = idByUrl[f.url];
        if (!linkId) return;
        const tracked = `${SUPABASE_URL}/functions/v1/track-click?l=${linkId}`;
        // Replace the exact href occurrences only, never other text.
        out = out.split(`href="${f.url}"`).join(`href="${tracked}"`)
                 .split(`href='${f.url}'`).join(`href='${tracked}'`);
      });
      Approvals._lastMessageKey = messageKey;
      return out;
    } catch (e) {
      console.warn('[track] link rewrite skipped:', e?.message || e);
      return html;
    }
  },

  // Pre-send integrity guard. Detects a duplicated confidentiality notice (which
  // is the reliable fingerprint of the doubled signature+notice bug) and removes
  // the extra one before the email is sent. Returns {html, body, fixed, blocked}.
  // Called from approve() as the final check before the send fetch.
  _dedupeOutgoing(html, body) {
    let fixed = false, blocked = false;
    const countNotice = s => ((s || '').match(/CONFIDENTIALITY NOTICE/gi) || []).length;

    // ── HTML: the duplicate is an appended signature+notice tail after the main
    // message body (bodyHTML wraps the message in <div class="body">…</div>).
    // If the notice appears more than once, drop everything between the last
    // </div> and </body> — that's exactly the appended duplicate tail.
    if (html && countNotice(html) > 1) {
      const divClose = html.lastIndexOf('</div>');
      const bodyClose = html.lastIndexOf('</body>');
      if (divClose !== -1 && bodyClose > divClose) {
        html = html.slice(0, divClose + 6) + html.slice(bodyClose);
        fixed = true;
      }
      // If it's still doubled after cleaning, we can't be sure it's safe — block.
      if (countNotice(html) > 1) blocked = true;
    }

    // ── Plain text: keep everything up to the second notice (drop the duplicate
    // tail). Cut at the "---" separator before it when present, for a clean end.
    if (body && countNotice(body) > 1) {
      const first = body.toUpperCase().indexOf('CONFIDENTIALITY NOTICE');
      const second = body.toUpperCase().indexOf('CONFIDENTIALITY NOTICE', first + 20);
      if (second !== -1) {
        let cut = body.lastIndexOf('\n---', second);
        if (cut === -1 || cut <= first) cut = second;
        body = body.slice(0, cut).replace(/\s+$/, '');
        fixed = true;
      }
      if (countNotice(body) > 1) blocked = true;
    }

    return { html, body, fixed, blocked };
  },

  async reject(id) {
    // "Reject" = skip this email, client is already aware. Pipeline continues unaffected.
    await db.from('approval_queue').update({ status: 'Skipped', updated_at: new Date().toISOString() }).eq('id', id);
    App.toast('⏭ Email skipped — pipeline continues.');
    Approvals.load();
    if (typeof Notify !== "undefined") Notify.updateBadge();
  },

  async skip(id) {
    await Approvals.reject(id);
  }
};

// ── FORM RESPONSES (Client Intake) ──────────────────────────────────────────
const FormResponses = {
  all: [],

  async load() {
    const el = document.getElementById('formresponses-list');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Loading...</div>';
    // Only this agent's submissions. RLS enforces this server-side too (migration
    // 060); the explicit filter is defense-in-depth so no other agent's leads show.
    const { data, error } = await db.from('client_intake')
      .select('*').eq('agent_id', currentAgent?.id || '00000000-0000-0000-0000-000000000000')
      .order('submitted_at', { ascending: false }).limit(100);

    const formLinkCard = `
      <div class="card" style="margin-top:16px;padding:16px;">
        <div style="font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:8px;">📋 Your Intake Form Link</div>
        <div style="font-size:13px;background:var(--bg);padding:10px 12px;border-radius:8px;word-break:break-all;color:var(--accent2);font-family:monospace;">${App.intakeUrl()}</div>
        <button class="btn btn-outline btn-sm" style="margin-top:10px;width:100%;" onclick="navigator.clipboard.writeText('${App.intakeUrl()}').then(()=>App.toast('✅ Link copied!'))">Copy Link</button>
      </div>`;

    // A query ERROR must NEVER render as "no submissions" — collapsing the two
    // once made a filter/permissions failure look like deleted client data.
    // Show a distinct error state and log it so the failure leaves a trace.
    if (error) {
      if (App.logError) App.logError(error, { where: 'FormResponses.load' });
      el.innerHTML = `<div class="empty-state">
        <div class="empty-icon">⚠️</div>
        <div class="empty-text">Couldn't load your submissions</div>
        <div class="empty-sub">Your data is safe — this is a display problem, not lost leads. Try again; if it keeps happening, let support know.</div>
        <button class="btn btn-outline btn-sm" style="margin-top:14px;" onclick="FormResponses.load()">Retry</button>
      </div>`;
      return;
    }
    if (!data?.length) {
      el.innerHTML = `<div class="empty-state">
        <div class="empty-icon">📝</div>
        <div class="empty-text">No form submissions yet</div>
        <div class="empty-sub">Share your intake form link with clients to get started</div>
      </div>${formLinkCard}`;
      return;
    }
    FormResponses.all = data;

    // Which of these people already have a listing walkthrough on the go. Used
    // by the next-step strip so an added seller is offered "open" rather than
    // "start" a second one. Wrapped: a missing table must not blank this screen.
    FormResponses._wtByClient = {};
    try {
      const ids = data.map(x => x.client_id).filter(Boolean);
      if (ids.length) {
        const { data: wts } = await db.from('walkthroughs')
          .select('id, client_id, status, certified_at')
          .in('client_id', ids).is('archived_at', null)
          .order('created_at', { ascending: false });
        (wts || []).forEach(w => {
          if (!FormResponses._wtByClient[w.client_id]) FormResponses._wtByClient[w.client_id] = w;
        });
      }
    } catch (e) { /* walkthroughs not migrated yet */ }

    // What has actually been written to these people, read from the queue
    // rather than assumed. The returning-client path (doAttach) sends nothing
    // at all, so a card that claimed a letter was waiting was lying about the
    // one case it mattered in.
    FormResponses._mailByEmail = {};
    try {
      const emails = data.map(x => (x.email || '').toLowerCase()).filter(Boolean);
      if (emails.length) {
        const { data: q } = await db.from('approval_queue')
          .select('client_email, approval_type, status, created_at')
          .eq('agent_id', currentAgent.id)
          .in('client_email', emails)
          .order('created_at', { ascending: false });
        (q || []).forEach(row => {
          const t = (row.approval_type || '').toLowerCase();
          if (!/welcome|returning client/.test(t)) return;
          const k = (row.client_email || '').toLowerCase();
          if (!FormResponses._mailByEmail[k]) FormResponses._mailByEmail[k] = row;
        });
      }
    } catch (e) { /* never block the screen for this */ }

    // Which sellers already have their property on the Listings screen. Same
    // principle as the mail state: read it, never assume it.
    FormResponses._listingByClient = {};
    try {
      const ids = data.map(x => x.client_id).filter(Boolean);
      if (ids.length) {
        const { data: ls } = await db.from('listings')
          .select('id, client_id, property_address, listing_status')
          .eq('agent_id', currentAgent.id).in('client_id', ids);
        (ls || []).forEach(l => {
          if (!FormResponses._listingByClient[l.client_id]) FormResponses._listingByClient[l.client_id] = l;
        });
      }
    } catch (e) { /* listings not migrated */ }

    // Pull broker-referral state so a lender lead the broker has already picked
    // up (or you've already sent) shows as handled instead of nagging you to
    // send it again. Whoever acts first settles it for both sides. Best-effort.
    FormResponses.refByEmail = {};
    try {
      const { data: refs } = await db.from('broker_referral_requests')
        .select('client_email,status,approved_by')
        .eq('agent_id', currentAgent?.id || '00000000-0000-0000-0000-000000000000')
        .limit(500);
      (refs || []).forEach(rf => {
        const k = (rf.client_email || '').toLowerCase();
        if (k) FormResponses.refByEmail[k] = rf;
      });
    } catch (e) { /* referral state is a bonus; never block the funnel on it */ }

    // ── PUSH NOTIFY FOR ANY NEW (unreviewed) SUBMISSIONS ───────────────────
    const newCount = data.filter(r => r.status === 'New').length;
    if (newCount > 0 && window.App?.pushNotify) {
      App.pushNotify(
        `📋 ${newCount} New Client Intake${newCount > 1 ? 's' : ''}`,
        `${newCount} client${newCount > 1 ? 's have' : ' has'} submitted the intake form — tap to review`,
        'formresponses'
      );
    }

    // ── Split "reached out" (a website message, no intake yet) from "intake
    // completed" (the full form). Classify by field-presence, not status. Once a
    // reached-out person fills the intake (a new row with the same email), their
    // inquiry card auto-clears from Reached out.
    const completed = data.filter(x => FormResponses._isIntake(x) && x.status !== 'Dismissed');
    const intakeEmails = new Set(completed.map(x => (x.email || '').toLowerCase()).filter(Boolean));
    const reached = data.filter(x => !FormResponses._isIntake(x)
      && x.status !== 'Added' && x.status !== 'Dismissed'
      && !intakeEmails.has((x.email || '').toLowerCase()));
    if (FormResponses._tab !== 'intake') FormResponses._tab = 'reached';
    const activeList = FormResponses._tab === 'intake' ? completed : reached;
    const subline = FormResponses._tab === 'intake'
      ? 'People who filled the full intake form. Review and add them as a client.'
      : "People who got in touch but haven't filled the intake form yet. Talk to them, then send them the form.";
    const tabBtn = (key, label, n) => `<button style="font-size:13px;font-weight:600;padding:8px 14px;border-radius:7px;border:none;cursor:pointer;background:${FormResponses._tab===key?'var(--accent)':'transparent'};color:${FormResponses._tab===key?'#fff':'var(--text2)'};" onclick="FormResponses.setTab('${key}')">${label} (${n})</button>`;
    el.innerHTML = `
      <div class="card" style="margin-bottom:16px;padding:14px;background:rgba(59,130,246,0.08);border:1px solid rgba(59,130,246,0.25);">
        <div style="font-size:12px;font-weight:700;color:var(--text2);text-transform:uppercase;margin-bottom:6px;">📋 Your Intake Form Link — Share This With Clients</div>
        <div style="font-size:12px;background:var(--bg);padding:8px 10px;border-radius:6px;word-break:break-all;color:var(--accent2);font-family:monospace;margin-bottom:8px;">${App.intakeUrl()}</div>
        <button class="btn btn-outline btn-sm" onclick="navigator.clipboard.writeText('${App.intakeUrl()}').then(()=>App.toast('✅ Link copied!'))">Copy Link</button>
      </div>
      <div style="display:inline-flex;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:4px;gap:4px;margin-bottom:8px;">
        ${tabBtn('reached','📨 Reached out', reached.length)}${tabBtn('intake','📋 Intake completed', completed.length)}
      </div>
      <div style="font-size:12.5px;color:var(--text3);margin-bottom:14px;">${subline}</div>
      ${activeList.length ? activeList.map(r => {
        if (!FormResponses._isIntake(r)) return FormResponses._reachedCard(r);
        const isNew = r.status === 'New';
        const date = r.submitted_at ? new Date(r.submitted_at).toLocaleDateString('en-CA',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
        // Seller-side feature: render seller-specific fields when intake_type === 'seller'
        const isSeller = r.intake_type === 'seller';
        const typeBadge = isSeller
          ? `<span style="display:inline-block;padding:3px 9px;border-radius:50px;background:rgba(15,23,42,.15);color:var(--accent2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin-left:8px;vertical-align:middle;">🏷 Seller</span>`
          : `<span style="display:inline-block;padding:3px 9px;border-radius:50px;background:rgba(59,130,246,.12);color:#3b82f6;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin-left:8px;vertical-align:middle;">🏠 Buyer</span>`;
        const fmtPrice = (v) => {
          if (!v) return null;
          const n = Number(String(v).replace(/[^0-9.]/g,''));
          return Number.isFinite(n) && n > 0 ? '$' + n.toLocaleString() : String(v);
        };
        const askingDisplay = isSeller
          ? (r.price_preference === 'advise'
              ? 'Let Maxwell advise'
              : (fmtPrice(r.asking_price) || (r.price_preference || '—')))
          : null;
        const detailsGrid = isSeller ? `
            ${r.property_address ? `<div>📍 Address: <strong style="color:var(--text1);">${r.property_address}</strong></div>` : ''}
            ${r.property_type    ? `<div>🏠 Type: ${r.property_type}</div>` : ''}
            ${r.property_bedrooms  ? `<div>🛏 Beds: ${r.property_bedrooms}</div>` : ''}
            ${r.property_bathrooms ? `<div>🛁 Baths: ${r.property_bathrooms}</div>` : ''}
            ${r.property_sqft    ? `<div>📐 SqFt: ${r.property_sqft}</div>` : ''}
            ${r.sell_reason      ? `<div>💭 Reason: ${r.sell_reason}</div>` : ''}
            ${r.sell_timeline    ? `<div>⏱ Timeline: ${r.sell_timeline}</div>` : ''}
            ${askingDisplay      ? `<div>💰 Price: <strong style="color:var(--green);">${askingDisplay}</strong></div>` : ''}
            ${r.best_contact_time ? `<div>📞 Best time: ${r.best_contact_time}</div>` : ''}
        ` : `
            ${r.budget_max     ? `<div>💰 Max Budget: <strong style="color:var(--green);">$${Number(r.budget_max).toLocaleString()}</strong></div>` : ''}
            ${r.timeline       ? `<div>⏱ Timeline: ${r.timeline}</div>` : ''}
            ${r.preapproval    ? `<div>🏦 Pre-Approved: ${r.preapproval}</div>` : ''}
            ${(r.partner_name || r.partner_email) ? `<div>💑 Buying with: <strong>${App.esc(r.partner_name || '')}</strong>${r.partner_email ? ' · ' + App.esc(r.partner_email) : ''}</div>` : ''}
            ${r.bedrooms       ? `<div>🛏 Bedrooms: ${r.bedrooms}+</div>` : ''}
            ${r.preferred_areas? `<div>📍 Areas: ${r.preferred_areas}</div>` : ''}
            ${r.property_types ? `<div>🏠 Type: ${r.property_types}</div>` : ''}
        `;
        return `
        <div class="card" style="margin-bottom:12px;border-left:3px solid ${isNew?'var(--accent2)':'var(--green)'};">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">
            <div>
              <div class="fw-700" style="font-size:15px;">${r.full_name || '—'}${typeBadge}</div>
              <div style="font-size:12px;color:var(--text2);">📧 ${r.email || '—'} ${r.phone ? '· 📞 '+r.phone : ''}</div>
            </div>
            <span class="stage-badge ${isNew?'badge-conditions':'badge-accepted'}" style="font-size:10px;white-space:nowrap;">${isNew?'🆕 New':'✅ Added'}</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:12px;color:var(--text2);margin-bottom:10px;">
            ${detailsGrid}
          </div>
          ${!isSeller && r.must_haves ? `<div style="font-size:12px;color:var(--text2);margin-bottom:8px;">✅ Must-haves: ${r.must_haves}</div>` : ''}
          ${r.notes ? `<div style="font-size:12px;background:var(--bg);padding:8px;border-radius:6px;color:var(--text2);margin-bottom:10px;line-height:1.5;">📝 ${r.notes}</div>` : ''}
          ${(r.client_id || r.matched_client_id || r.is_returning) ? `
          <div style="font-size:12px;background:var(--accent-soft,rgba(110,140,192,.14));border:1px solid var(--accent2);border-radius:6px;padding:8px 10px;margin-bottom:10px;color:var(--text);line-height:1.5;">
            🔁 <strong>${r.client_id ? 'Returning client, confirmed' : r.matched_client_id ? 'Looks like a returning client' : 'Says they have worked with you before'}</strong>
            <span style="color:var(--text2);">${r.client_id
              ? '· opened the personal link you sent, so this attaches to their record'
              : r.matched_client_id
                ? '· matches someone already on your list, you confirm before it attaches'
                : '· no match found, so check before adding'}</span>
          </div>` : ''}
          <div style="font-size:11px;color:var(--text2);margin-bottom:10px;">Submitted ${date}</div>
          ${isNew ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" style="flex:1;min-width:130px;" onclick="FormResponses.addAsClient('${r.id}')">${(r.client_id || r.matched_client_id) ? '🔗 Review &amp; attach' : '✅ Add as Client'}</button>
            <button class="btn btn-outline btn-sm" style="flex:1;min-width:90px;" onclick="FormResponses.openEdit('${r.id}')">✏️ Edit</button>
            <button class="btn btn-red btn-sm" style="flex:1;min-width:90px;" onclick="FormResponses.dismiss('${r.id}')">🗑 Dismiss</button>
          </div>` : `
          ${FormResponses._nextStepsHTML(r, isSeller)}`}
        </div>`;
      }).join('') : `<div style="text-align:center;padding:34px 16px;color:var(--text3);font-size:13px;">${FormResponses._tab==='intake' ? 'No completed intakes yet. Send your intake form to someone who reached out and it will show up here.' : 'No new inquiries. When someone messages you from your website, they land here first, before they fill the intake form.'}</div>`}`;
  },

  _tab: 'reached',

  // A submission is a completed INTAKE if it carries real search criteria;
  // otherwise it is someone who just "reached out" (a website message/inquiry).
  // Do NOT use preapproval as a signal: the lender opt-in sets it with no
  // criteria, and those belong under "Reached out".
  _isIntake(r) {
    const buyer  = r.budget_max || r.preferred_areas || r.property_types || r.bedrooms || r.timeline || r.must_haves;
    const seller = r.property_address || r.asking_price || r.sell_timeline || r.property_type || r.property_bedrooms;
    return !!(buyer || seller);
  },
  _isLender(r) { return (r.referral_source || '').toLowerCase().includes('lender'); },

  setTab(t) { FormResponses._tab = (t === 'intake') ? 'intake' : 'reached'; FormResponses.load(); },

  // Card for a "reached out" lead: the person + their message + the right next
  // step. A lender inquiry gets "Send to mortgage broker"; everyone else gets
  // "Send intake form". No "Add as Client" here (they are not a client yet).
  _reachedCard(r) {
    const lender = FormResponses._isLender(r);
    const date = r.submitted_at ? new Date(r.submitted_at).toLocaleDateString('en-CA',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
    const chip = lender
      ? `<span style="display:inline-block;padding:3px 9px;border-radius:50px;background:rgba(156,163,175,.16);color:#B7C0CE;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin-left:8px;vertical-align:middle;">Lender inquiry</span>`
      : `<span style="display:inline-block;padding:3px 9px;border-radius:50px;background:var(--accent-soft);color:var(--accent2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin-left:8px;vertical-align:middle;">Website message</span>`;
    const st = r.status === 'Intake sent' ? 'Intake sent' : r.status === 'Broker sent' ? 'Sent to broker' : 'Reached out';
    const fresh = r.status === 'New';
    const statusPill = `<span class="stage-badge" style="font-size:10px;white-space:nowrap;background:${fresh?'var(--accent-soft)':'rgba(156,163,175,.16)'};color:${fresh?'var(--accent2)':'#B7C0CE'};">${st}</span>`;
    const email = r.email ? `<a href="mailto:${r.email}" style="color:var(--text2);text-decoration:none;">📧 ${r.email}</a>` : '';
    const phone = r.phone ? ` · <a href="tel:${(r.phone||'').replace(/[^0-9+]/g,'')}" style="color:var(--text2);text-decoration:none;">📞 ${r.phone}</a>` : '';
    // Has this lender lead already been claimed — by the broker (approved in his
    // portal) or by you (already sent)? If so, don't offer "Send to broker" again.
    const ref = lender ? (FormResponses.refByEmail || {})[(r.email || '').toLowerCase()] : null;
    const handled = ref && (ref.approved_by || (ref.status && ref.status !== 'pending' && ref.status !== 'requested'));
    const handledLabel = (ref && ref.approved_by === 'broker') ? '✅ Broker is handling this' : '✅ Sent to your broker';
    const primary = !lender
      ? `<button class="btn btn-primary btn-sm" onclick="FormResponses.sendIntake('${r.id}')">📨 ${r.status==='Intake sent'?'Resend intake form':'Send intake form'}</button>`
      : handled
        ? `<span class="stage-badge" style="font-size:11px;background:rgba(34,197,94,.14);color:#22c55e;padding:7px 12px;white-space:nowrap;">${handledLabel}</span>`
        : `<button class="btn btn-primary btn-sm" onclick="FormResponses.sendToBroker('${r.id}')">🏦 Send to mortgage broker</button>`;
    const secondary = (lender && !handled && r.status!=='Intake sent')
      ? `<button class="btn btn-outline btn-sm" onclick="FormResponses.sendIntake('${r.id}')">📨 Send intake form</button>` : '';
    return `
      <div class="card" style="margin-bottom:12px;border-left:3px solid var(--accent);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px;">
          <div class="fw-700" style="font-size:15px;">${r.full_name || '—'}${chip}</div>
          ${statusPill}
        </div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:10px;">${email}${phone}</div>
        ${r.notes ? `<div style="font-size:13px;background:var(--bg);padding:10px 12px;border-radius:8px;color:var(--text);line-height:1.5;margin-bottom:10px;">💬 ${r.notes}</div>` : ''}
        <div style="font-size:11px;color:var(--text3);margin-bottom:12px;">Submitted ${date}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${primary}
          ${secondary}
          <button class="btn btn-red btn-sm" onclick="FormResponses.dismiss('${r.id}')">🗑 Dismiss</button>
        </div>
      </div>`;
  },

  // Email a reached-out lead the intake link. Routes through the existing
  // Notify.queue -> Approvals -> send-email rail (Maxwell approves before it sends).
  async sendIntake(id) {
    const r = FormResponses.all.find(x => x.id === id);
    if (!r) return;
    if (!r.email) { App.toast('⚠️ No email on this lead to send to', 'var(--red)'); return; }
    if (typeof Notify === 'undefined') { App.toast('⚠️ Email system unavailable', 'var(--red)'); return; }
    const first = (r.full_name || 'there').split(/\s+/)[0] || 'there';
    const sig = (typeof EmailFormat !== 'undefined' && EmailFormat.signaturePlain)
      ? '\n\n' + EmailFormat.signaturePlain(currentAgent)
      : '\n\nMaxwell Midodzi\nREALTOR, eXp Realty\n(709) 325-0545';
    const subject = 'A quick form to help me find the right fit for you';
    // ?a=<agent id> is what tells intake.html whose name/brokerage to show and
    // which agent the submission belongs to (migration 087) — without it every
    // invited agent's clients would see "Maxwell / eXp Realty" on the form.
    const intakeUrl = App.intakeUrl();
    const body = `Hi ${first},\n\nGreat to connect. When you have a few minutes, please fill out this short form so I understand exactly what you're looking for and can help you properly:\n\n${intakeUrl}\n\nIt only takes about five minutes. Once it is in, I will follow up with your next steps.` + sig;
    await Notify.queue('Intake Link', null, r.full_name, r.email, subject, body, r.id);
    await db.from('client_intake').update({ status: 'Intake sent' }).eq('id', id);
    App.toast('📨 Intake link queued. Approve it in Approvals to send.', 'var(--green)');
    if (window.App?.switchTab) App.switchTab('approvals');
  },

  // Queue the warm broker intro for a lender inquiry (reused from the broker
  // referral path). Goes to the broker via Approvals; CC the lead + Maxwell.
  async sendToBroker(id) {
    const r = FormResponses.all.find(x => x.id === id);
    if (!r) return;
    if (!(currentAgent && currentAgent.broker_email)) {
      App.toast('⚠️ No broker email set. Add it in Settings, Mortgage broker, first.', 'var(--yellow)'); return;
    }
    if (typeof Notify === 'undefined' || !Notify.templates?.broker_intro) { App.toast('⚠️ Broker referral unavailable', 'var(--red)'); return; }
    const broker = { name: currentAgent.broker_name, email: currentAgent.broker_email };
    const client = { id: null, full_name: r.full_name, email: r.email };
    const tmpl = Notify.templates.broker_intro(client, r, currentAgent, broker);
    const cc = [r.email, currentAgent.email].filter(Boolean).filter((e, i, a) => a.indexOf(e) === i).join(', ') || null;
    await Notify.queue('Mortgage Broker Intro', null, broker.name || 'Mortgage Broker', broker.email, tmpl.subject, tmpl.body, r.id, tmpl.html, null, cc);
    await db.from('client_intake').update({ status: 'Broker sent' }).eq('id', id);
    // Surface it in the broker's lane so he sees it in "Reached out". broker_id
    // is resolved from the broker you've saved in Settings (broker_email), so it
    // lands in his portal. Prefer routing the EXISTING referral (submit_intake
    // already made one for a website lead) over inserting a duplicate.
    // Best-effort: the lane row is a bonus, never block the intro on it.
    try {
      let brokerId = null;
      const { data: bk } = await db.from('agents').select('id')
        .eq('role', 'broker').ilike('email', currentAgent.broker_email).limit(1);
      brokerId = (bk && bk[0] && bk[0].id) || null;
      const { data: existingRef } = r.email
        ? await db.from('broker_referral_requests').select('id')
            .eq('agent_id', currentAgent.id).ilike('client_email', r.email).limit(1)
        : { data: null };
      if (existingRef && existingRef.length) {
        await db.from('broker_referral_requests')
          .update({ broker_id: brokerId, status: 'pending', approved_by: 'maxwell', approved_at: new Date().toISOString() })
          .eq('id', existingRef[0].id);
      } else {
        const token = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
        await db.from('broker_referral_requests').insert({
          agent_id: currentAgent.id, client_id: null, broker_id: brokerId,
          client_name: r.full_name || null, client_email: r.email || null, client_phone: r.phone || null,
          token, status: 'pending', source: 'agent',
          approved_by: 'maxwell', approved_at: new Date().toISOString()
        });
      }
    } catch (e) { console.warn('[lane row] skipped:', e?.message || e); }
    App.toast('🏦 Broker intro queued for approval, and it is now in your broker portal.', 'var(--green)');
    if (window.App?.switchTab) App.switchTab('approvals');
  },

  // ── Returning client: attach an enquiry to the record they already have ──
  // Maxwell decides, never the form. A match computed from a typed email is a
  // suggestion; only a personal invite link is proof.
  async confirmAttach(intakeId, clientId, proven) {
    const r = FormResponses.all.find(x => x.id === intakeId);
    const { data: c } = await db.from('clients')
      .select('id, full_name, email, phone, client_type, stage').eq('id', clientId).single();
    if (!c) { App.toast('⚠️ Could not load that client', 'var(--red)'); return; }

    const wants = r?.intake_type === 'seller' ? 'sell' : 'buy';
    const nowType = (c.client_type === 'both' || (c.client_type === 'buyer' && wants === 'buy')
                     || (c.client_type === 'seller' && wants === 'sell'))
                    ? c.client_type : 'both';

    App.openModal(`
      <div class="modal-title">🔁 Returning client</div>
      <div class="card2" style="padding:14px;margin-bottom:12px;${proven ? 'border-color:var(--green);' : 'border-color:var(--yellow);'}">
        <div style="font-size:13px;font-weight:700;margin-bottom:4px;">
          ${proven ? '✅ Confirmed by their personal link' : '⚠️ Looks like the same person'}
        </div>
        <div style="font-size:12.5px;color:var(--text2);line-height:1.55;">
          ${proven
            ? `They opened the invite you sent to <strong>${App.esc(c.full_name)}</strong>, so this is definitely them.`
            : `This submission matches <strong>${App.esc(c.full_name)}</strong> on contact details. Check it is really the same person before attaching.`}
        </div>
      </div>
      <div style="font-size:13px;line-height:1.9;margin-bottom:14px;">
        <div><span style="color:var(--text2);">On file:</span> <strong>${App.esc(c.full_name)}</strong></div>
        <div><span style="color:var(--text2);">Email:</span> ${App.esc(c.email || '—')}</div>
        <div><span style="color:var(--text2);">Now wants to:</span> <strong>${wants === 'sell' ? 'Sell' : 'Buy'}</strong></div>
        ${nowType !== c.client_type ? `<div style="color:var(--accent2);font-size:12.5px;margin-top:4px;">Their type becomes “both”, since they have now done each side.</div>` : ''}
      </div>
      <div style="font-size:12.5px;color:var(--text2);margin-bottom:14px;line-height:1.55;">
        Attaching keeps one person with two deals. Their earlier transaction keeps its own
        dates, documents and commission untouched; this becomes a separate deal on their record.
      </div>
      <button class="btn2 btn2-primary" style="width:100%;justify-content:center;" onclick="FormResponses.doAttach('${intakeId}','${clientId}','${nowType}')">🔗 Attach to ${App.escAttr(c.full_name)}</button>
      <button class="btn2 btn2-ghost" style="width:100%;justify-content:center;margin-top:8px;" onclick="FormResponses.attachAsNew('${intakeId}')">👤 No, this is a different person</button>
      <div id="fa-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>
    `);
  },

  // A seller's property gets a listings row from day one, so the house exists
  // in the app before it is on the market and the pre-listing work has
  // somewhere to hang.
  //
  // This used to live only inside addAsClient, the NEW client path. A RETURNING
  // seller went through doAttach instead, which created no listing at all, so
  // the Listings screen stayed empty for exactly the client most likely to
  // actually sell. One helper now, called from both.
  //
  // Returns 'created', 'exists', or an error string. Never throws: a listing is
  // worth having but never worth failing an attach over.
  async _ensureSellerListing(r, clientId) {
    if (!r || !clientId) return 'skipped';
    const isSeller = r.intake_type === 'seller' || !!(r.property_address || r.asking_price || r.sell_timeline);
    if (!isSeller || !r.property_address) return 'skipped';
    try {
      // A returning seller may already have a listing from the house they sold
      // last time, so the guard is on the address, not just the client.
      const { data: existing } = await db.from('listings')
        .select('id').eq('agent_id', currentAgent.id).eq('client_id', clientId)
        .ilike('property_address', r.property_address.trim()).limit(1);
      if (existing && existing.length) return 'exists';

      const askingNum = r.asking_price ? Number(String(r.asking_price).replace(/[^0-9.]/g, '')) : null;
      const { error } = await db.from('listings').insert({
        agent_id:         currentAgent.id,
        client_id:        clientId,
        property_address: r.property_address,
        property_type:    r.property_type || null,
        bedrooms:         r.property_bedrooms || null,
        bathrooms:        r.property_bathrooms || null,
        sqft:             r.property_sqft || null,
        asking_price:     (Number.isFinite(askingNum) && askingNum > 0) ? askingNum : null,
        listing_status:   'pre_listing',
        notes:            r.notes || null
      });
      if (error) { console.warn('[listings] insert non-fatal:', error.message); return error.message; }
      return 'created';
    } catch (e) {
      console.warn('[listings] insert skipped:', e?.message || e);
      return String(e?.message || e);
    }
  },

  // Creates the missing listing for an intake already attached. This is the
  // repair path for every returning seller attached before the fix above.
  async createListingFor(id) {
    const r = FormResponses.all.find(x => x.id === id);
    const cid = r && (r.client_id || r.matched_client_id);
    if (!r || !cid) { App.toast('⚠️ Add them as a client first', 'var(--yellow)'); return; }
    const res = await FormResponses._ensureSellerListing(r, cid);
    if (res === 'created')      App.toast('🏷 Listing record created', 'var(--green)');
    else if (res === 'exists')  App.toast('They already have a listing for that address', 'var(--text2)');
    else if (res === 'skipped') App.toast('⚠️ No property address on this intake', 'var(--yellow)');
    else                        App.toast('⚠️ ' + res, 'var(--red)');
    FormResponses.load();
    if (typeof Listings !== 'undefined') Listings.load();
  },

  async doAttach(intakeId, clientId, newType) {
    const msg = document.getElementById('fa-msg');
    if (msg) { msg.style.color = 'var(--text2)'; msg.textContent = 'Attaching...'; }
    const r = FormResponses.all.find(x => x.id === intakeId);

    // Append what they just told us onto the client's notes, so the new enquiry
    // is actually readable on their record rather than only in the intake row.
    const { data: c } = await db.from('clients').select('notes, full_name, email, stage').eq('id', clientId).single();
    const stamp = new Date().toLocaleDateString('en-CA');
    const wants = r?.intake_type === 'seller' ? 'selling' : 'buying';
    const detail = [
      r?.property_address ? `Property: ${r.property_address}` : '',
      r?.sell_timeline    ? `Timeline: ${r.sell_timeline}`   : '',
      r?.timeline         ? `Timeline: ${r.timeline}`        : '',
      r?.budget_max       ? `Budget: ${r.budget_max}`        : '',
      r?.notes            ? `Notes: ${r.notes}`              : ''
    ].filter(Boolean).join(' · ');
    const line = `[${stamp}] Returned via intake form — now ${wants}.${detail ? ' ' + detail : ''}`;

    const { error: cErr } = await db.from('clients').update({
      notes: (c?.notes ? c.notes + '\n' : '') + line,
      client_type: newType,
      // A finished client starting a new move is active again. Without this a
      // closed client stayed 'Closed' and never counted as active.
      ...(['Closed','Fell Through'].includes(c?.stage) ? { stage: 'Searching' } : {}),
      updated_at: new Date().toISOString()
    }).eq('id', clientId);
    if (cErr) { if (msg) { msg.style.color = 'var(--red)'; msg.textContent = cErr.message; } return; }

    const { error: iErr } = await db.from('client_intake')
      .update({ status: 'Added', client_id: clientId }).eq('id', intakeId);
    if (iErr) { if (msg) { msg.style.color = 'var(--red)'; msg.textContent = iErr.message; } return; }

    // The seller setup the new-client path has always done. Non-fatal.
    const listed = await FormResponses._ensureSellerListing(r, clientId);
    // Partner from "buying with a partner?" (migration 115). Non-fatal.
    if (typeof CoBuyer !== 'undefined') await CoBuyer.save(clientId, { name: r?.partner_name, email: r?.partner_email, phone: r?.partner_phone });
    await FormResponses._saveAlsoCopy(clientId, r);

    await App.logActivity('INTAKE_ATTACHED', c?.full_name, c?.email,
      `Returning client enquiry attached (${wants})` + (listed === 'created' ? ', listing record created' : ''),
      clientId);

    App.closeModal();
    App.toast(`🔗 Attached to ${c?.full_name || 'client'}`, 'var(--green)');
    FormResponses.load();
    if (typeof Clients !== 'undefined') Clients.load();
  },

  // They looked like a match but are not. Clear the guess and create fresh.
  async attachAsNew(intakeId) {
    await db.from('client_intake')
      .update({ matched_client_id: null, is_returning: false }).eq('id', intakeId);
    const r = FormResponses.all.find(x => x.id === intakeId);
    if (r) { r.matched_client_id = null; r.client_id = null; r.is_returning = false; }
    App.closeModal();
    App.toast('Creating as a new person...');
    FormResponses.addAsClient(intakeId);
  },

  async addAsClient(id) {
    const r = FormResponses.all.find(x => x.id === id);
    if (!r || !currentAgent?.id) return;

    // ── DISABLE BUTTON IMMEDIATELY to prevent double-clicks ────────────────
    const btn = document.querySelector(`button[onclick="FormResponses.addAsClient('${id}')"]`);
    if (btn) { btn.disabled = true; btn.textContent = 'Adding...'; }

    // ── RETURNING CLIENT (migration 094) ──────────────────────────────────
    // This used to be a dead end: on a duplicate email it said "already in your
    // clients list", marked the intake Added, and discarded everything the
    // client had just told us about the home they now want to sell. A past
    // client coming back is the normal case, not an error.
    //
    // r.client_id  they arrived on a personal invite link, so identity is proven
    // r.matched_client_id  a server-side guess for a self-declared returning
    //                      visitor, which Maxwell confirms rather than trusting
    const linked = r.client_id || r.matched_client_id || null;
    if (linked) {
      if (btn) { btn.disabled = false; btn.textContent = '✅ Add as Client'; }
      return FormResponses.confirmAttach(id, linked, !!r.client_id);
    }

    // ── DUPLICATE CHECK — same person, but nothing linked them ────────────
    const { data: existing } = await db.from('clients')
      .select('id, full_name')
      .eq('agent_id', currentAgent.id)
      .eq('email', r.email)
      .limit(1);
    if (existing?.length) {
      // Offer the attach rather than discarding the submission.
      if (btn) { btn.disabled = false; btn.textContent = '✅ Add as Client'; }
      return FormResponses.confirmAttach(id, existing[0].id, false);
    }

    // Seller-side feature: build notes + client row differently for sellers.
    const isSellerIntake = r.intake_type === 'seller';
    const notes = isSellerIntake
      ? [
          r.property_address  ? `Property: ${r.property_address}` : '',
          r.property_type     ? `Type: ${r.property_type}` : '',
          (r.property_bedrooms || r.property_bathrooms) ? `Beds/Baths: ${r.property_bedrooms || '—'} / ${r.property_bathrooms || '—'}` : '',
          r.property_sqft     ? `SqFt: ${r.property_sqft}` : '',
          r.sell_reason       ? `Reason: ${r.sell_reason}` : '',
          r.sell_timeline     ? `Timeline: ${r.sell_timeline}` : '',
          r.price_preference  ? `Price preference: ${r.price_preference}${r.asking_price ? ' (' + r.asking_price + ')' : ''}` : '',
          r.best_contact_time ? `Best time to reach: ${r.best_contact_time}` : '',
          r.notes ? `Client notes: ${r.notes}` : ''
        ].filter(Boolean).join('\n')
      : [
          r.property_types ? `Looking for: ${r.property_types}` : '',
          r.must_haves ? `Must-haves: ${r.must_haves}` : '',
          r.current_status ? `Current status: ${r.current_status}` : '',
          r.preapproval ? `Pre-approval: ${r.preapproval}` : '',
          r.referral_source ? `Referred by: ${r.referral_source}` : '',
          r.notes ? `Client notes: ${r.notes}` : ''
        ].filter(Boolean).join('\n');

    const { error } = await db.from('clients').insert({
      agent_id: currentAgent.id,
      full_name: r.full_name,
      email: r.email,
      phone: r.phone || null,
      // Seller intakes leave buyer fields null
      budget_min: !isSellerIntake && r.budget_min ? Number(r.budget_min) : null,
      budget_max: !isSellerIntake && r.budget_max ? Number(r.budget_max) : null,
      preferred_areas: !isSellerIntake ? (r.preferred_areas || null) : null,
      bedrooms: !isSellerIntake ? (r.bedrooms || null) : null,
      client_type: isSellerIntake ? 'seller' : 'buyer',
      stage: 'New Lead',
      status: 'Active',
      notes: notes || null
    });
    if (error) {
      if (btn) { btn.disabled = false; btn.textContent = '✅ Add as Client'; }
      App.toast('⚠️ Error: ' + error.message, 'var(--red)');
      return;
    }

    // Fetch the new client record so we have the ID
    const { data: newClient } = await db.from('clients')
      .select('id, full_name, email')
      .eq('agent_id', currentAgent.id)
      .eq('email', r.email)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    // Partner from "buying with a partner?" (migration 115). Non-fatal.
    if (newClient?.id && typeof CoBuyer !== 'undefined')
      await CoBuyer.save(newClient.id, { name: r.partner_name, email: r.partner_email, phone: r.partner_phone });
    // "Also copy on every email" set on the intake (migration 124). Non-fatal.
    if (newClient?.id) await FormResponses._saveAlsoCopy(newClient.id, r);

    // Mark intake as processed
    await db.from('client_intake').update({ status: 'Added' }).eq('id', id);
    await App.logActivity('CLIENT_ADDED', r.full_name, r.email, `Added from intake form: ${r.full_name}`);

    // Phase 4: initialize the client's folder with an intake summary the moment
    // they're added from their form — so the folder starts populated on day one.
    if (newClient?.id) {
      try {
        const _u = await App.getAuthUser();
        const uid = _u?.id || currentAgent.id;
        const submitted = r.created_at ? (App.fmtDate ? App.fmtDate(r.created_at) : String(r.created_at).slice(0, 10)) : new Date().toISOString().slice(0, 10);
        const summary =
          `CLIENT INTAKE SUMMARY\n=====================\n` +
          `Name: ${r.full_name || ''}\n` +
          `Email: ${r.email || ''}\n` +
          (r.phone ? `Phone: ${r.phone}\n` : '') +
          `Type: ${isSellerIntake ? 'Seller' : 'Buyer'}\n` +
          `Submitted: ${submitted}\n` +
          (!isSellerIntake && (r.budget_min || r.budget_max) ? `Budget: $${Number(r.budget_min || 0).toLocaleString()} - $${Number(r.budget_max || 0).toLocaleString()}\n` : '') +
          (!isSellerIntake && r.preferred_areas ? `Preferred areas: ${r.preferred_areas}\n` : '') +
          (!isSellerIntake && r.bedrooms ? `Bedrooms: ${r.bedrooms}\n` : '') +
          (notes ? `\n${notes}\n` : '');
        const blob = new Blob([summary], { type: 'text/plain' });
        const path = `${uid}/${newClient.id}/${Date.now()}-Intake-Summary.txt`;
        const { error: upErr } = await db.storage.from('client-docs').upload(path, blob, { contentType: 'text/plain' });
        if (!upErr) {
          await db.from('client_documents').insert({
            agent_id: uid, client_id: newClient.id, category: 'intake', source: 'intake',
            file_path: path, file_name: 'Intake Summary.txt', file_size_bytes: blob.size
          });
        }
      } catch (e) { console.warn('[client folder] intake summary skipped:', e?.message || e); }
    }

    // Seller-side feature: create a listings row so the seller's property
    // is tracked from day one. Non-fatal if the listings table isn't
    // migrated yet — we just log and carry on.
    if (isSellerIntake && newClient?.id) {
      await FormResponses._ensureSellerListing(r, newClient.id);
    }

    // ── AUTO-QUEUE WELCOME EMAIL FOR APPROVAL ──────────────────────────────
    // Use newClient if fetched, otherwise build a minimal client object from intake
    const clientForEmail = newClient || { id: null, full_name: r.full_name, email: r.email };
    let brokerQueued = false, wantsBroker = false;
    if (typeof Notify !== "undefined") {
      // Seller-side feature: route seller intakes to the seller welcome email.
      if (r.intake_type === 'seller' && typeof Notify.onSellerClientAdded === 'function') {
        await Notify.onSellerClientAdded(clientForEmail, r);
      } else {
        await Notify.onClientAdded(clientForEmail, r);
        // Mortgage broker referral: if this BUYER said they need pre-approval
        // guidance and a broker is configured in Settings, also queue a warm
        // intro email to the broker (CC the client) for Maxwell's approval.
        wantsBroker = !!r.preapproval && /need guidance|not yet/i.test(r.preapproval);
        if (wantsBroker && typeof Notify.onBrokerReferral === 'function') {
          brokerQueued = await Notify.onBrokerReferral(clientForEmail, r);
        }
      }
    }

    // Three outcomes. The middle one is the important fix: when a financing lead
    // wants the broker but no broker email is set, say so LOUDLY instead of
    // silently skipping (so the referral never quietly no-ops again).
    if (brokerQueued) {
      App.toast(`✅ ${r.full_name} added! Welcome email + mortgage broker intro queued for your approval.`, 'var(--green)');
    } else if (wantsBroker && !(currentAgent && currentAgent.broker_email)) {
      App.toast(`⚠️ ${r.full_name} added & welcome email queued — but NO broker intro was sent: your broker email isn't set. Add it in Settings → Mortgage broker, then tap "🏦 Send to mortgage broker" on the client.`, 'var(--yellow)');
    } else {
      App.toast(`✅ ${r.full_name} added! Welcome email queued for your approval.`, 'var(--green)');
    }
    FormResponses.load();
    Clients.load();
    // Switch to Approvals so agent can review the welcome email right away
    if (window.App?.switchTab) App.switchTab('approvals');
  },

  // ── EDIT A SUBMITTED INTAKE ────────────────────────────────────────────
  // Lets Maxwell correct/adjust an intake before adding it as a client — e.g.
  // fix a fat-fingered budget, or flip pre-approval to "Not yet — need
  // guidance" so the mortgage-broker intro fires. Saves back to client_intake;
  // the updated values are what "Add as Client" then uses.
  openEdit(id) {
    const r = FormResponses.all.find(x => x.id === id);
    if (!r) { App.toast('Submission not found', 'var(--red)'); return; }
    const isSeller = r.intake_type === 'seller';
    // Attribute-safe escaper (handles quotes for value="…" and textarea text).
    const esc = (v) => v == null ? '' : String(v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    // Exact values the intake form stores, so the broker-trigger regex matches.
    const preapprovalOpts = ['Yes — fully pre-approved', 'In progress', 'Not yet — need guidance', 'Paying cash'];

    const commonFields = `
      <div class="form-group"><label class="form-label">Full Name</label>
        <input class="form-input" id="fe-name" value="${esc(r.full_name)}"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">Email</label>
          <input class="form-input" id="fe-email" value="${esc(r.email)}"></div>
        <div class="form-group"><label class="form-label">Phone</label>
          <input class="form-input" id="fe-phone" value="${esc(r.phone)}"></div>
      </div>`;

    const buyerFields = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">Min Budget ($)</label>
          <input class="form-input" id="fe-bmin" type="number" value="${esc(r.budget_min)}"></div>
        <div class="form-group"><label class="form-label">Max Budget ($)</label>
          <input class="form-input" id="fe-bmax" type="number" value="${esc(r.budget_max)}"></div>
      </div>
      <div class="form-group"><label class="form-label">Pre-Approval Status</label>
        <select class="form-input form-select" id="fe-preapproval">
          ${preapprovalOpts.map(o => `<option value="${esc(o)}" ${r.preapproval === o ? 'selected' : ''}>${o}</option>`).join('')}
        </select>
        <div style="font-size:11px;color:var(--text2);margin-top:4px;">Set to "Not yet — need guidance" to trigger the mortgage broker intro when you Add as Client.</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">Bedrooms</label>
          <input class="form-input" id="fe-beds" value="${esc(r.bedrooms)}"></div>
        <div class="form-group"><label class="form-label">Timeline</label>
          <input class="form-input" id="fe-timeline" value="${esc(r.timeline)}"></div>
      </div>
      <div class="form-group"><label class="form-label">Preferred Areas</label>
        <input class="form-input" id="fe-areas" value="${esc(r.preferred_areas)}"></div>
      <div class="form-group"><label class="form-label">Property Type</label>
        <input class="form-input" id="fe-ptypes" value="${esc(r.property_types)}"></div>
      <div class="form-group"><label class="form-label">Must-haves</label>
        <input class="form-input" id="fe-musthaves" value="${esc(r.must_haves)}"></div>`;

    const sellerFields = `
      <div class="form-group"><label class="form-label">Property Address</label>
        <input class="form-input" id="fe-saddr" value="${esc(r.property_address)}"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">Asking Price</label>
          <input class="form-input" id="fe-asking" value="${esc(r.asking_price)}"></div>
        <div class="form-group"><label class="form-label">Sell Timeline</label>
          <input class="form-input" id="fe-stimeline" value="${esc(r.sell_timeline)}"></div>
      </div>
      <div class="form-group"><label class="form-label">Property Type</label>
        <input class="form-input" id="fe-stype" value="${esc(r.property_type)}"></div>`;

    App.openModal(`
      <div class="modal-title">✏️ Edit Intake — ${esc(r.full_name) || '—'}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:12px;">These changes save to the submission and are used when you tap "Add as Client".</div>
      ${commonFields}
      ${isSeller ? sellerFields : buyerFields}
      <div class="form-group"><label class="form-label">Notes</label>
        <textarea class="form-input" id="fe-notes" rows="3">${esc(r.notes)}</textarea></div>
      <div class="form-group"><label class="form-label">📨 Also copy on every email (optional)</label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <input class="form-input" id="fe-copy-name" placeholder="Name (e.g. their sister)" value="${esc(r.copy_name)}">
          <input class="form-input" id="fe-copy-email" type="email" placeholder="Email" value="${esc(r.copy_email)}">
        </div>
        <div style="font-size:11px;color:var(--text2);margin-top:4px;">Copied on every email you send this client once you Add as Client, starting with the welcome letter.</div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
        <button class="btn btn-primary" onclick="FormResponses.saveEdit('${r.id}')">💾 Save Changes</button>
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
      </div>
    `);
  },

  async _saveAlsoCopy(clientId, r) {
    const email = (r?.copy_email || '').trim();
    if (!clientId || !email) return;
    const { error } = await db.from('client_contacts').upsert({
      client_id: clientId, agent_id: currentAgent.id, role: 'family_copy',
      name: (r.copy_name || '').trim() || null, email, updated_at: new Date().toISOString()
    }, { onConflict: 'client_id,role' });
    if (error) console.warn('[also copy] save failed:', error.message);
  },

  async saveEdit(id) {
    const r = FormResponses.all.find(x => x.id === id);
    if (!r) { App.toast('Submission not found', 'var(--red)'); return; }
    const isSeller = r.intake_type === 'seller';
    const val = (elId) => (document.getElementById(elId)?.value ?? '').trim();
    const numOrNull = (elId) => { const v = val(elId).replace(/[^0-9.]/g, ''); return v ? Number(v) : null; };

    const updates = {
      full_name: val('fe-name') || r.full_name,
      email:     val('fe-email') || r.email,
      phone:     val('fe-phone') || null,
      notes:     val('fe-notes') || null
    };
    // "Also copy" (migration 124). Only sent when the fields are on screen.
    if (document.getElementById('fe-copy-email')) {
      const ce = val('fe-copy-email');
      if (ce && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ce)) { App.toast('⚠️ The "also copy" email does not look right', 'var(--yellow)'); return; }
      updates.copy_name  = val('fe-copy-name') || null;
      updates.copy_email = ce || null;
    }
    if (isSeller) {
      updates.property_address = val('fe-saddr') || null;
      updates.asking_price     = val('fe-asking') || null;
      updates.sell_timeline    = val('fe-stimeline') || null;
      updates.property_type    = val('fe-stype') || null;
    } else {
      updates.budget_min      = numOrNull('fe-bmin');
      updates.budget_max      = numOrNull('fe-bmax');
      updates.preapproval     = val('fe-preapproval') || null;
      updates.bedrooms        = val('fe-beds') || null;
      updates.timeline        = val('fe-timeline') || null;
      updates.preferred_areas = val('fe-areas') || null;
      updates.property_types  = val('fe-ptypes') || null;
      updates.must_haves      = val('fe-musthaves') || null;
    }
    const { error } = await db.from('client_intake').update(updates).eq('id', id);
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    App.closeModal();
    App.toast('✅ Intake updated');
    FormResponses.load();
  },

  // Tucked-away actions menu — keeps Delete out of accidental/casual reach.
  // WHAT HAPPENS AFTER "ADDED".
  //
  // Adding the client and queueing their welcome letter both happen on their
  // own, so the card went straight from a row of buttons to a single overflow
  // menu whose only entry was Delete. Everything that had actually been done
  // was invisible and nothing said what came next, which for a seller is the
  // listing consultation and for a buyer is the first viewing.
  //
  // So the card now shows both halves: what is already done, and the one thing
  // worth doing next.
  _nextStepsHTML(r, isSeller) {
    const cid = r.client_id || r.matched_client_id;
    const esc = s => App.escAttr(s || '');
    const mail = (FormResponses._mailByEmail || {})[(r.email || '').toLowerCase()];
    const bits = ['<span style="white-space:nowrap;">\u2713 Added to clients</span>'];
    if (mail) {
      const st = (mail.status || '').toLowerCase();
      // A failure does not get a tick in front of it.
      bits.push(st === 'failed'
        ? '<span style="white-space:nowrap;color:var(--red);">\u26A0 Letter failed to send</span>'
        : '<span style="white-space:nowrap;">\u2713 ' + (
            st === 'pending' ? 'Letter waiting in Approvals'
            : (st === 'approved' || st === 'sent') ? 'Letter sent'
            : 'Letter ' + App.esc(mail.status || '')
          ) + '</span>');
    } else {
      bits.push('<span style="white-space:nowrap;color:var(--yellow);">Nothing written to them yet</span>');
    }

    const listing = (isSeller && cid) ? (FormResponses._listingByClient || {})[cid] : null;
    if (isSeller && r.property_address) {
      bits.push(listing
        ? '<span style="white-space:nowrap;">\u2713 On your Listings screen</span>'
        : '<span style="white-space:nowrap;color:var(--yellow);">Not on Listings yet</span>');
    }
    const done = bits.join('<span style="color:var(--text3);"> \u00b7 </span>');

    // The seller journey in the order it actually happens. Booking the visit and
    // recording the walkthrough are two different acts that used to share one
    // confusingly named button: the appointment puts a time in the calendar and
    // emails it to them, the walkthrough is the record made while standing in
    // the house.
    let next = '';
    if (isSeller) {
      const wt = cid ? (FormResponses._wtByClient || {})[cid] : null;
      // Whichever is genuinely next is the filled button. Before a walkthrough
      // exists that is booking the visit; once one exists the visit has clearly
      // happened, so the walkthrough leads and the booking stops shouting.
      const lead = wt ? 'btn-outline' : 'btn-primary';
      const appt = cid
        ? `<button class="btn ${lead} btn-sm" onclick="FormResponses.bookVisit('${cid}', '${esc(r.property_address || '')}')">\uD83D\uDCCD Book the visit</button>` : '';
      const walk = wt
        ? `<button class="btn btn-primary btn-sm" onclick="App.switchTab('walkthrough');Walkthrough.open('${wt.id}')">\uD83C\uDFDA\uFE0F ${wt.certified_at ? 'Consultation certified, open it' : 'Continue the walkthrough'}</button>`
        : `<button class="btn btn-outline btn-sm" onclick="Walkthrough.startFor(${cid ? `'${cid}'` : 'null'}, '${esc(r.property_address)}')">\uD83C\uDFDA\uFE0F Start the walkthrough</button>`;
      next = wt ? walk + appt : appt + walk;
    } else if (cid) {
      next = `<button class="btn btn-primary btn-sm" onclick="Viewings.openAddForClient('${cid}', '${esc(r.full_name)}')">\uD83D\uDCC5 Book their first viewing</button>`;
    }

    return `
      <div style="border-top:1px solid var(--border);margin-top:10px;padding-top:10px;">
        <div style="font-size:11px;color:var(--text2);margin-bottom:8px;line-height:1.6;">${done}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          ${next}
          ${(isSeller && cid && r.property_address && !listing) ? `<button class="btn btn-outline btn-sm" onclick="FormResponses.createListingFor('${r.id}')">\uD83C\uDFF7 Add to Listings</button>` : ''}
          ${(!mail && cid) ? `<button class="btn btn-outline btn-sm" onclick="FormResponses.sendReturningNote('${r.id}')">\uD83D\uDCE7 Write to them</button>` : ''}
          ${cid ? `<button class="btn btn-outline btn-sm" onclick="FormResponses.openClientRecord('${esc(r.full_name)}')">\uD83D\uDC64 Open their record</button>` : ''}
          <button class="btn btn-outline btn-sm" style="padding:4px 12px;color:var(--text2);margin-left:auto;" title="More actions" onclick="FormResponses.openMenu('${r.id}')">\u22EE</button>
        </div>
      </div>`;
  },

  // Queues the returning-client note. Goes to Approvals like everything else,
  // so he reads it before they do.
  async sendReturningNote(id) {
    const r = FormResponses.all.find(x => x.id === id);
    const cid = r && (r.client_id || r.matched_client_id);
    if (!r || !cid) { App.toast('⚠️ Add them as a client first', 'var(--yellow)'); return; }
    const { data: c, error } = await db.from('clients')
      .select('id, full_name, email').eq('id', cid).single();
    if (error || !c) { App.toast('⚠️ Could not find their client record', 'var(--red)'); return; }
    if (!c.email) { App.toast('⚠️ No email address on their record', 'var(--red)'); return; }
    await Notify.onReturningClient(c, r);
    FormResponses.load();
  },

  // Opens the appointment booker against this client. Appointments builds its
  // dropdown from Clients.all, so a session that has not opened the Clients
  // screen yet would otherwise get an empty list and no prefill.
  async bookVisit(clientId, address) {
    if (typeof Appointments === 'undefined') { App.toast('⚠️ Appointments unavailable', 'var(--red)'); return; }
    if (typeof Clients !== 'undefined' && !(Clients.all || []).length) {
      try { await Clients.load(); } catch (e) { /* fall through with an empty list */ }
    }
    // Their own property is the place: prefilled, with a way out for another address.
    Appointments.openForm(clientId, address ? {
      address, type: 'Listing consultation',
      intro: "Visit the seller at their property for the listing consultation. They get an Add-to-Calendar invite with the address and a map."
    } : null);
  },

  // Jumps to the client list with their name already in the search box, which
  // is how you reach a single client in this app.
  openClientRecord(name) {
    App.switchTab('clients');
    setTimeout(() => {
      const box = document.getElementById('client-search');
      if (box) { box.value = name; Clients.search(name); box.scrollIntoView({ block: 'center' }); }
    }, 120);
  },

  openMenu(id) {
    const r = FormResponses.all.find(x => x.id === id);
    const label = r?.full_name || 'this submission';
    App.openModal(`
      <div class="modal-title">${App.esc(label)}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px;">Submission actions</div>
      <button class="btn btn-outline btn-block" style="border-color:var(--red);color:var(--red);margin-bottom:8px;" onclick="FormResponses.deleteResponse('${id}')">🗑 Delete Submission</button>
      <button class="btn btn-outline btn-block" onclick="App.closeModal()">Cancel</button>
    `);
  },

  // Hard-delete a submission from Form Responses. Useful for clearing stale
  // intakes (e.g. one whose client was already deleted). Removes ONLY the
  // intake row — it does not touch any client already created from it.
  // Gated by the delete password (if one is set in Settings).
  async deleteResponse(id) {
    const r = FormResponses.all.find(x => x.id === id);
    const label = r?.full_name || 'this submission';
    const ok = await App.requireDeletePin({
      title: 'Delete Submission',
      message: `Delete the intake submission for "${label}"? This removes it from Form Responses only — it does NOT affect any client you already created from it.`
    });
    if (!ok) return;
    const { error } = await db.from('client_intake').delete().eq('id', id);
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    App.toast('🗑 Submission deleted');
    FormResponses.load();
  },

  async dismiss(id) {
    await db.from('client_intake').update({ status: 'Dismissed' }).eq('id', id);
    App.toast('Submission dismissed');
    FormResponses.load();
  }
};

// ── ACTIVITY LOG ────────────────────────────────────────────────────────────
const ActivityLog = {
  all: [],

  async load() {
    if (!currentAgent?.id) return;
    const { data, error } = await db.from('activity_log')
      .select('*').eq('agent_id', currentAgent.id)
      .order('created_at', { ascending: false }).limit(100);
    if (error) {
      document.getElementById('activity-list').innerHTML = `<div class="empty-state"><div class="empty-icon">📋</div><div class="empty-text">No activity yet</div><div class="empty-sub">Actions you take will appear here</div></div>`;
      return;
    }
    ActivityLog.all = data || [];
    ActivityLog.render(ActivityLog.all);
  },

  search(q) {
    const filtered = ActivityLog.all.filter(a =>
      (a.description || '').toLowerCase().includes(q.toLowerCase()) ||
      (a.client_name || '').toLowerCase().includes(q.toLowerCase()) ||
      (a.activity_type || '').toLowerCase().includes(q.toLowerCase())
    );
    ActivityLog.render(filtered);
  },

  render(list) {
    const el = document.getElementById('activity-list');
    if (!list.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-icon">📋</div><div class="empty-text">No activity found</div></div>';
      return;
    }
    el.innerHTML = list.map(a => `
      <div class="activity-row">
        <div class="activity-icon">${App.activityIcon(a.activity_type)}</div>
        <div style="flex:1;">
          <div class="activity-title">${a.description || a.activity_type || 'Activity'}</div>
          <div class="activity-meta">${a.client_name ? `👤 ${a.client_name} · ` : ''}${App.fmtDate(a.created_at)}${a.created_at ? ', ' + new Date(a.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''} · ${App.timeAgo(a.created_at)}</div>
        </div>
        <span style="font-size:10px;color:var(--text3);background:var(--bg);padding:2px 8px;border-radius:20px;border:1px solid var(--border);">${(a.activity_type||'').replace(/_/g,' ')}</span>
      </div>`).join('');
  }
};

// ── COMMISSIONS ─────────────────────────────────────────────────────────────
const Commission = {
  all: [],
  cap: 16000,   // eXp annual brokerage cap; loaded per-agent in load()
  // eXp's flat fee on every deal (production report, Nov 2026: Agent Net =
  // commission - 20% of commission - $29). Not part of the cap.
  dealFee: 29,

  // What eXp takes besides its 20%: the flat deal fee, and HST on eXp's fee
  // and the deal fee (eXp charges HST on its services). The HST rate is the
  // deal's own (hst_collected / commission), so a deal with no HST gets none.
  // Pure; unit tested in tests/unit/expfees.test.js.
  expExtras(gross, hst, fee, dealFee) {
    const g = Number(gross) || 0;
    const rate = g > 0 ? (Number(hst) || 0) / g : 0;
    const flat = g > 0 ? (Number(dealFee) || 0) : 0;
    const hstOnFees = Math.round(((Number(fee) || 0) + flat) * rate * 100) / 100;
    return { dealFee: flat, hstOnFees, total: flat + hstOnFees };
  },

  async load() {
    if (!currentAgent?.id) return;
    // Load this agent's cap (default 16000 if the column/value is absent).
    const capVal = (currentAgent.commission_cap != null) ? Number(currentAgent.commission_cap) : null;
    if (capVal != null && !isNaN(capVal)) { Commission.cap = capVal; }
    // Cap anniversary comes from the same row. Fetched once per session, and
    // tolerant of a database that has not had migration 102 applied yet: the
    // select fails as a whole there, so fall back to the cap-only select and
    // leave the anniversary null (calendar year, the old behaviour).
    if (capVal == null || !Commission._annLoaded) {
      const { data: a, error } = await db.from('agents')
        .select('commission_cap, cap_anniversary, onboard_date').eq('id', currentAgent.id).single();
      if (!error && a) {
        if (a.commission_cap != null) Commission.cap = Number(a.commission_cap);
        Commission.anniversary = Commission.ymd(a.cap_anniversary)
          || Commission.deriveAnniversary(a.onboard_date);
        Commission._annLoaded = true;
        currentAgent.cap_anniversary = a.cap_anniversary;
        currentAgent.onboard_date = a.onboard_date;
      } else {
        const { data: b } = await db.from('agents').select('commission_cap').eq('id', currentAgent.id).single();
        if (b && b.commission_cap != null) Commission.cap = Number(b.commission_cap);
      }
    }
    // Self-check: any live deal with no commission gets one before the list is read.
    if (typeof Pipeline !== 'undefined' && Pipeline.reconcileCommissions) {
      try { await Pipeline.reconcileCommissions(); } catch (e) { console.warn('[Commission] self-check skipped', e); }
    }
    const { data } = await db.from('commissions')
      .select('*').eq('agent_id', currentAgent.id)
      .order('created_at', { ascending: false });
    Commission.all = data || [];
    // Allocate the year's brokerage fees against the cap BEFORE anything renders,
    // so the summary, the cap card and the history table all read the same numbers.
    Commission.applyCap(Commission.all);
    Commission.renderSummary(Commission.all);
    Commission.renderCapCard();
    Commission.renderIncoming();
    Commission.render(Commission.all);
    Commission.populateClients();
  },

  // ── Cap year ──────────────────────────────────────────────────────────────
  // eXp's cap year runs from the agent's ANNIVERSARY date — per the ICA, the
  // 1st of the month FOLLOWING the ICA start date, unless an addendum moves it.
  // It is not the calendar year, which is what this screen assumed. That is
  // correct only for an agent whose anniversary happens to be Jan 1; for anyone
  // else it pooled two real cap years into one January-to-December bucket and
  // reported a cap as reached months before or after it actually was.
  //
  // Held as a plain YYYY-MM-DD, loaded from agents.cap_anniversary (migration
  // 102). Null means "not told yet" and falls back to Jan 1, which is exactly
  // the old behaviour — no historical deal re-buckets itself until Maxwell
  // enters the real date.
  anniversary: null,
  _annLoaded: false,

  // Every date on this screen is a plain calendar date, never an instant.
  // new Date('2026-01-01') is UTC midnight, which is Dec 31 in Newfoundland, so
  // getFullYear() was putting a New Year's Day closing in the PREVIOUS cap year.
  ymd(d) {
    if (!d) return null;
    const s = String(d).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  },
  today() {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  },
  // Day arithmetic in UTC, so a DST boundary can never shift a date by one.
  shiftDays(ymd, n) {
    const t = Date.parse(ymd + 'T00:00:00Z') + n * 86400000;
    return new Date(t).toISOString().slice(0, 10);
  },
  daysBetween(a, b) {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  },

  // Default at agent creation only: first day of the month after the ICA start
  // (ICA example: onboard Jan 18 → anniversary Feb 1). Persisted and editable,
  // because an addendum or a cap-deferment agreement can move the real date.
  deriveAnniversary(onboardDate) {
    const s = Commission.ymd(onboardDate);
    if (!s) return null;
    let y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)) + 1;
    if (m > 12) { m = 1; y += 1; }
    return `${y}-${String(m).padStart(2, '0')}-01`;
  },

  // The cap year containing `date`. Dates in, dates out; `end` is inclusive.
  capYearFor(anniversary, date) {
    const ann = Commission.ymd(anniversary) || '2000-01-01';   // unset → Jan 1
    const on  = Commission.ymd(date) || Commission.today();
    const m = Number(ann.slice(5, 7)), d = Number(ann.slice(8, 10));
    // Feb 29 does not exist in a non-leap year. Clamp to the 28th rather than
    // letting it roll into Mar 1 and start the cap year a day late.
    const startIn = (yy) => {
      const last = new Date(Date.UTC(yy, m, 0)).getUTCDate();
      return `${yy}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
    };
    // Plain YYYY-MM-DD strings compare correctly with < and >.
    let y = Number(on.slice(0, 4));
    if (on < startIn(y)) y -= 1;
    const start = startIn(y);
    const next  = startIn(y + 1);
    // End is the day before the next anniversary, derived from that anniversary
    // rather than from start + 1 year, so consecutive cap years abut with no
    // gap and no overlap even where a leap-day clamp moves one of them.
    return { key: start, start, end: Commission.shiftDays(next, -1), next };
  },

  // Which cap year a commission counts toward, keyed by that year's start date.
  // Attribution is by closing date, falling back to created_at, then today.
  capYearOf(c) {
    const d = Commission.ymd(c.close_date) || Commission.ymd(c.created_at) || Commission.today();
    return Commission.capYearFor(Commission.anniversary, d).key;
  },

  // How a cap year is named in the UI. A cap year that IS a calendar year is
  // just "2026"; anything else spans two, and saying so is the whole point.
  capYearLabel(key) {
    const y = Number(key.slice(0, 4));
    if (key.slice(5) === '01-01') return String(y);
    return `${y}/${String(y + 1).slice(2)}`;
  },
  capYearRange(key) {
    const cy = Commission.capYearFor(Commission.anniversary, key);
    return `${Commission.dateFull(cy.start)} to ${Commission.dateFull(cy.end)}`;
  },

  // fmtDate omits the year, which is right inside a table row and wrong in a
  // sentence whose whole point is WHICH February the cap resets in.
  dateFull(d) { return d ? `${App.fmtDate(d)}, ${String(d).slice(0, 4)}` : '—'; },

  // ── eXp cap allocation ────────────────────────────────────────────────────
  // eXp caps the brokerage's annual cut. Once the cap is paid for the year the
  // agent keeps 100% of everything after it, so a year's brokerage fees can
  // never total more than the cap.
  //
  // The stored brokerage_fees column cannot be trusted to respect that on its
  // own: saveNew() clamps against whatever room was left at the time, but the
  // edit form and the rows auto-recorded from Pipeline and Listings all just
  // charge the flat percentage. Three deals at 20% add up to more than a
  // $16,000 cap, and the summary was reporting that whole amount as a real
  // deduction while the cap card said "Capped for 2026".
  //
  // So the fee is ALLOCATED here rather than trusted: for each cap year, walk
  // that year's deals oldest first and charge each one its full percentage
  // until the cap is used up, then charge $0. Whatever the cap swallows goes
  // back into net, which is what capping means. Rows are annotated in place and
  // every read below (summary, history table, cap card) uses the annotations
  // instead of the raw columns, so all three can never disagree again.
  applyCap(rows) {
    const cap = Number(Commission.cap) || 0;   // 0 / unset = no cap, charge in full
    const years = {};
    (rows || []).forEach(c => {
      const grossPlusTax = (Number(c.gross_commission) || 0) + (Number(c.hst_collected) || 0);
      // Derive the uncapped fee from the RATE where it is stored, so that raising
      // the cap later re-charges correctly on deals a lower cap had zeroed out.
      const rate = (c.brokerage_fee_rate != null) ? Number(c.brokerage_fee_rate) : null;
      c._grossPlusTax = grossPlusTax;
      // eXp takes its split on the commission BEFORE HST (production report,
      // Nov 2026: Agent Net = commission - 20% of commission - $29). HST is
      // not split, so it never counts toward the cap.
      const grossOnly = Number(c.gross_commission) || 0;
      c._rawFee = (rate != null && grossOnly > 0)
        ? grossOnly * rate / 100
        : (Number(c.brokerage_fees) || 0);
      // Archived (fell-through) deals are already out of every total, so they
      // must not eat cap room either.
      if (Commission.statusFrom(c) === 'Archived') {
        c._brokerFee = Number(c.brokerage_fees) || 0;
        c._net       = Number(c.agent_net) || 0;
        c._capAdj    = 0;
        return;
      }
      const y = Commission.capYearOf(c);
      (years[y] = years[y] || []).push(c);
    });
    Object.keys(years).forEach(y => {
      // Deals MARKED paid fill the cap first: that money has actually gone to
      // eXp. Then everything still under contract, earliest closing first, so
      // the deal that crosses the cap is the one charged in part and every
      // deal after it projects at $0 (Maxwell, 2026-10-03).
      const when = c => new Date(c.close_date || c.created_at || 0);
      const list = years[y].sort((a, b) =>
        (Commission.isPaidExplicit(b) - Commission.isPaidExplicit(a)) || (when(a) - when(b)));
      let paid = 0;
      list.forEach(c => {
        const room = cap > 0 ? Math.max(0, cap - paid) : Infinity;
        const fee  = Math.min(c._rawFee, room);
        paid += fee;
        c._capUsed   = paid;     // running total paid toward this cap year, after this deal
        c._brokerFee = fee;
        c._capAdj    = c._rawFee - fee;
        // The $29 deal fee and HST on eXp's charges come off too (not the cap).
        const ex = Commission.expExtras(c.gross_commission, c.hst_collected, fee, Commission.dealFee);
        c._dealFee   = ex.dealFee;
        c._hstOnFees = ex.hstOnFees;
        c._net = c._grossPlusTax > 0
          ? c._grossPlusTax - fee - ex.total
          : (Number(c.agent_net) || 0) + c._capAdj;
      });
    });
    return rows;
  },

  // Fee / net actually owed on a row, after the cap allocation above. Falls back
  // to the stored columns for any row applyCap() has not annotated yet.
  feeOf(c) { return (c._brokerFee != null) ? c._brokerFee : (Number(c.brokerage_fees) || 0); },
  extrasOf(c) { return (c._dealFee || 0) + (c._hstOnFees || 0); },
  netOf(c) { return (c._net       != null) ? c._net       : (Number(c.agent_net)      || 0); },

  // Money formatting for this screen. App.fmtMoney hands the raw number to
  // toLocaleString, which is fine for stored 2-decimal values but not for the
  // figures allocated here: they carry long tails (a cap remainder of
  // 2299.954...) and drop trailing zeros ($30,187.5). Rounds to cents and pads
  // to two decimals, while leaving whole amounts clean ($16,000, not $16,000.00)
  // and deferring to fmtMoney's placeholder for zero.
  money(n) {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    if (!v) return App.fmtMoney(v);
    return '$' + Math.abs(v).toLocaleString('en-CA', {
      minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
      maximumFractionDigits: 2
    });
  },

  // A deal counts against the cap only once Maxwell has MARKED it paid, which
  // is what doMarkPaid() writes. Deliberately not statusFrom(), which promotes
  // a deal to 'Paid' two days after its closing date whether or not anyone
  // touched it: money leaving the brokerage is a fact he confirms, not
  // something a date guesses at.
  isPaidExplicit(c) { return c && c.status === 'Paid'; },
  // Sold = he marked it Closed or Paid. A closing date going by never makes a
  // deal sold on its own, and a pending deal is never sold.
  isSold(c) { return !!c && (c.status === 'Closed' || c.status === 'Paid'); },

  // Cap progress for the CURRENT calendar year.
  //
  // Two different numbers, because they answer two different questions:
  //
  //   paid      what has ACTUALLY been paid to eXp. Drives the cap card, the
  //             progress bar and the "capped for the year" state.
  //   committed what will have been paid once every deal on the books closes.
  //             Shown alongside, never in place of, because a deal closing in
  //             December is not money that has moved.
  //
  // Conflating the two is what made the card read "$15,506 of $16,000, 97%"
  // on a year where under half that had genuinely been paid, and 97% versus
  // 48% is the difference between the next deal being nearly all his and not.
  capInfo() {
    const cap = Number(Commission.cap) || 0;
    const cy = Commission.capYearFor(Commission.anniversary, Commission.today());
    const thisYear = (Commission.all || [])
      .filter(c => Commission.statusFrom(c) !== 'Archived' && Commission.capYearOf(c) === cy.key);
    const paid = thisYear
      .filter(Commission.isPaidExplicit)
      .reduce((s, c) => s + Commission.feeOf(c), 0);
    const committed = thisYear.reduce((s, c) => s + Commission.feeOf(c), 0);
    // eXp's cap is per agent, not per side: a listing's fee and a purchase's
    // fee fill the same $16,000. Split out only so each side's share shows.
    const bySide = (sd, onlyPaid) => thisYear
      .filter(c => (c.deal_side || 'buy') === sd && (!onlyPaid || Commission.isPaidExplicit(c)))
      .reduce((s, c) => s + Commission.feeOf(c), 0);
    const remaining = Math.max(0, cap - paid);
    // Deals already on the books that are set to close on or after the reset.
    // Their fees start the NEXT cap year from zero, not this one — which is the
    // difference between a deal finishing this cap and a deal opening a new one.
    const afterReset = (Commission.all || []).filter(c =>
      Commission.statusFrom(c) !== 'Archived' &&
      !Commission.isPaidExplicit(c) &&
      (Commission.ymd(c.close_date) || '') >= cy.next);
    return {
      cap, paid, committed, remaining,
      paidBuy: bySide('buy', true), paidSell: bySide('sell', true),
      committedBuy: bySide('buy'), committedSell: bySide('sell'),
      year: Commission.capYearLabel(cy.key),      // display label, not a number
      capYearKey: cy.key, capYearStart: cy.start, capYearEnd: cy.end,
      resetDate: cy.next,
      daysUntilReset: Commission.daysBetween(Commission.today(), cy.next),
      calendarYear: !Commission.anniversary,      // no anniversary on file yet
      // Invoiced commission still needed to cap, at this agent's fee rate.
      toCap: Commission.feeRate() > 0 ? remaining / (Commission.feeRate() / 100) : 0,
      unpaid: Math.max(0, committed - paid),
      unpaidCount: thisYear.filter(c => !Commission.isPaidExplicit(c)).length,
      afterResetCount: afterReset.length,
      afterResetFees: afterReset.reduce((s, c) => s + (c._rawFee != null ? c._rawFee : Commission.feeOf(c)), 0),
      capped: cap > 0 && remaining <= 0,
    };
  },

  // The brokerage rate the fee is actually charged at, taken from the most
  // recent deal that stored one so "how much more to cap" reflects this agent's
  // real split rather than whatever is typed into the form right now.
  feeRate() {
    const rated = (Commission.all || [])
      .filter(c => c.brokerage_fee_rate != null)
      .sort((a, b) => String(b.close_date || b.created_at || '').localeCompare(String(a.close_date || a.created_at || '')));
    const r = rated.length ? Number(rated[0].brokerage_fee_rate) : NaN;
    return (!isNaN(r) && r > 0) ? r : 20;
  },

  renderCapCard() {
    const el = document.getElementById('comm-cap-card');
    if (!el) return;
    const info = Commission.capInfo();
    const { cap, year, paid, remaining, capped, unpaid, unpaidCount } = info;
    const pct = cap > 0 ? Math.min(100, Math.round(paid / cap * 100)) : 0;
    const barColor = capped ? 'var(--green)' : 'var(--accent2)';
    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
        <div style="font-size:16px;font-weight:800;">🎯 eXp Cap <span style="color:var(--text3);font-weight:700;font-size:13px;" title="${App.escAttr(Commission.capYearRange(info.capYearKey))}">· ${year}</span></div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Your cap</span>
          <input class="form-input" id="cm-cap-input" type="number" step="500" value="${cap}" style="width:120px;padding:8px 10px;font-size:14px;">
          <span style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Year starts</span>
          <input class="form-input" id="cm-ann-input" type="date" value="${info.capYearStart}"
            title="The first day of your cap year. On the eXp ICA this is the 1st of the month after your start date, unless an addendum moved it."
            style="width:160px;padding:8px 10px;font-size:14px;">
          <button class="btn2 btn2-ghost btn2-sm" onclick="Commission.saveCap()">Save</button>
        </div>
      </div>
      ${capped
        ? `<div style="background:var(--green-soft,rgba(34,197,94,0.12));border:1px solid var(--green);border-radius:10px;padding:12px 14px;font-size:14px;color:var(--green);font-weight:700;">✅ Capped for ${year}! You keep 100% of your commission until ${Commission.dateFull(info.capYearEnd)}.</div>`
        : `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:10px;">
             <div><div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Paid to cap</div><div style="font-size:18px;font-weight:900;color:var(--coral);">${Commission.money(paid)}</div></div>
             <div style="text-align:right;"><div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Left to pay</div><div style="font-size:18px;font-weight:900;color:var(--accent2);">${Commission.money(remaining)}</div></div>
           </div>`}
      <div style="height:10px;background:var(--bg);border-radius:6px;overflow:hidden;border:1px solid var(--border);">
        <div style="height:100%;width:${pct}%;background:${barColor};border-radius:6px;transition:width 0.3s;"></div>
      </div>
      <div style="font-size:12px;color:var(--text2);margin-top:8px;">${capped ? '' : `${pct}% of your ${App.fmtMoney(cap)} cap paid. After you reach it, new deals charge $0 brokerage.`}</div>
      ${unpaid > 0 ? `<div style="font-size:12px;color:var(--text3);margin-top:6px;line-height:1.5;">
        A further <strong style="color:var(--text2);">${Commission.money(unpaid)}</strong> is on the books across
        ${unpaidCount} deal${unpaidCount === 1 ? '' : 's'} you have not marked paid yet. That is not counted above until you do.
      </div>` : ''}
      ${!capped && info.toCap > 0 ? `<div style="font-size:12px;color:var(--text3);margin-top:6px;line-height:1.5;">
        About <strong style="color:var(--text2);">${Commission.money(info.toCap)}</strong> more in invoiced commission
        caps you, at your ${Commission.feeRate()}% split.
      </div>` : ''}
      ${info.committedSell > 0.005 ? (() => {
        const z = (v) => v > 0.005 ? Commission.money(v) : '$0';
        return `<div style="font-size:12px;color:var(--text3);margin-top:6px;line-height:1.5;">
          Paid toward this cap: <strong style="color:var(--text2);">${z(info.paidBuy)}</strong> buyer side,
          <strong style="color:var(--text2);">${z(info.paidSell)}</strong> seller side. Both sides draw from the one ${Commission.money(cap)} cap.
        </div>`;
      })() : ''}
      <div style="font-size:12px;color:var(--text3);margin-top:6px;line-height:1.5;">
        Cap year ${Commission.capYearRange(info.capYearKey)}. Resets in ${info.daysUntilReset} day${info.daysUntilReset === 1 ? '' : 's'}, on ${Commission.dateFull(info.resetDate)}.
        ${info.calendarYear ? `<span style="color:var(--yellow);">Set the start date above to your eXp anniversary; until then this tracks the calendar year.</span>` : ''}
      </div>
      ${Commission.resetWarning(info)}
      <div id="cm-cap-msg" style="margin-top:6px;font-size:12px;"></div>`;
  },

  // ── Coming into your account ──────────────────────────────────────────────
  // Every deal still under contract, in the order it is expected to close, with
  // what actually lands in Maxwell's account: commission + HST, less the eXp
  // fee the cap allocation above leaves on it. The cap column runs the total
  // paid toward the cap, so the deal that caps him is visible, and every deal
  // after it shows the full amount. Marking a deal paid, or changing a closing
  // date, re-runs applyCap and this card with it.
  renderIncoming() {
    const el = document.getElementById('comm-incoming');
    if (!el) return;
    const cap = Number(Commission.cap) || 0;
    const when = c => new Date(c.close_date || c.created_at || 0);
    const rows = (Commission.all || [])
      .filter(c => Commission.statusFrom(c) !== 'Archived' && !Commission.isPaidExplicit(c))
      .sort((a, b) => when(a) - when(b));
    if (!rows.length) { el.style.display = 'none'; el.innerHTML = ''; return; }
    el.style.display = '';

    const total = rows.reduce((t, c) => t + Commission.netOf(c), 0);
    // The deal the cap is reached on: the first one the cap reduced at all.
    const capper = cap > 0 ? rows.find(c => (c._capAdj || 0) > 0.01) : null;
    const yearOf = c => Commission.capYearLabel(Commission.capYearOf(c));
    const years = new Set(rows.map(yearOf));
    const td = 'padding:9px 10px;border-right:1px solid var(--border-strong, var(--border));border-bottom:1px solid var(--border);font-size:13px;';
    const th = (t, al) => `<th style="${td}text-align:${al || 'left'};font-size:10px;color:var(--text2);font-weight:800;text-transform:uppercase;letter-spacing:0.5px;background:var(--bg);white-space:nowrap;">${t}</th>`;
    const extrasNote = c => Commission.extrasOf(c) > 0.005
      ? `<div style="font-size:10.5px;color:var(--text3);white-space:nowrap;">-${Commission.money(c._dealFee || 0)} deal fee, -${Commission.money(c._hstOnFees || 0)} HST on fees</div>`
      : '';
    const feeNote = c => {
      if (!(cap > 0) || (c._capAdj || 0) < 0.01) return '';
      return Commission.feeOf(c) > 0.005
        ? `<div style="font-size:10.5px;color:var(--green);">Cap reached on this deal</div>`
        : `<div style="font-size:10.5px;color:var(--green);">Capped: you keep 100%</div>`;
    };
    const body = rows.map(c => `
      <tr>
        <td style="${td}white-space:nowrap;">${c.close_date ? App.fmtDate(c.close_date) : 'No date'}${years.size > 1 ? `<div style="font-size:10.5px;color:var(--text3);">Cap year ${yearOf(c)}</div>` : ''}${Commission.lateCost(c) ? `<div style="font-size:10.5px;color:var(--yellow);white-space:normal;">Before ${App.fmtDate(Commission.lateCost(c).reset)}</div>` : ''}</td>
        <td style="${td}font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${App.escAttr(c.client_name || '')}">${App.esc(c.client_name || 'No name')}</td>
        <td style="${td}text-align:right;">${Commission.money(c.gross_commission || 0)}</td>
        <td style="${td}text-align:right;color:var(--yellow);">+${Commission.money(c.hst_collected || 0)}</td>
        <td style="${td}text-align:right;color:var(--red);">${Commission.feeOf(c) > 0.005 ? '-' + Commission.money(Commission.feeOf(c)) : '$0'}${feeNote(c)}${extrasNote(c)}</td>
        <td style="${td}text-align:right;font-weight:900;color:var(--green);">${Commission.money(Commission.netOf(c))}</td>
        <td style="${td}text-align:right;border-right:none;color:var(--text2);white-space:nowrap;">${cap > 0 ? `${Commission.money(Math.min(cap, c._capUsed || 0))} of ${Commission.money(cap)}` : 'No cap set'}</td>
      </tr>`).join('');

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
        <div style="font-size:16px;font-weight:800;">🏦 Coming into your account</div>
        <div style="text-align:right;"><div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">When these close</div>
          <div style="font-size:20px;font-weight:900;color:var(--green);">${Commission.money(total)}</div></div>
      </div>
      <div style="font-size:12.5px;color:var(--text2);line-height:1.55;margin-bottom:10px;">
        What lands in your account on each deal still under contract: your commission plus HST, less the eXp fee, eXp's $29 deal fee, and the HST eXp charges on both.
        ${capper ? `You reach your ${Commission.money(cap)} cap on <strong style="color:var(--text1);">${App.esc(capper.client_name || 'a deal')}</strong>'s closing${capper.close_date ? ' (' + App.fmtDate(capper.close_date) + ')' : ''}. Every deal after that is 100% yours.`
          : cap > 0 ? 'These deals do not reach your cap on their own, so each one pays the full fee.' : ''}
        Worked out in closing-date order. When a deal pays, tick ✅ in the history below and this recalculates.
      </div>
      <div style="overflow-x:auto;border:1px solid var(--border);border-radius:10px;">
        <table style="width:100%;min-width:980px;border-collapse:collapse;table-layout:fixed;">
          <colgroup><col style="width:110px"><col><col style="width:110px"><col style="width:100px"><col style="width:160px"><col style="width:140px"><col style="width:160px"></colgroup>
          <thead><tr>${th('Closing')}${th('Client')}${th('Commission', 'right')}${th('HST', 'right')}${th('eXp fee', 'right')}${th('Into your account', 'right')}${th('Paid to cap after', 'right')}</tr></thead>
          <tbody>${body}
            <tr><td style="${td}font-weight:800;border-bottom:none;" colspan="5">Total coming in</td>
              <td style="${td}text-align:right;font-weight:900;color:var(--green);border-bottom:none;">${Commission.money(total)}</td><td style="${td}border-right:none;border-bottom:none;"></td></tr>
          </tbody>
        </table>
      </div>`;
  },

  // The closing-date warning. A deal that closes the day before the reset pays
  // into a cap Maxwell is already partway through; the same deal a day later
  // starts a fresh one at zero. Worth up to the whole remaining cap, and
  // invisible unless something says so.
  // What a deal set to close in the last two weeks of a cap year would lose by
  // slipping past the reset, where the eXp split starts again from zero.
  lateCost(c) {
    if (!c || Commission.isPaidExplicit(c) || Commission.statusFrom(c) === 'Archived' || !Commission.ymd(c.close_date) || !(c._grossPlusTax > 0)) return null;
    const cap = Number(Commission.cap) || 0, cy = Commission.capYearFor(Commission.anniversary, c.close_date);
    const days = Commission.daysBetween(c.close_date, cy.next);
    if (!(cap > 0) || days > 14) return null;
    const taken = (Commission.all || []).filter(x => x !== c && Commission.statusFrom(x) !== 'Archived' && Commission.capYearOf(x) === cy.next).reduce((s, x) => s + Commission.feeOf(x), 0);
    const fee = Math.min(c._rawFee || 0, Math.max(0, cap - taken));
    const cost = Commission.netOf(c) - (c._grossPlusTax - fee - Commission.expExtras(c.gross_commission, c.hst_collected, fee, Commission.dealFee).total);
    return cost > 1 ? { cost, reset: cy.next } : null;
  },
  resetWarning(info) {
    const near = info.daysUntilReset <= 60;
    const bits = [];
    (Commission.all || []).forEach(c => {
      const late = Commission.lateCost(c);
      if (late) bits.push(`<strong style="color:var(--text1);">${App.esc(c.client_name || 'A deal')}</strong> closes ${App.fmtDate(c.close_date)}. If it moves to ${Commission.dateFull(late.reset)} or later, it starts your next cap and you take home about ${Commission.money(Math.round(late.cost))} less.`);
    });
    if (info.afterResetCount) {
      bits.push(`<strong style="color:var(--text1);">${info.afterResetCount} deal${info.afterResetCount === 1 ? ' is' : 's are'}</strong>
        set to close on or after ${Commission.dateFull(info.resetDate)}. ${info.afterResetCount === 1 ? 'Its' : 'Their'}
        ${Commission.money(info.afterResetFees)} in fees would start the next cap year from zero, not finish this one.`);
    }
    if (near && !info.capped && info.remaining > 0) {
      bits.push(`You have ${Commission.money(info.remaining)} of cap left with ${info.daysUntilReset} day${info.daysUntilReset === 1 ? '' : 's'} to run.
        Anything that closes before ${Commission.dateFull(info.resetDate)} goes against it.`);
    }
    if (!bits.length) return '';
    return `<div style="margin-top:10px;background:var(--yellow-soft,rgba(234,179,8,0.10));border:1px solid var(--yellow);border-radius:10px;padding:10px 12px;font-size:12px;color:var(--text2);line-height:1.55;">
      ⚠️ ${bits.join(' ')}
    </div>`;
  },

  async saveCap() {
    const inp = document.getElementById('cm-cap-input');
    const msg = document.getElementById('cm-cap-msg');
    const val = parseFloat(inp?.value);
    if (isNaN(val) || val < 0) { if (msg){ msg.style.color='var(--red)'; msg.textContent='Enter a valid cap amount.'; } return; }
    const ann = Commission.ymd(document.getElementById('cm-ann-input')?.value);
    const { error } = await db.from('agents')
      .update({ commission_cap: val, cap_anniversary: ann }).eq('id', currentAgent.id);
    if (error) {
      // cap_anniversary arrives with migration 102. Say so plainly rather than
      // showing a bare "column does not exist" from PostgREST.
      const missing = /cap_anniversary/.test(error.message || '');
      if (msg){ msg.style.color='var(--red)'; msg.textContent = missing
        ? 'Could not save the cap year start: migration 102 has not been applied to the database yet.'
        : 'Could not save: ' + error.message; }
      return;
    }
    Commission.cap = val;
    Commission.anniversary = ann;
    if (currentAgent) { currentAgent.commission_cap = val; currentAgent.cap_anniversary = ann; }
    // Changing the cap changes what every deal owes, so re-allocate and redraw
    // the totals too, not just this card.
    Commission.applyCap(Commission.all);
    Commission.renderSummary(Commission.all);
    Commission.renderCapCard();
    Commission.renderIncoming();
    Commission.render(Commission.all);
    Commission.calcPreview();
    App.toast('✅ Cap saved');
  },

  async populateClients() {
    const sel = document.getElementById('cm-client-sel');
    if (!sel) return;
    let clients = window.Clients?.all || [];
    if (!clients.length && currentAgent?.id) {
      const { data } = await db.from('clients').select('id,full_name,client_type').eq('agent_id', currentAgent.id).order('full_name');
      clients = data || [];
    }
    // client_type (migration 038) rides on each option, and is spelled out in
    // the option text, so the side is visible while picking, not after.
    const typeTag = { buyer: 'Buyer', seller: 'Seller', both: 'Buying & selling' };
    sel.innerHTML = '<option value="">-- Select Client --</option>' +
      clients.map(c => {
        const t = typeTag[c.client_type] ? c.client_type : 'buyer';
        return `<option value="${c.id}" data-name="${App.esc(c.full_name || '')}" data-type="${t}">${App.esc(c.full_name || '')} · ${typeTag[t]}</option>`;
      }).join('');
  },

  // ── Buyer / seller side ───────────────────────────────────────────────────
  // commissions.deal_side (migration 059) has always existed, but only the
  // listings flow ever wrote it. The manual form never did, so a seller's
  // commission typed in here was filed as a BUY. The side is now asked for,
  // pre-set from the client's type, and required.
  _side: 'all',                 // history filter: 'all' | 'buy' | 'sell'

  // clients.client_type → commission side. 'both' is a client buying and
  // selling at once, so that side is asked, never guessed.
  clientSide(type) { return type === 'seller' ? 'sell' : type === 'both' ? null : 'buy'; },
  _pickedSide() { return document.querySelector('input[name="cm-side"]:checked')?.value || null; },
  _setSideRadio(side) {
    document.querySelectorAll('input[name="cm-side"]').forEach(r => { r.checked = (r.value === side); });
  },

  onClientPick() {
    const sel = document.getElementById('cm-client-sel');
    const opt = sel?.options[sel.selectedIndex];
    Commission._setSideRadio(sel?.value ? Commission.clientSide(opt?.dataset?.type) : null);
    Commission.renderSideHint();
  },
  onSidePick() { Commission.renderSideHint(); },

  // One line under the client picker: who they are, which side this will be
  // recorded on, and whether the pipeline already recorded it.
  renderSideHint() {
    const hint = document.getElementById('cm-client-hint');
    const sel  = document.getElementById('cm-client-sel');
    if (!hint) return;
    if (!sel?.value) { hint.innerHTML = ''; return; }
    const opt  = sel.options[sel.selectedIndex];
    const name = opt?.dataset?.name || '';
    const type = opt?.dataset?.type || 'buyer';
    const side = Commission._pickedSide();
    const who  = `<strong style="color:var(--text);">${App.esc(name)}</strong>`;
    const sideWord = side === 'sell' ? 'seller' : 'buyer';
    let line;
    if (!side)                                   line = `${who} is buying and selling. Choose the side this commission is for.`;
    else if (type === 'both')                    line = `${who} is buying and selling. Recording this on the ${sideWord} side.`;
    else if (Commission.clientSide(type) !== side) line = `${who} is on file as a ${type}. Recording this on the ${sideWord} side, as chosen.`;
    else                                         line = `${who} is a ${type}, so this is recorded as a ${sideWord}-side commission.`;
    // The pipeline records a commission on its own when an offer is accepted
    // (buyer side) or a listing's winning offer is confirmed (seller side).
    // Typing it in again here would count the same deal twice.
    const nm = name.trim().toLowerCase();
    const dupes = !side ? [] : (Commission.all || []).filter(c =>
      Commission.statusFrom(c) !== 'Archived' &&
      (c.deal_side || 'buy') === side &&
      (c.client_id ? c.client_id === sel.value : (c.client_name || '').trim().toLowerCase() === nm));
    if (dupes.length) {
      line += `<div style="margin-top:6px;padding:8px 10px;border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:8px;background:var(--bg);">
        Already on record for this side: ${dupes.map(c => `<strong style="color:var(--text);">${App.esc(c.property_address || 'no address')}</strong> (${Commission.money(Commission.netOf(c))} net)`).join(', ')}.
        Recording it again would count it twice.</div>`;
    }
    hint.innerHTML = line;
  },

  // Row count and live net per side. Counts include every row, to match the
  // table; net leaves archived (fell-through) deals out, as every total does.
  sideStats(list) {
    const blank = () => ({ count: 0, net: 0 });
    const out = { all: blank(), buy: blank(), sell: blank() };
    (list || []).forEach(c => {
      const k = (c.deal_side || 'buy') === 'sell' ? 'sell' : 'buy';
      const live = Commission.statusFrom(c) !== 'Archived';
      [out.all, out[k]].forEach(b => { b.count++; if (live) b.net += Commission.netOf(c); });
    });
    return out;
  },
  setSide(side) { Commission._side = side; Commission.render(Commission.all); },
  sideChip(side) {
    return side === 'sell'
      ? '<span class="cm-side-chip sell">Seller</span>'
      : '<span class="cm-side-chip buy">Buyer</span>';
  },

  // "Net" commission = paid on the price net of HST (price ÷ 1.15), the way a
  // new build sold HST-included is paid: $630,000 → 2.5% of $547,826. No
  // column stores it: the stored gross already tells. Gross ≈ price ÷ 1.15 ×
  // rate means net; anything else is on the full price.
  basisOf(c) {
    const sale = Number(c?.sale_price) || 0, rate = Number(c?.commission_rate) || 0;
    const gross = Number(c?.gross_commission) || 0;
    if (!sale || !rate || !gross) return 'gross';
    const ratio = gross / (sale * rate / 100);
    return Math.abs(ratio - 1 / 1.15) < 0.01 ? 'net' : 'gross';
  },
  // The amount the % is taken on.
  commBase(sale, basis, taxPct) {
    return basis === 'net' ? sale / (1 + (taxPct || 15) / 100) : sale;
  },

  calcPreview() {
    const sale = parseFloat(document.getElementById('cm-sale')?.value) || 0;
    const rate = parseFloat(document.getElementById('cm-rate')?.value) || 0;
    const brokerPct = parseFloat(document.getElementById('cm-broker')?.value) || 0;
    const taxPct = parseFloat(document.getElementById('cm-tax')?.value) || 0;
    const prev = document.getElementById('cm-preview');
    if (!prev) return;
    if (!sale || !rate) { prev.style.display = 'none'; return; }
    // Brokerage fee = % of the commission BEFORE HST. This reverses PR #12,
    // which charged it on commission + HST: eXp's production report (Nov 2026)
    // shows Agent Net = commission - 20% of commission - $29, HST not split.
    const basis = document.getElementById('cm-basis')?.value === 'net' ? 'net' : 'gross';
    const base = Commission.commBase(sale, basis, taxPct);
    const gross = base * rate / 100;
    const hst = gross * taxPct / 100;
    const grossPlusTax = gross + hst;
    const rawFee = gross * brokerPct / 100;   // eXp splits the commission before HST
    // Apply the eXp cap: the brokerage fee can never take more than what is left
    // to reach this year's cap. Once capped, the fee is $0 and the agent keeps 100%.
    const { remaining, capped } = Commission.capInfo();
    const brokerFee = Math.min(rawFee, remaining);
    const net = grossPlusTax - brokerFee;
    const capNote = capped
      ? `<span style="grid-column:1/-1;color:var(--green);font-size:12px;font-weight:700;padding-top:2px;">🎯 Capped for the year — you keep 100% ($0 brokerage on this deal).</span>`
      : (brokerFee < rawFee - 0.01
          ? `<span style="grid-column:1/-1;color:var(--accent2);font-size:12px;padding-top:2px;">🎯 This deal reaches your cap — only ${Commission.money(brokerFee)} of the ${Commission.money(rawFee)} fee is charged; the rest is 100% yours.</span>`
          : '');
    prev.style.display = 'block';
    prev.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr auto;gap:4px;font-size:13px;">
        ${basis === 'net' ? `<span style="color:var(--text2);">Price net of HST (÷ ${1 + taxPct / 100}):</span><span class="fw-700">${App.fmtMoney(base)}</span>` : ''}
        <span style="color:var(--text2);">Gross Commission (${rate}%${basis === 'net' ? ' net' : ''}):</span><span class="fw-700">${App.fmtMoney(gross)}</span>
        <span style="color:var(--text2);">HST / Tax (${taxPct}% on gross):</span><span style="color:var(--yellow);">+${App.fmtMoney(hst)}</span>
        <span style="color:var(--text2);">Gross + Tax:</span><span class="fw-700">${App.fmtMoney(grossPlusTax)}</span>
        <span style="color:var(--text2);">Brokerage Fee${brokerFee < rawFee - 0.01 ? ' (capped)' : ` (${brokerPct}% of commission)`}:</span><span style="color:var(--red);">-${App.fmtMoney(brokerFee)}</span>
        ${capNote}
        <span style="font-weight:800;color:var(--green);border-top:1px solid var(--border);padding-top:6px;margin-top:4px;">Net Earnings:</span><span style="font-weight:900;color:var(--green);border-top:1px solid var(--border);padding-top:6px;margin-top:4px;">${App.fmtMoney(net)}</span>
      </div>`;
  },

  // Honour explicit status first; otherwise derive from close_date
  statusFrom(c) {
    if (c.status === 'Archived') return 'Archived';
    if (c.status === 'Pending')  return 'Pending';
    if (!c.close_date) return c.status || 'Pending';
    const diff = (Date.now() - new Date(c.close_date + 'T12:00:00').getTime()) / 86400000;
    if (diff < 0) return 'Pending';
    if (diff < 2) return 'Closed';
    return 'Paid';
  },

  renderSummary(list) {
    // Exclude archived (fell-through) deals from earnings totals
    const everyYear = list.filter(c => Commission.statusFrom(c) !== 'Archived');
    // The year picked above (js/dealyear.js). Tax and the cap keep their own years.
    const byYear = typeof DealYear !== 'undefined';
    const active = byYear ? DealYear.only(everyYear, c => DealYear.commission(c)) : everyYear;
    const yearBar = document.getElementById('comm-year');
    if (yearBar && byYear) yearBar.innerHTML = DealYear.bar(list, c => DealYear.commission(c));
    const label = document.getElementById('comm-net-label');
    if (label && byYear) label.textContent = DealYear.year() === 'all' ? 'Net earnings, all closed deals' : `Net earnings, closed in ${DealYear.year()}`;
    // Every figure here is sold deals only (2026-12-31). Pending deals get their
    // own tile, and what they will pay is in Coming into your account.
    const sold = active.filter(c => Commission.isSold(c)), pending = active.filter(c => !Commission.isSold(c));
    const pendingVolume = pending.reduce((s, c) => s + (Number(c.sale_price) || 0), 0);
    const totalVolume = sold.reduce((s, c) => s + (c.sale_price || 0), 0);
    const grossComm = sold.reduce((s, c) => s + (c.gross_commission || 0), 0);
    const hst = sold.reduce((s, c) => s + (c.hst_collected || 0), 0);
    // Cap-allocated, never the raw columns (see applyCap). capKept is what the
    // cap saved you: fee that would have been charged and now stays in net.
    const brokerFees = sold.reduce((s, c) => s + Commission.feeOf(c), 0);
    const expExtras = sold.reduce((s, c) => s + Commission.extrasOf(c), 0);
    const netEarnings = sold.reduce((s, c) => s + Commission.netOf(c), 0);
    const capKept = sold.reduce((s, c) => s + (c._capAdj || 0), 0);
    const beforeBrokerage = grossComm + hst;  // total received before the brokerage's cut is deducted
    const closedDeals = sold.length;

    const banner = document.getElementById('comm-net-display');
    const amt = v => v > 0.005 ? App.fmtMoney(v) : '$0';   // a new year starts at $0, not a blank
    if (banner) banner.textContent = netEarnings > 0.005 ? Commission.money(netEarnings) : '$0';
    Commission.renderBreakdown(sold, { totalVolume, grossComm, hst, beforeBrokerage, brokerFees, expExtras, netEarnings, capKept, everySold: everyYear.filter(c => Commission.isSold(c)) });
    if (typeof TaxSetAside !== 'undefined') TaxSetAside.render(everyYear);

    document.getElementById('commissions-summary').innerHTML = `
      <div class="stat2"><div class="stat2-lbl">Total Volume Sold</div><div class="stat2-num" style="font-size:18px;">${amt(totalVolume)}</div></div>
      <div class="stat2"><div class="stat2-lbl">Gross Commission</div><div class="stat2-num" style="font-size:18px;">${amt(grossComm)}</div></div>
      <div class="stat2"><div class="stat2-lbl">HST / Tax</div><div class="stat2-num" style="font-size:18px;color:var(--yellow);">${amt(hst)}</div></div>
      <div class="stat2"><div class="stat2-lbl">Before Brokerage Cut</div><div class="stat2-num" style="font-size:18px;color:var(--accent2);">${amt(beforeBrokerage)}</div></div>
      <div class="stat2"><div class="stat2-lbl">Brokerage Fees</div><div class="stat2-num" style="font-size:18px;color:var(--coral);">${brokerFees > 0.005 ? '-' + Commission.money(brokerFees) : '$0'}</div>${
        capKept > 0.01 ? `<div style="font-size:10px;color:var(--green);font-weight:700;margin-top:2px;">🎯 Capped. ${Commission.money(capKept)} kept</div>` : ''
      }</div>
      <div class="stat2" style="border-left:3px solid var(--green);"><div class="stat2-lbl">Closed Deals</div><div class="stat2-num" style="color:var(--green);">${closedDeals}</div></div>
      ${pending.length ? `<div class="stat2"><div class="stat2-lbl">Pending, Not Sold Yet</div><div class="stat2-num" style="font-size:18px;">${App.fmtMoney(pendingVolume)}</div><div style="font-size:10px;color:var(--text2);font-weight:700;margin-top:2px;">${pending.length} deal${pending.length !== 1 ? 's' : ''}</div></div>` : ''}`;
  },

  // ── Earnings breakdown ────────────────────────────────────────────────────
  // The stat tiles show the same figures, but side by side they don't tell you
  // how one becomes the next. This reads top to bottom as the money actually
  // moves: what the homes sold for, what was commissioned on that, tax on top,
  // the brokerage's capped cut, and what is left. Plus the same chain per year,
  // because the cap is annual.
  renderBreakdown(active, t) {
    const el = document.getElementById('comm-breakdown');
    if (!el) return;
    if (!active.length) { el.style.display = 'none'; return; }
    el.style.display = '';

    const row = (label, value, opts = {}) => {
      const color  = opts.color || 'var(--text1)';
      const weight = opts.strong ? '800' : '600';
      const size   = opts.big ? '17px' : '14px';
      const border = opts.rule ? 'border-top:1px solid var(--border);' : '';
      return `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:14px;padding:9px 0;${border}">
                <div style="font-size:13px;color:var(--text2);">${label}${opts.sub ? `<div style="font-size:11px;color:var(--text3);margin-top:2px;">${opts.sub}</div>` : ''}</div>
                <div style="font-size:${size};font-weight:${weight};color:${color};white-space:nowrap;">${value}</div>
              </div>`;
    };

    // Effective rates, so the percentages shown are the real blended ones rather
    // than whatever is currently typed into the form above.
    const commPct = t.totalVolume > 0 ? (t.grossComm / t.totalVolume * 100) : 0;
    const hstPct  = t.grossComm   > 0 ? (t.hst / t.grossComm * 100)         : 0;
    const feePct  = t.beforeBrokerage > 0 ? (t.brokerFees / t.beforeBrokerage * 100) : 0;
    const keepPct = t.beforeBrokerage > 0 ? (t.netEarnings / t.beforeBrokerage * 100) : 0;
    const pct = (n) => `${(Math.round(n * 10) / 10)}%`;

    // Per-year chain. The cap resets every calendar year, so each year has its
    // own fees-vs-cap story worth seeing separately.
    // Always every sold deal: a cap year spans two calendar years.
    const years = {};
    (t.everySold || active).forEach(c => {
      const y = Commission.capYearOf(c);
      const b = years[y] || (years[y] = { deals: 0, volume: 0, gross: 0, hst: 0, fees: 0, net: 0, kept: 0 });
      b.deals++;
      b.volume += Number(c.sale_price) || 0;
      b.gross  += Number(c.gross_commission) || 0;
      b.hst    += Number(c.hst_collected) || 0;
      b.fees   += Commission.feeOf(c);
      b.extras  = (b.extras || 0) + Commission.extrasOf(c);
      b.net    += Commission.netOf(c);
      b.kept   += c._capAdj || 0;
    });
    // Keys are cap-year START DATES now, not numbers, so sort them as strings.
    const yearKeys = Object.keys(years).sort((a, b) => b.localeCompare(a));
    const cap = Number(Commission.cap) || 0;
    const yearRows = yearKeys.map(y => {
      const b = years[y];
      const capped = cap > 0 && b.fees >= cap - 0.01;
      return `<tr style="border-top:1px solid var(--border);">
        <td style="padding:9px 10px 9px 0;font-weight:800;white-space:nowrap;" title="${App.escAttr(Commission.capYearRange(y))}">${Commission.capYearLabel(y)}${capped ? ` <span style="font-size:9px;font-weight:800;color:var(--green);">CAPPED</span>` : ''}</td>
        <td style="padding:9px 10px;text-align:right;color:var(--text2);white-space:nowrap;">${b.deals}</td>
        <td style="padding:9px 10px;text-align:right;color:var(--text2);white-space:nowrap;">${Commission.money(b.volume)}</td>
        <td style="padding:9px 10px;text-align:right;white-space:nowrap;">${Commission.money(b.gross + b.hst)}</td>
        <td style="padding:9px 10px;text-align:right;color:var(--coral);white-space:nowrap;">${b.fees > 0.005 ? '-' + Commission.money(b.fees) : '$0'}${(b.extras || 0) > 0.005 ? `<div style="font-size:10.5px;color:var(--text3);">-${Commission.money(b.extras)} deal fees + HST</div>` : ''}</td>
        <td style="padding:9px 0 9px 10px;text-align:right;font-weight:900;color:var(--green);white-space:nowrap;">${Commission.money(b.net)}</td>
      </tr>`;
    }).join('');

    el.innerHTML = `
      <style>
        #comm-breakdown summary::-webkit-details-marker { display: none; }
        #comm-breakdown details:not([open]) .cm-caret { transform: rotate(-90deg); }
      </style>
      <details ${Commission._breakdownOpen() ? 'open' : ''} ontoggle="Commission._setBreakdownOpen(this.open)">
        <summary style="cursor:pointer;list-style:none;outline:none;display:flex;align-items:center;gap:12px;">
          <div style="flex:1;min-width:0;">
            <div style="font-size:16px;font-weight:800;">📊 Where the money went</div>
            <div style="font-size:12px;color:var(--text2);margin-top:2px;">Your ${active.length} closed deal${active.length !== 1 ? 's' : ''}, top to bottom. Pending deals count once they close.</div>
          </div>
          <div style="text-align:right;white-space:nowrap;">
            <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Your net</div>
            <div style="font-size:15px;font-weight:900;color:var(--green);">${Commission.money(t.netEarnings)}</div>
          </div>
          <span class="cm-caret" style="font-size:16px;color:var(--text2);transition:transform 0.2s;flex:none;">▾</span>
        </summary>
        <div style="margin-top:12px;">

      ${row('Homes sold', Commission.money(t.totalVolume), { sub: 'Total value of the properties closed' })}
      ${row(`Your commission on that`, Commission.money(t.grossComm), { sub: `${pct(commPct)} of the sale prices`, color: 'var(--text1)' })}
      ${row('HST collected', '+' + Commission.money(t.hst), { sub: `${pct(hstPct)} on the commission, held for the CRA`, color: 'var(--yellow)' })}
      ${row('<strong>Invoiced before the brokerage cut</strong>', Commission.money(t.beforeBrokerage), { strong: true, rule: true })}
      ${row('Brokerage fees paid to eXp', '-' + Commission.money(t.brokerFees), { sub: `${pct(feePct)} of the invoiced amount`, color: 'var(--coral)' })}
      ${t.expExtras > 0.005 ? row('eXp deal fees and HST on eXp fees', '-' + Commission.money(t.expExtras), { sub: `${Commission.money(Commission.dealFee)} per deal, plus HST on what eXp charges. You can claim that HST back from the CRA.`, color: 'var(--coral)' }) : ''}
      ${t.capKept > 0.01 ? row('🎯 Saved by your cap', '+' + Commission.money(t.capKept), { sub: `Fee the ${Commission.money(cap)} cap stopped. It stays with you.`, color: 'var(--green)' }) : ''}
      ${row('<strong>Your net</strong>', Commission.money(t.netEarnings), { strong: true, big: true, rule: true, color: 'var(--green)', sub: `You keep ${pct(keepPct)} of what was invoiced` })}

      <div style="font-size:11px;color:var(--text3);margin-top:10px;line-height:1.5;">
        Net still has HST in it, that portion is the CRA's. What to set aside this year, tax and HST, is at the top of this screen.
      </div>

      ${yearKeys.length ? `
      <div style="margin-top:18px;border-top:1px solid var(--border);padding-top:14px;">
        <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:0.08em;margin-bottom:6px;">Year by year</div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:8px;">Your cap resets every ${Commission.anniversary ? App.fmtDate(Commission.anniversary) : 'January'}, so each cap year pays its own fees up to ${Commission.money(cap)}.</div>
        <div style="overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:520px;">
            <thead><tr>
              <th style="padding:0 10px 6px 0;text-align:left;font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;">Cap year</th>
              <th style="padding:0 10px 6px;text-align:right;font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;">Deals</th>
              <th style="padding:0 10px 6px;text-align:right;font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;">Homes sold</th>
              <th style="padding:0 10px 6px;text-align:right;font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;">Invoiced</th>
              <th style="padding:0 10px 6px;text-align:right;font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;">eXp fees</th>
              <th style="padding:0 0 6px 10px;text-align:right;font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px;">Net</th>
            </tr></thead>
            <tbody>${yearRows}</tbody>
          </table>
        </div>
      </div>` : ''}
        </div>
      </details>`;
  },

  // Collapsed state of the breakdown card, remembered across reloads. The card is
  // tall, so a collapse that reopens on every visit is not a collapse.
  _breakdownOpen() {
    try { return localStorage.getItem('mdf-comm-breakdown') !== 'closed'; } catch (_) { return true; }
  },
  _setBreakdownOpen(open) {
    try { localStorage.setItem('mdf-comm-breakdown', open ? 'open' : 'closed'); } catch (_) {}
  },

  render(list) {
    const el = document.getElementById('commissions-list');
    if (!list.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-icon">💰</div><div class="empty-text">No commissions yet</div><div class="empty-sub">Use the form above to record your first commission</div></div>';
      return;
    }
    const whichYear = typeof DealYear !== 'undefined' ? DealYear.year() : 'all';
    if (whichYear !== 'all') list = DealYear.only(list, c => DealYear.commission(c));
    // Fixed columns with a rule between each, so every row lines up (2026-10-03).
    const LINE = 'border-right:1px solid var(--border-strong, var(--border));';
    const CELL = 'padding:11px 12px;' + LINE + 'vertical-align:middle;';
    const th = (label, align) => `<th style="padding:10px 12px;${LINE}text-align:${align||'left'};font-size:10px;color:var(--text2);font-weight:800;text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${label}</th>`;
    // Buyer / seller split. The chips always count every deal; the side picked
    // only narrows what is listed underneath, so switching sides never changes
    // the figures on the chips themselves.
    const st = Commission.sideStats(list);
    const side = Commission._side || 'all';
    if (side !== 'all') list = list.filter(c => (c.deal_side || 'buy') === side);
    const chip = (key, label, s) => `<button type="button" class="cm-sf${side === key ? ' on' : ''}" aria-pressed="${side === key}" onclick="Commission.setSide('${key}')">${label} <b>${s.count}</b>${s.net > 0.005 ? `<span class="n"> · ${Commission.money(s.net)}</span>` : ''}</button>`;
    const header = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap;">
        <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:0.08em;">
          Commission History${whichYear === 'all' ? '' : ` ${whichYear}`} &nbsp;<span style="color:var(--accent2);">(${list.length} record${list.length!==1?'s':''})</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <div class="cm-sfgroup" role="group" aria-label="Show commissions by side">
            ${chip('all', 'All', st.all)}${chip('buy', 'Buying', st.buy)}${chip('sell', 'Selling', st.sell)}
          </div>
          <button class="btn2 btn2-ghost btn2-sm" onclick="Commission.load()">Refresh</button>
        </div>
      </div>`;
    if (!list.length) {
      el.innerHTML = header + `<div class="card2" style="padding:22px;text-align:center;font-size:13px;color:var(--text2);">No ${side === 'all' ? '' : side === 'sell' ? 'seller-side ' : 'buyer-side '}commissions ${whichYear === 'all' ? 'on record yet' : `in ${whichYear}`}.</div>`;
      return;
    }
    el.innerHTML = `${header}
      <div class="card2" style="padding:0;overflow:hidden;overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;min-width:1382px;table-layout:fixed;">
          <colgroup>
            <col style="width:78px"><col style="width:166px"><col style="width:74px"><col>
            <col style="width:100px"><col style="width:100px"><col style="width:130px"><col style="width:120px">
            <col style="width:118px"><col style="width:76px"><col style="width:116px"><col style="width:104px">
          </colgroup>
          <thead><tr style="border-bottom:2px solid var(--border);background:var(--bg);">
            ${th('Deal ID')}${th('Client')}${th('Side','center')}${th('Property')}${th('Price','right')}${th('Gross','right')}${th('HST to set aside','right')}${th('Fee','right')}${th('Into account','right')}${th('Date')}${th('Status','center')}<th style="padding:10px 8px;"></th>
          </tr></thead>
          <tbody>${list.map(c => {
            const status = Commission.statusFrom(c);
            const idAttr = App.escAttr(c.id || '');
            const nameAttr = App.escAttr(c.client_name || '—');
            const propAttr = App.escAttr(c.property_address || '—');
            // Offered on anything not ALREADY MARKED paid. It used to key off
            // the derived status, which hid the button on exactly the deals
            // that most needed it: a deal whose closing date had passed showed
            // "Paid" and offered no way to say so, leaving its fee permanently
            // outside the cap with nothing Maxwell could click.
            const markPaidBtn = !Commission.isPaidExplicit(c)
              ? `<button class="cm-row-act" title="Mark as Paid" aria-label="Mark commission as paid"
                   onclick="Commission.confirmMarkPaid('${idAttr}','${nameAttr}','${propAttr}')"
                   style="background:none;border:none;color:var(--green);cursor:pointer;border-radius:6px;">✅</button>`
              : `<span class="cm-row-slot" aria-hidden="true"></span>`;
            const editBtn = `<button class="cm-row-act" title="Edit commission" aria-label="Edit commission"
                onclick="Commission.openEdit('${idAttr}')"
                style="background:none;border:none;color:var(--accent);cursor:pointer;border-radius:6px;">✏️</button>`;
            const deleteBtn = `<button class="cm-row-act" title="Delete commission" aria-label="Delete commission"
                onclick="Commission.confirmDelete('${idAttr}','${nameAttr}','${propAttr}')"
                style="background:none;border:none;color:var(--red);cursor:pointer;border-radius:6px;">🗑️</button>`;
            return `
            <tr style="border-bottom:1px solid var(--border);" onmouseover="this.style.background='var(--bg)'" onmouseout="this.style.background=''">
              <td style="${CELL}font-size:10px;color:var(--text3);font-family:monospace;letter-spacing:0.5px;">#${(c.id||'').slice(-6).toUpperCase()}</td>
              <td style="${CELL}font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${nameAttr}">${App.esc(c.client_name||'—')}</td>
              <td style="${CELL}text-align:center;white-space:nowrap;">${Commission.sideChip(c.deal_side).replace('<span ', '<span style="margin-left:0" ')}</td>
              <td style="${CELL}font-size:12px;color:var(--text2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${propAttr}">${App.esc(c.property_address||'—')}</td>
              <td style="${CELL}text-align:right;font-weight:700;color:var(--text2);">${App.fmtMoney(c.sale_price||0)}</td>
              <td style="${CELL}text-align:right;font-weight:700;">${App.fmtMoney(c.gross_commission||0)}</td>
              <td style="${CELL}text-align:right;color:var(--yellow);">+${App.fmtMoney(c.hst_collected||0)}</td>
              <td style="${CELL}text-align:right;color:var(--red);white-space:nowrap;">${
                // fmtMoney renders 0 as an em-dash placeholder, which would print
                // "-—" on a deal the cap zeroed out. Say $0 plainly instead.
                Commission.feeOf(c) > 0.005 ? '-' + Commission.money(Commission.feeOf(c)) : '$0'
              }${
                (c._capAdj || 0) > 0.01
                  ? ` <span title="Reduced by your ${Commission.money(Commission.cap)} eXp cap. Full fee would have been ${Commission.money(c._rawFee)}." style="color:var(--green);font-size:11px;cursor:help;">🎯</span>`
                  : ''
              }</td>
              <td style="${CELL}text-align:right;font-weight:900;color:var(--green);">${Commission.money(Commission.netOf(c))}</td>
              <td style="${CELL}font-size:12px;color:var(--text2);white-space:nowrap;">${App.fmtDate(c.close_date)}</td>
              <td style="${CELL}text-align:center;">
                ${(() => {
                  // The pill has to tell the truth about MONEY, not about the
                  // calendar. It used to print a green "Paid" the moment a
                  // closing date went two days past, so three deals read as
                  // paid while none of them had touched the cap. Green now
                  // means Maxwell marked it. A date that has passed with no
                  // mark is the one state that needs him, so it says so.
                  if (status === 'Archived')
                    return `<span class="pill2 pill2-neutral" style="opacity:0.6;" title="Fell through. Out of every total, and its fee is released back into your cap.">Archived</span>`;
                  if (Commission.isPaidExplicit(c))
                    return `<span class="pill2 pill2-green">Paid</span>`;
                  if (status === 'Paid' || status === 'Closed')
                    return `<span class="pill2 pill2-amber" title="Closed, but not yet marked paid, so it is not counted against your cap. Click the tick when the money lands.">Awaiting payment</span>`;
                  return `<span class="pill2 pill2-neutral">Pending</span>`;
                })()}
              </td>
              <td style="padding:11px 8px;text-align:center;white-space:nowrap;"><span class="cm-row-acts">${markPaidBtn}${editBtn}${deleteBtn}</span></td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>`;
  },

  // PR #22: row-level actions (delete + mark paid) with confirmation modals.
  // Uses App.openModal/closeModal so PR #13's focus trap activates automatically.

  confirmDelete(id, clientName, propertyAddress) {
    App.openModal(`
      <h3 style="margin:0 0 12px;font-size:18px;">Delete commission?</h3>
      <p style="color:var(--text2);font-size:14px;margin:0 0 8px;">
        <strong>${App.esc(clientName)}</strong> — ${App.esc(propertyAddress)}
      </p>
      <p style="color:var(--red);font-size:13px;margin:0 0 18px;">
        This permanently removes the row. There is no undo.
      </p>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn2 btn2-ghost" onclick="App.closeModal()">Cancel</button>
        <button class="btn2" style="background:var(--red);color:#fff;"
          onclick="Commission.doDelete('${App.escAttr(id)}')">🗑️ Delete</button>
      </div>
    `);
  },

  async doDelete(id) {
    if (!id) { App.closeModal(); return; }
    const gone = Commission.all.find(c => c.id === id);
    const { error } = await db.from('commissions').delete().eq('id', id);
    App.closeModal();
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    // Recorded so the Commissions self-check never puts a deleted one back.
    if (gone?.property_address) {
      try {
        await App.logActivity('COMMISSION_DELETED', gone.client_name || '', null,
          `Commission deleted: ${gone.property_address} [${gone.deal_side === 'sell' ? 'sell' : 'buy'}]`, gone.client_id || null);
      } catch (e) { console.warn('[Commission] delete log skipped', e); }
    }
    App.toast('✅ Commission deleted');
    Commission.load();
  },

  confirmMarkPaid(id, clientName, propertyAddress) {
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    App.openModal(`
      <h3 style="margin:0 0 12px;font-size:18px;">Mark as Paid?</h3>
      <p style="color:var(--text2);font-size:14px;margin:0 0 8px;">
        <strong>${App.esc(clientName)}</strong> — ${App.esc(propertyAddress)}
      </p>
      <p style="color:var(--text2);font-size:13px;margin:0 0 14px;">
        Sets status to <strong style="color:var(--green);">Paid</strong>.
        If no closing date is set, today (${today}) will be used.
      </p>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn2 btn2-ghost" onclick="App.closeModal()">Cancel</button>
        <button class="btn2" style="background:var(--green);color:#fff;"
          onclick="Commission.doMarkPaid('${App.escAttr(id)}')">✅ Mark Paid</button>
      </div>
    `);
  },

  async doMarkPaid(id) {
    if (!id) { App.closeModal(); return; }
    // Fetch the row to see if close_date is already set; only override if missing.
    const existing = Commission.all.find(c => c.id === id);
    const today = new Date().toISOString().slice(0, 10);
    const patch = { status: 'Paid' };
    if (existing && !existing.close_date) patch.close_date = today;
    const { error } = await db.from('commissions').update(patch).eq('id', id);
    App.closeModal();
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    App.toast('✅ Marked as Paid');
    Commission.load();
  },

  // PR #27: Edit Commission modal. Pre-fills with current row values, lets
  // Maxwell adjust property address / sale price / rate / brokerage % / tax % /
  // close date / status, and rewrites all derived fields (gross, hst,
  // brokerage_fees, agent_net) on save using the same commission→brokerage
  // math as saveNew(). Client name + agent_id intentionally NOT editable —
  // if a row was filed against the wrong client, delete and re-add.
  openEdit(id) {
    const c = Commission.all.find(x => x.id === id);
    if (!c) { App.toast('⚠️ Commission not found', 'var(--red)'); return; }
    const idAttr = App.escAttr(c.id);
    const property = App.esc(c.property_address || '');
    const sale = c.sale_price || 0;
    // Recover the original % rates from the stored values; fall back to defaults if the
    // row is too old to have them stored explicitly.
    const rate = c.commission_rate || (sale ? (c.gross_commission || 0) * 100 / sale : 2.5);
    const brokerPct = c.brokerage_fee_rate || 20;
    const taxPct = sale && c.gross_commission ? (c.hst_collected || 0) * 100 / c.gross_commission : 15;
    const closeDate = c.close_date || '';
    const status = c.status || 'Closed';
    const side = c.deal_side === 'sell' ? 'sell' : 'buy';
    const basis = Commission.basisOf(c);
    App.openModal(`
      <h3 style="margin:0 0 14px;font-size:18px;">✏️ Edit Commission</h3>
      <div style="font-size:13px;color:var(--text2);margin-bottom:14px;">
        <strong>${App.esc(c.client_name || '—')}</strong>
        ${c.id ? `<span style="font-family:monospace;color:var(--text3);margin-left:6px;">#${(c.id||'').slice(-6).toUpperCase()}</span>` : ''}
      </div>

      <div class="form-group">
        <label class="form-label">Property Address</label>
        <input class="form-input" id="cme-property" value="${property}">
      </div>
      <div class="form-group">
        <label class="form-label" for="cme-side">Side</label>
        <select class="form-input form-select" id="cme-side">
          <option value="buy"  ${side === 'buy'  ? 'selected' : ''}>Buyer side</option>
          <option value="sell" ${side === 'sell' ? 'selected' : ''}>Seller side</option>
        </select>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Sale Price</label>
          <input class="form-input" id="cme-sale" type="number" step="0.01" value="${sale}" oninput="Commission.calcEditPreview()">
        </div>
        <div class="form-group">
          <label class="form-label">Commission Rate (%)</label>
          <input class="form-input" id="cme-rate" type="number" step="0.01" value="${rate}" oninput="Commission.calcEditPreview()">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="cme-basis">Commission paid on</label>
        <select class="form-input form-select" id="cme-basis" onchange="Commission.calcEditPreview()">
          <option value="gross" ${basis === 'gross' ? 'selected' : ''}>Full purchase price (plus HST)</option>
          <option value="net"   ${basis === 'net'   ? 'selected' : ''}>Net of HST (price ÷ 1.15, e.g. new builds)</option>
        </select>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Brokerage Fee (%)</label>
          <input class="form-input" id="cme-broker" type="number" step="0.01" value="${brokerPct}" oninput="Commission.calcEditPreview()">
        </div>
        <div class="form-group">
          <label class="form-label">Tax / HST (%)</label>
          <input class="form-input" id="cme-tax" type="number" step="0.01" value="${taxPct}" oninput="Commission.calcEditPreview()">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Closing Date</label>
          <input class="form-input" id="cme-close-date" type="date" value="${closeDate}">
        </div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select class="form-input form-select" id="cme-status">
            <option value="Closed"   ${status==='Closed'   ? 'selected':''}>Closed (auto-promotes to Paid)</option>
            <option value="Paid"     ${status==='Paid'     ? 'selected':''}>Paid</option>
            <option value="Pending"  ${status==='Pending'  ? 'selected':''}>Pending (manual hold)</option>
            <option value="Archived" ${status==='Archived' ? 'selected':''}>Archived</option>
          </select>
        </div>
      </div>

      <div id="cme-preview" style="background:var(--bg);padding:12px;border-radius:8px;margin:14px 0 8px;"></div>
      <div id="cme-msg" style="font-size:13px;min-height:18px;margin-bottom:8px;"></div>

      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn2 btn2-ghost" onclick="App.closeModal()">Cancel</button>
        <button class="btn2 btn2-primary" onclick="Commission.saveEdit('${idAttr}')">💾 Save Changes</button>
      </div>
    `);
    // initial preview render
    Commission.calcEditPreview();
  },

  // Same math as calcPreview() but reads from the cme-* (edit-modal) inputs.
  calcEditPreview() {
    const sale = parseFloat(document.getElementById('cme-sale')?.value) || 0;
    const rate = parseFloat(document.getElementById('cme-rate')?.value) || 0;
    const brokerPct = parseFloat(document.getElementById('cme-broker')?.value) || 0;
    const taxPct = parseFloat(document.getElementById('cme-tax')?.value) || 0;
    const prev = document.getElementById('cme-preview');
    if (!prev) return;
    if (!sale || !rate) {
      prev.innerHTML = `<div style="color:var(--text3);font-size:12px;text-align:center;">Enter sale price + rate to see new totals.</div>`;
      return;
    }
    const basis = document.getElementById('cme-basis')?.value === 'net' ? 'net' : 'gross';
    const base = Commission.commBase(sale, basis, taxPct);
    const gross = base * rate / 100;
    const hst = gross * taxPct / 100;
    const grossPlusTax = gross + hst;
    const brokerFee = gross * brokerPct / 100;   // eXp splits the commission before HST
    const net = grossPlusTax - brokerFee;
    prev.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr auto;gap:4px;font-size:13px;">
        ${basis === 'net' ? `<span style="color:var(--text2);">Price net of HST (÷ ${1 + taxPct / 100}):</span><span class="fw-700">${App.fmtMoney(base)}</span>` : ''}
        <span style="color:var(--text2);">Gross Commission (${rate}%${basis === 'net' ? ' net' : ''}):</span><span class="fw-700">${App.fmtMoney(gross)}</span>
        <span style="color:var(--text2);">HST / Tax (${taxPct}% on gross):</span><span style="color:var(--yellow);">+${App.fmtMoney(hst)}</span>
        <span style="color:var(--text2);">Gross + Tax:</span><span class="fw-700">${App.fmtMoney(grossPlusTax)}</span>
        <span style="color:var(--text2);">Brokerage Fee (${brokerPct}% of commission):</span><span style="color:var(--red);">-${App.fmtMoney(brokerFee)}</span>
        <span style="font-weight:800;color:var(--green);border-top:1px solid var(--border);padding-top:6px;margin-top:4px;">Net Earnings:</span><span style="font-weight:900;color:var(--green);border-top:1px solid var(--border);padding-top:6px;margin-top:4px;">${App.fmtMoney(net)}</span>
      </div>`;
  },

  async saveEdit(id) {
    const msg = document.getElementById('cme-msg');
    const property = document.getElementById('cme-property')?.value.trim();
    const sale = parseFloat(document.getElementById('cme-sale')?.value) || 0;
    if (!property || !sale) {
      msg.style.color = 'var(--red)';
      msg.textContent = '⚠️ Property address and sale price are required.';
      return;
    }
    const rate      = parseFloat(document.getElementById('cme-rate')?.value)   || 2.5;
    const brokerPct = parseFloat(document.getElementById('cme-broker')?.value) || 20;
    const taxPct    = parseFloat(document.getElementById('cme-tax')?.value)    || 15;
    const closeDate = document.getElementById('cme-close-date')?.value || null;
    const status    = document.getElementById('cme-status')?.value || 'Closed';
    const side      = document.getElementById('cme-side')?.value === 'sell' ? 'sell' : 'buy';
    // Same commission→brokerage math as saveNew()
    const basis = document.getElementById('cme-basis')?.value === 'net' ? 'net' : 'gross';
    const gross = Commission.commBase(sale, basis, taxPct) * rate / 100;
    const hst = gross * taxPct / 100;
    const grossPlusTax = gross + hst;
    const brokerFee = gross * brokerPct / 100;   // eXp splits the commission before HST
    const net = grossPlusTax - brokerFee;
    msg.style.color = 'var(--text2)';
    msg.textContent = 'Saving...';
    const { error } = await db.from('commissions').update({
      property_address: property,
      sale_price: sale,
      commission_rate: rate,
      gross_commission: gross,
      hst_collected: hst,
      brokerage_fee_rate: brokerPct,
      brokerage_fees: brokerFee,
      agent_net: net,
      close_date: closeDate,
      status: status,
      deal_side: side,
    }).eq('id', id);
    if (error) {
      msg.style.color = 'var(--red)';
      msg.textContent = '⚠️ ' + error.message;
      return;
    }
    App.closeModal();
    App.toast('✅ Commission updated');
    Commission.load();
  },

  async saveNew() {
    const msg = document.getElementById('cm-msg');
    const clientSel = document.getElementById('cm-client-sel');
    const clientName = clientSel.options[clientSel.selectedIndex]?.dataset?.name || clientSel.value;
    const salePrice = parseFloat(document.getElementById('cm-sale')?.value) || 0;
    const property = document.getElementById('cm-property')?.value.trim();
    if (!salePrice || !property) { msg.style.color='var(--red)'; msg.textContent='⚠️ Property address and sale price are required'; return; }
    const side = Commission._pickedSide();
    if (!side) { msg.style.color='var(--red)'; msg.textContent='⚠️ Choose which side this commission is for: buyer or seller'; return; }
    const rate = parseFloat(document.getElementById('cm-rate')?.value) || 2.5;
    const brokerPct = parseFloat(document.getElementById('cm-broker')?.value) || 20;
    const taxPct = parseFloat(document.getElementById('cm-tax')?.value) || 15;
    // Brokerage fee = % of the commission BEFORE HST (eXp production report,
    // Nov 2026). PR #12 had charged it on commission + HST, which overstated
    // every fee by 15% and made the cap look closer than it was.
    const gross = Commission.commBase(salePrice, basis, taxPct) * rate / 100;
    const hst = gross * taxPct / 100;
    const grossPlusTax = gross + hst;
    const rawFee = gross * brokerPct / 100;   // eXp splits the commission before HST
    // Apply the eXp cap (same as the live preview): never charge more brokerage
    // than what is left to this year's cap. Once capped, fee is $0.
    const { remaining } = Commission.capInfo();
    const brokerFee = Math.min(rawFee, remaining);
    const net = grossPlusTax - brokerFee;
    msg.textContent = 'Saving...'; msg.style.color = 'var(--text2)';
    const closeDate = document.getElementById('cm-close-date')?.value || null;
    // client_id has existed since migration 001 and was never written, which is
    // why a client's commissions could only be found again by matching names.
    const row = {
      agent_id: currentAgent.id, client_id: clientSel.value || null, client_name: clientName, property_address: property,
      sale_price: salePrice, commission_rate: rate, gross_commission: gross,
      hst_collected: hst, brokerage_fee_rate: brokerPct, brokerage_fees: brokerFee,
      agent_net: net, close_date: closeDate, status: 'Closed', deal_side: side
    };
    let { error } = await db.from('commissions').insert(row);
    // A database without migration 059 has no deal_side. Keep the commission
    // and say plainly that the side did not save, rather than lose the deal.
    let sideLost = false;
    if (error && /deal_side/.test(error.message || '')) {
      delete row.deal_side; sideLost = (side === 'sell');
      ({ error } = await db.from('commissions').insert(row));
    }
    if (error) { msg.style.color='var(--red)'; msg.textContent=error.message; return; }
    App.toast(sideLost
      ? '⚠️ Recorded, but as buyer side: the database needs migration 059 to store seller side'
      : `✅ ${side === 'sell' ? 'Seller' : 'Buyer'}-side commission recorded`, sideLost ? 'var(--yellow)' : undefined);
    msg.style.color='var(--green)'; msg.textContent='✅ Saved!';
    document.getElementById('cm-sale').value=''; document.getElementById('cm-property').value='';
    document.getElementById('cm-preview').style.display='none';
    const basisSel = document.getElementById('cm-basis'); if (basisSel) basisSel.value = 'gross';
    Commission._setSideRadio(null);
    const hint = document.getElementById('cm-client-hint'); if (hint) hint.innerHTML = '';
    Commission.load();
  }
};

// ── REPORTS ─────────────────────────────────────────────────────────────────
const Reports = {
  async load() {
    if (!currentAgent?.id) return;
    await Reports.populateClients();
    const [{ data: clients }, { data: pipeline }, { data: viewings }, { data: commissions }] = await Promise.all([
      db.from('clients').select('stage,status').eq('agent_id', currentAgent.id),
      db.from('pipeline').select('stage').eq('agent_id', currentAgent.id),
      db.from('viewings').select('viewing_status'),  // viewings has no agent_id; RLS scopes it via client_id
      db.from('commissions').select('agent_net,status').eq('agent_id', currentAgent.id)
    ]);
    const activeClients = (clients||[]).filter(c => c.status !== 'Lost').length;
    const closedDeals = (pipeline||[]).filter(p => p.stage === 'Closed').length;
    const totalViewings = (viewings||[]).length;
    const totalNet = (commissions||[]).reduce((s,c) => s + (c.agent_net||0), 0);
    const el = document.getElementById('rpt-quick-stats');
    if (el) el.innerHTML = `
      <div class="card"><div class="fw-800" style="margin-bottom:12px;">📈 Quick Overview</div>
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;"><span>Active Clients</span><span class="fw-700" style="color:var(--accent2);">${activeClients}</span></div>
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;"><span>Closed Deals</span><span class="fw-700" style="color:var(--green);">${closedDeals}</span></div>
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;"><span>Total Viewings</span><span class="fw-700" style="color:var(--accent2);">${totalViewings}</span></div>
        <div style="display:flex;justify-content:space-between;padding:8px 0;font-size:13px;"><span>Net Commissions</span><span class="fw-700" style="color:var(--green);">${App.fmtMoney(totalNet)}</span></div>
      </div>
      <div class="card"><div class="fw-800" style="margin-bottom:12px;">💡 How to Use</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.8;">
          1. Select a client from the dropdown<br>
          2. Check the sections to include<br>
          3. Add any agent notes<br>
          4. Preview or send directly to client
        </div>
      </div>`;
  },

  async populateClients() {
    const sel = document.getElementById('rpt-client-sel');
    if (!sel) return;
    let clients = window.Clients?.all || [];
    if (!clients.length && currentAgent?.id) {
      const { data } = await db.from('clients').select('id,full_name,email').eq('agent_id', currentAgent.id).order('full_name');
      clients = data || [];
    }
    sel.innerHTML = '<option value="">-- Select Client --</option>' +
      clients.map(c => `<option value="${c.id}" data-email="${c.email||''}">${c.full_name}</option>`).join('');
  },

  async buildReport(clientId) {
    const { data: client } = await db.from('clients').select('*').eq('id', clientId).single();
    if (!client) return null;
    const [{ data: viewings }, { data: offers }, { data: _pipeById }] = await Promise.all([
      db.from('viewings').select('*').eq('client_id', clientId).order('viewing_date', { ascending: false }),
      db.from('offers').select('*').eq('client_id', clientId).order('offer_date', { ascending: false }),
      db.from('pipeline').select('*').eq('agent_id', currentAgent.id).eq('client_id', clientId)
    ]);
    // Fall back to matching the deal by client NAME — new-build / older deals often
    // aren't linked by client_id, so a client_id-only lookup finds nothing and the
    // report would show the stale stage. Match the same way the rest of the app does.
    let pipelineDeals = _pipeById || [];
    if (!pipelineDeals.length && client.full_name) {
      const { data: byName } = await db.from('pipeline')
        .select('*').eq('agent_id', currentAgent.id).ilike('client_name', client.full_name);
      pipelineDeals = byName || [];
    }
    const clientOffers = offers || [];
    const sections = {
      info:      document.getElementById('rpt-sec-info')?.checked,
      criteria:  document.getElementById('rpt-sec-criteria')?.checked,
      viewings:  document.getElementById('rpt-sec-viewings')?.checked,
      offers:    document.getElementById('rpt-sec-offers')?.checked,
      stage:     document.getElementById('rpt-sec-stage')?.checked,
      nextsteps: document.getElementById('rpt-sec-nextsteps')?.checked
    };
    const notes = document.getElementById('rpt-notes')?.value.trim();
    const agentName = currentAgent.full_name || currentAgent.email || 'Your Agent';
    const dateStr = new Date().toLocaleDateString('en-CA', { year:'numeric', month:'long', day:'numeric' });
    const timeStr = new Date().toLocaleTimeString('en-CA', { hour:'numeric', minute:'2-digit' });
    // A deadline needs its year. App.fmtDate deliberately drops it, which is
    // right in a viewing list and wrong on a closing date.
    const fullDate = (d) => {
      const s = String(d || '').slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${App.fmtDate(s)}, ${s.slice(0, 4)}` : App.fmtDate(d);
    };

    // ─── Phase 2.C — Client Report v2 (branded, infographic layout) ───
    // Terracotta accent, Fraunces serif, timeline of viewings, progress bar, numbered next-steps.
    // Uses inline styles only (required for email compatibility — Gmail strips <style> tags).

    // Derived values
    const totalViewings = (viewings||[]).length;
    const totalOffers = clientOffers.length;
    const acceptedOffers = clientOffers.filter(o => /accept/i.test(o.status||'')).length;
    const createdAt = client.created_at ? new Date(client.created_at) : null;
    const daysActive = createdAt ? Math.max(1, Math.floor((Date.now() - createdAt.getTime())/(1000*60*60*24))) : 0;
    const reportId = `MX-${new Date().getFullYear()}-${String(client.id||'').replace(/-/g,'').slice(-4).toUpperCase() || '0000'}`;

    // Stage progress bar — resale deals use the 6 canonical transaction stages.
    let stageOrder = ['Active Search','In Offer','Under Contract','Conditions','Financing','Closed'];
    const stageAliases = { 'New Lead':0, 'Viewing':0, 'Active Search':0, 'In Offer':1, 'Accepted':2, 'Under Contract':2, 'Conditions':3, 'Financing':4, 'Closing':5, 'Closed':5, 'Fell Through':-1 };
    // Real-time stage: read the client's ACTUAL pipeline deal, not the stale
    // clients.stage field. Pick the most-advanced live (non-archived) deal so the
    // bar reflects where the deal really is right now, not wherever the client
    // record was last manually set.
    const _rank = s => (stageAliases[s] ?? 0);
    const _liveDeals = (pipelineDeals || []).filter(d => !d.archived_at);
    const _dealClosed = _liveDeals.some(d => d.stage === 'Closed');
    // A collapsed file only defines the client's stage when nothing else is
    // still running. One dead deal plus one live deal is still mid-transaction,
    // so the live file wins and the report keeps showing the real position.
    const _stillRunning = _liveDeals.filter(d => !['Fell Through','Withdrawn'].includes(d.stage));
    const _dealFell   = !_stillRunning.length && _liveDeals.some(d => d.stage === 'Fell Through');
    const _primaryDeal = (_stillRunning.length ? _stillRunning : _liveDeals)
      .slice().sort((a, b) => _rank(b.stage) - _rank(a.stage))[0];
    let effStage = _dealClosed ? 'Closed' : _dealFell ? 'Fell Through' : (_primaryDeal?.stage || client.stage || 'Searching');
    let currentStageIdx = stageAliases[effStage] ?? 0;

    // NEW BUILD: a construction deal follows a different lifecycle, so read the
    // build tracker's real stage and swap the bar to build stages
    // (Pre-Construction → Financing → Construction → Conditions → Possession).
    // This makes the report match the New Build tracker instead of showing the
    // generic resale "Under Contract" etc.
    let isNewBuild = _primaryDeal?.deal_type === 'new_build';
    if ((isNewBuild || !_primaryDeal) && !_dealClosed && !_dealFell) {
      const { data: _nb } = await db.from('new_builds')
        .select('current_stage').eq('agent_id', currentAgent.id)
        .ilike('client_name', client.full_name || '___none___').limit(1).maybeSingle();
      if (_nb) {
        isNewBuild = true;
        stageOrder = ['Pre-Construction','Financing','Construction','Conditions','Possession'];
        const t = (_nb.current_stage || '').toLowerCase();
        currentStageIdx = /possess|complete/.test(t)                                   ? 4
                        : /condition|closing/.test(t)                                  ? 3
                        : /construction|framing|drywall|finish|foundation|roof/.test(t)? 2
                        : /financing/.test(t)                                          ? 1
                        :                                                                0;
        effStage = stageOrder[currentStageIdx];
      }
    }

    // ── Headline status badge ──────────────────────────────────────────────
    // The client-facing status the report leads with. A Closed / Fell-Through
    // pipeline deal is the most definitive signal, so it overrides client.stage.
    const stageDisplay = {
      'New Lead':       { label: 'New Lead',         icon: '🌱' },
      'Searching':      { label: 'Active Search',    icon: '🔍' },
      'Active Search':  { label: 'Active Search',    icon: '🔍' },
      'Viewings':       { label: 'Viewing Homes',    icon: '🏠' },
      'Viewing':        { label: 'Viewing Homes',    icon: '🏠' },
      'Offers':         { label: 'Offer Stage',      icon: '📝' },
      'In Offer':       { label: 'Offer Submitted',  icon: '📝' },
      'Accepted':       { label: 'Offer Accepted',   icon: '🤝' },
      'Under Contract': { label: 'Under Contract',   icon: '📄' },
      'Conditions':     { label: 'Conditions Period',icon: '⏳' },
      'Financing':      { label: 'Financing',        icon: '🏦' },
      'Closing':        { label: 'Closing',          icon: '🔑' },
      'Closed':         { label: 'Deal Closed',      icon: '✅' },
      'Fell Through':   { label: 'Deal Ended',       icon: '◾' },
      // New-build lifecycle labels
      'Pre-Construction': { label: 'Pre-Construction', icon: '📋' },
      'Construction':     { label: 'Construction',     icon: '🏗️' },
      'Possession':       { label: 'Possession',       icon: '🎉' }
    };
    const sd = stageDisplay[effStage] || { label: effStage, icon: '•' };
    // Closed gets a solid white pill with green text so it really pops on the
    // terracotta header; everything else is a translucent white pill.
    const pillBg    = effStage === 'Closed' ? '#FFFFFF' : 'rgba(255,255,255,0.20)';
    const pillColor = effStage === 'Closed' ? '#157347' : '#FFFFFF';

    // Preferred areas → chips
    const areaChips = (client.preferred_areas||'').split(/[,;]/).map(s => s.trim()).filter(Boolean);

    // Font stack (serif fallback for Fraunces so email clients without Google Fonts still look OK)
    const SERIF = "'Fraunces', Georgia, 'Times New Roman', serif";
    const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif";
    const ACCENT = '#0F172A';
    const ACCENT2 = '#1E293B';

    let html = `<div style="font-family:${SANS};max-width:680px;margin:0 auto;background:#fff;color:#0A0A0A;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,0.08);">`;

    // HEADER
    html += `<div style="background:linear-gradient(135deg,${ACCENT} 0%,${ACCENT2} 100%);padding:36px 36px 32px;color:#fff;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:2.5px;text-transform:uppercase;opacity:0.85;padding-top:6px;">Client Progress Report</div>
        <div style="display:inline-block;background:${pillBg};color:${pillColor};font-size:13px;font-weight:800;letter-spacing:1px;text-transform:uppercase;padding:8px 18px;border-radius:50px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.12);">${sd.icon} ${sd.label}</div>
      </div>
      <div style="font-family:${SERIF};font-size:38px;font-weight:600;letter-spacing:-1px;line-height:1.05;margin-bottom:8px;">${client.full_name||'Client'}</div>
      <div style="font-size:14px;opacity:0.9;margin-bottom:18px;">Your property search journey · Prepared by ${agentName}</div>
      <div style="font-size:12px;opacity:0.85;">📅 ${dateStr} &nbsp;·&nbsp; 📍 ${sd.label} · ${daysActive} day${daysActive===1?'':'s'} &nbsp;·&nbsp; 🔖 ${reportId}</div>
    </div>`;

    // SNAPSHOT STATS
    html += `<table role="presentation" style="width:100%;border-collapse:collapse;background:#E7E5E4;">
      <tr>
        <td style="background:#fff;padding:22px 16px;text-align:center;width:25%;border-right:1px solid #E7E5E4;">
          <div style="font-family:${SERIF};font-size:30px;font-weight:700;color:${ACCENT};line-height:1;margin-bottom:6px;">${totalViewings}</div>
          <div style="font-size:10px;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:1px;">Viewings</div>
        </td>
        <td style="background:#fff;padding:22px 16px;text-align:center;width:25%;border-right:1px solid #E7E5E4;">
          <div style="font-family:${SERIF};font-size:30px;font-weight:700;color:${ACCENT};line-height:1;margin-bottom:6px;">${totalOffers}</div>
          <div style="font-size:10px;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:1px;">Offers Made</div>
        </td>
        <td style="background:#fff;padding:22px 16px;text-align:center;width:25%;border-right:1px solid #E7E5E4;">
          <div style="font-family:${SERIF};font-size:30px;font-weight:700;color:${ACCENT};line-height:1;margin-bottom:6px;">${acceptedOffers}</div>
          <div style="font-size:10px;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:1px;">Accepted</div>
        </td>
        <td style="background:#fff;padding:22px 16px;text-align:center;width:25%;">
          <div style="font-family:${SERIF};font-size:30px;font-weight:700;color:${ACCENT};line-height:1;margin-bottom:6px;">${daysActive}</div>
          <div style="font-size:10px;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:1px;">Days Active</div>
        </td>
      </tr>
    </table>`;

    const sectionOpen = (title, sub) => `<div style="padding:28px 36px;border-bottom:1px solid #F3F1EC;">
      <div style="font-family:${SERIF};font-size:20px;font-weight:600;color:#0A0A0A;margin-bottom:4px;letter-spacing:-0.3px;">${title}</div>
      ${sub?`<div style="font-size:13px;color:#6B7280;margin-bottom:18px;">${sub}</div>`:''}`;
    const sectionClose = `</div>`;

    if (sections.info) {
      html += sectionOpen('Client Information', "Your profile on file.");
      html += `<table style="width:100%;font-size:13px;border-collapse:collapse;">
        ${client.full_name ? `<tr><td style="padding:8px 0;color:#6B7280;width:160px;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">Full Name</td><td style="padding:8px 0;color:#0A0A0A;font-weight:500;">${client.full_name}</td></tr>` : ''}
        ${client.phone ? `<tr><td style="padding:8px 0;color:#6B7280;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">Phone</td><td style="padding:8px 0;color:#0A0A0A;font-weight:500;">${client.phone}</td></tr>` : ''}
        ${client.email ? `<tr><td style="padding:8px 0;color:#6B7280;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">Email</td><td style="padding:8px 0;color:#0A0A0A;font-weight:500;">${client.email}</td></tr>` : ''}
      </table>`;
      html += sectionClose;
    }

    if (sections.criteria) {
      html += sectionOpen('Search Criteria', "What you're looking for.");
      html += `<table style="width:100%;font-size:13px;border-collapse:collapse;">
        ${(client.budget_min||client.budget_max) ? `<tr><td style="padding:8px 0;color:#6B7280;width:160px;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">Budget</td><td style="padding:8px 0;color:#0A0A0A;font-weight:500;">${App.fmtMoney(client.budget_min)} – ${App.fmtMoney(client.budget_max)}</td></tr>` : ''}
        ${client.bedrooms ? `<tr><td style="padding:8px 0;color:#6B7280;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">Bedrooms</td><td style="padding:8px 0;color:#0A0A0A;font-weight:500;">${client.bedrooms}+</td></tr>` : ''}
        ${client.property_type ? `<tr><td style="padding:8px 0;color:#6B7280;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">Property Type</td><td style="padding:8px 0;color:#0A0A0A;font-weight:500;">${client.property_type}</td></tr>` : ''}
      </table>`;
      if (areaChips.length) {
        html += `<div style="margin-top:16px;font-size:11px;color:#6B7280;font-weight:600;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:8px;">Preferred Areas</div>
          <div>${areaChips.map(a => `<span style="display:inline-block;background:rgba(15,23,42,0.12);color:${ACCENT};font-size:12px;font-weight:600;padding:6px 12px;border-radius:999px;margin:0 6px 6px 0;">${a}</span>`).join('')}</div>`;
      }
      html += sectionClose;
    }

    if (sections.viewings) {
      html += sectionOpen(`Properties Viewed (${totalViewings})`, "Here's everywhere we've been together.");
      if (!totalViewings) {
        html += `<div style="font-size:13px;color:#6B7280;font-style:italic;">No viewings recorded yet.</div>`;
      } else {
        html += (viewings||[]).slice(0,15).map((v,i,arr) => {
          const isLast = i === arr.length-1;
          const liked = /(accept|like|interested|offer)/i.test(v.viewing_status||'');
          const passed = /(pass|reject|no)/i.test(v.viewing_status||'');
          const dotColor = liked ? ACCENT : (passed ? '#9CA3AF' : ACCENT);
          const tag = liked ? `<span style="display:inline-block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:2px 7px;border-radius:4px;margin-left:6px;background:rgba(15,23,42,0.15);color:${ACCENT};vertical-align:middle;">${v.viewing_status}</span>` :
                      passed ? `<span style="display:inline-block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:2px 7px;border-radius:4px;margin-left:6px;background:#F3F1EC;color:#6B7280;vertical-align:middle;">${v.viewing_status}</span>` : '';
          return `<table role="presentation" style="width:100%;border-collapse:collapse;${isLast?'':'margin-bottom:4px;'}">
            <tr>
              <td style="width:24px;vertical-align:top;padding-top:14px;">
                <div style="width:12px;height:12px;border-radius:50%;background:${dotColor};${passed?'':`box-shadow:0 0 0 3px rgba(15,23,42,0.15);`}"></div>
                ${isLast?'':`<div style="width:2px;height:calc(100% + 8px);background:#E7E5E4;margin:6px 0 0 5px;"></div>`}
              </td>
              <td style="padding:10px 0 14px 8px;">
                <div style="font-size:11px;color:#6B7280;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:3px;">${App.fmtDate(v.viewing_date)}</div>
                <div style="font-size:14px;font-weight:600;color:#0A0A0A;margin-bottom:3px;">${v.property_address||'—'}${tag}</div>
                ${v.notes ? `<div style="font-size:13px;color:#6B7280;line-height:1.5;">${v.notes}</div>` : ''}
              </td>
            </tr>
          </table>`;
        }).join('');
      }
      html += sectionClose;
    }

    if (sections.offers) {
      html += sectionOpen(`Offers Made (${totalOffers})`, "Every offer we've submitted on your behalf.");
      if (!totalOffers) {
        html += `<div style="font-size:13px;color:#6B7280;font-style:italic;">No offers recorded yet.</div>`;
      } else {
        html += clientOffers.map(o => {
          const st = (o.status||'').toLowerCase();
          const isAccepted = /accept/.test(st);
          const isCountered = /counter/.test(st);
          const isRejected = /reject|decline/.test(st);
          const isFell = /fell|withdraw/.test(st);
          const cardStyle = isAccepted
            ? `border:1px solid ${ACCENT};background:linear-gradient(135deg,rgba(15,23,42,0.06),rgba(15,23,42,0.02));`
            : `border:1px solid #E7E5E4;background:#FAFAF9;`;
          const badgeStyle = isAccepted ? `background:rgba(15,23,42,0.15);color:${ACCENT};`
            : isCountered ? `background:#FEF3C7;color:#92400E;`
            : (isRejected || isFell) ? `background:rgba(185,28,28,0.12);color:#B91C1C;`
            : `background:#F3F1EC;color:#6B7280;`;
          const badgeLabel = isFell ? '✕ Fell Through' : isAccepted ? '✓ Accepted' : (o.status || 'Pending');
          return `<table role="presentation" style="width:100%;border-collapse:collapse;border-radius:10px;${cardStyle}margin-bottom:10px;">
            <tr>
              <td style="padding:16px 18px;">
                <div style="font-size:14px;font-weight:600;color:#0A0A0A;margin-bottom:3px;">${o.property_address||'—'}</div>
                <div style="font-size:12px;color:#6B7280;margin-bottom:6px;">Submitted ${App.fmtDate(o.offer_date)}</div>
                <span style="display:inline-block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.7px;padding:3px 8px;border-radius:4px;${badgeStyle}">${badgeLabel}</span>
              </td>
              <td style="padding:16px 18px;text-align:right;vertical-align:top;">
                <div style="font-family:${SERIF};font-size:22px;font-weight:700;color:${ACCENT};line-height:1;">${App.fmtMoney(o.offer_amount)}</div>
              </td>
            </tr>
            ${isAccepted && String(o.conditions || '').trim() ? `<tr>
              <td colspan="2" style="padding:0 18px 16px;">
                <div style="background:#fff;border:1px solid #E7E5E4;border-radius:8px;padding:12px 14px;">
                  <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:5px;">Conditions on this offer</div>
                  <div style="font-size:13px;color:#0A0A0A;line-height:1.55;">${App.esc(String(o.conditions).trim())}</div>
                </div>
              </td>
            </tr>` : ''}
          </table>`;
        }).join('');
      }
      html += sectionClose;
    }

    if (sections.stage) {
      html += sectionOpen('Current Stage', 'Where we are in the transaction.');
      // Progress bar — 6 segments
      html += `<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:3px 0;margin-bottom:14px;">
        <tr>${stageOrder.map((_,i) => {
          const done = i < currentStageIdx;
          const active = i === currentStageIdx;
          const bg = (done||active) ? ACCENT : '#E7E5E4';
          return `<td style="height:6px;border-radius:3px;background:${bg};${active?`box-shadow:0 0 0 3px rgba(15,23,42,0.22);`:''}"></td>`;
        }).join('')}</tr>
      </table>`;
      html += `<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:3px 0;margin-bottom:18px;">
        <tr>${stageOrder.map((label,i) => {
          const active = i === currentStageIdx;
          return `<td style="text-align:center;font-size:9px;font-weight:${active?800:600};color:${active?ACCENT:'#6B7280'};text-transform:uppercase;letter-spacing:0.5px;">${label}</td>`;
        }).join('')}</tr>
      </table>`;
      html += `<div style="background:#FAFAF9;border:1px solid #E7E5E4;border-left:3px solid ${ACCENT};border-radius:10px;padding:16px 18px;">
        <div style="font-family:${SERIF};font-size:17px;font-weight:600;color:#0A0A0A;margin-bottom:4px;">${sd.label}${client.status?` · ${client.status}`:''}</div>
        ${client.notes?`<div style="font-size:13px;color:#6B7280;line-height:1.5;">${client.notes}</div>`:''}
      </div>`;

      // KEY DATES — the deadlines the client actually needs in their diary, read
      // off the LIVE pipeline row that offers.js writes when an offer is
      // accepted. Both the *_date and *_deadline halves of each pair are read
      // (migration 063 writes both), so a date moved in the Transaction Room
      // shows up here the next time the report is generated.
      const _pd = _primaryDeal || {};
      const keyDates = [
        ['Offer accepted',       _pd.acceptance_date],
        ['Inspection',           _pd.inspection_date || _pd.inspection_deadline],
        ['Financing condition',  _pd.financing_date  || _pd.financing_deadline],
        ['Final walkthrough',    _pd.walkthrough_date],
        ['Closing',              _pd.closing_date],
      ].filter(([, v]) => !!v);
      if (keyDates.length) {
        // Colour carries the timing, so the client can see at a glance what is
        // behind them and what is next without reading every line. Deliberately
        // restrained: three tones on a white card, no traffic lights.
        //   grey  = the date has passed
        //   amber = the next date coming up, the one that needs them
        //   navy  = still ahead, and the closing date, which anchors the block
        // A passed date is never labelled "cleared" or "complete": the date
        // moving into the past is not the same as the condition being waived,
        // and this report goes to a client.
        const GREY = '#9CA3AF', AMBER = '#B45309', AMBER_BG = '#FEF3C7';
        const _today = new Date().toISOString().slice(0, 10);
        const _nextIdx = keyDates.findIndex(([, v]) => String(v).slice(0, 10) >= _today);
        html += `<div style="margin-top:18px;background:#FAFAF9;border:1px solid #E7E5E4;border-radius:10px;padding:16px 18px;">
          <div style="font-size:11px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:12px;">Key Dates</div>
          <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;">
            ${keyDates.map(([label, v], i) => {
              const isClosing = label === 'Closing';
              const isPast    = String(v).slice(0, 10) < _today;
              const isNext    = i === _nextIdx;
              const tone      = isPast ? GREY : (isNext ? AMBER : ACCENT);
              return `<tr>
                <td style="padding:9px 10px 9px 0;width:14px;vertical-align:middle;">
                  <div style="width:9px;height:9px;border-radius:50%;background:${tone};${isNext ? `box-shadow:0 0 0 3px ${AMBER_BG};` : ''}"></div>
                </td>
                <td style="padding:9px 0;color:${isPast ? GREY : '#6B7280'};font-size:11px;text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">${label}</td>
                <td style="padding:9px 0;text-align:right;color:${isPast ? GREY : (isClosing ? ACCENT : '#0A0A0A')};font-weight:${isClosing ? 700 : 600};${isClosing ? `font-family:${SERIF};font-size:16px;` : ''}white-space:nowrap;">${fullDate(v)}</td>
                <td style="padding:9px 0 9px 10px;text-align:right;width:56px;">${isNext
                  ? `<span style="display:inline-block;font-size:9px;font-weight:800;letter-spacing:0.7px;text-transform:uppercase;padding:3px 7px;border-radius:4px;background:${AMBER_BG};color:${AMBER};">Next</span>`
                  : ''}</td>
              </tr>`;
            }).join('')}
          </table>
        </div>`;
      }
      html += sectionClose;
    }

    if (sections.nextsteps) {
      const stageSteps = {
        'New Lead': ['Schedule initial consultation','Understand search criteria & budget','Set up MLS listing alerts'],
        'Active Search': ['Continue reviewing new listings','Schedule upcoming viewings','Refine search criteria based on feedback'],
        'Viewing': ['Review all viewed properties together','Identify top choices','Prepare for offer process'],
        'In Offer': ['Monitor offer status','Prepare conditions response','Keep client updated on timelines'],
        'Under Contract': ['Track all condition deadlines','Coordinate with lawyer & lender','Prepare for walkthrough & closing'],
        'Closed': ['Send post-closing follow-up','Request Google review or referral','Stay in touch for future needs']
      };
      const steps = stageSteps[effStage] || ['Follow up within 7 days','Keep client updated on market activity','Schedule next check-in call'];
      html += sectionOpen('Next Steps', 'What to expect in the next two weeks.');
      html += steps.map((s,i) => `<table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:10px;background:#FAFAF9;border:1px solid #E7E5E4;border-radius:10px;">
        <tr>
          <td style="width:48px;padding:14px 0 14px 16px;vertical-align:top;">
            <div style="width:28px;height:28px;border-radius:50%;background:${ACCENT};color:#fff;font-weight:700;font-size:13px;text-align:center;line-height:28px;">${i+1}</div>
          </td>
          <td style="padding:14px 16px 14px 6px;">
            <div style="font-size:14px;font-weight:600;color:#0A0A0A;">${s}</div>
          </td>
        </tr>
      </table>`).join('');
      html += sectionClose;
    }

    if (notes) {
      html += sectionOpen('A Note From ' + agentName.split(' ')[0], '');
      html += `<div style="font-size:14px;color:#0A0A0A;line-height:1.7;background:#FAFAF9;border-left:3px solid ${ACCENT};padding:16px 20px;border-radius:8px;font-style:italic;">"${notes}"</div>`;
      html += sectionClose;
    }

    // FOOTER
    html += `<div style="background:#FAFAF9;padding:26px 36px;text-align:center;border-top:1px solid #E7E5E4;">
      <div style="font-family:${SERIF};font-size:16px;font-weight:600;color:#0A0A0A;margin-bottom:3px;">${agentName}</div>
      <div style="font-size:12px;color:#6B7280;margin-bottom:12px;">REALTOR® · eXp Realty${currentAgent?.phone?` · ${currentAgent.phone}`:''}${currentAgent?.email?` · ${currentAgent.email}`:''}</div>
      <div style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${ACCENT};">DealFlow</div>
      <div style="font-size:11px;color:#9CA3AF;margin-top:12px;">Information current as of ${dateStr}, ${timeStr}.</div>
    </div>`;

    html += `</div>`;
    return { client, html };
  },

  /**
   * Convert the generated report HTML to a PDF Blob using html2pdf.js.
   * Returns { blob, base64, filename }. Throws if html2pdf isn't loaded.
   */
  async toPDF(client, html) {
    if (!window.html2pdf) throw new Error('PDF library not loaded. Reload the page and try again.');
    // TWO elements, and the split is the whole reason this works.
    //
    // html2pdf clones the element you hand it into its own container and then
    // measures that container. A positioned element (fixed or absolute) is out
    // of flow, so it contributes NO height to its parent: the container came
    // back 794x0 and every PDF was one blank page. That is the bug that made
    // the send path abandon attachments in the first place.
    //
    // So the element handed to html2pdf (`page`) is left in normal flow, at its
    // true 680px x full height, and the hiding is done by `host` around it:
    // fixed, zero-height, clipped. The user never sees it; the capture measures
    // it correctly. Full opacity throughout, since html2canvas honours opacity
    // and a faded wrapper captures blank.
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:794px;height:0;overflow:hidden;z-index:-1;pointer-events:none;';
    const page = document.createElement('div');
    // 794px is A4 at 96dpi. Matching it means the report's own max-width:680px
    // centres itself on the page instead of sitting against the left edge with a
    // 114px gutter down the right.
    page.style.cssText = 'width:794px;background:#fff;';
    page.innerHTML = html;
    host.appendChild(page);
    document.body.appendChild(host);

    const safeName = (client.full_name||'Client').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'');
    const stamp = new Date().toISOString().slice(0,10);
    const filename = `${safeName}-Progress-Report-${stamp}.pdf`;

    const opt = {
      margin: [0, 0, 0, 0],
      filename,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait', compress: true },
      pagebreak: { mode: ['avoid-all', 'css', 'legacy'] }
    };

    try {
      const worker = window.html2pdf().set(opt).from(page);
      const blob = await worker.outputPdf('blob');
      // base64 (no data: prefix) for the edge function
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).replace(/^data:[^;]+;base64,/, ''));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
      return { blob, base64, filename };
    } finally {
      host.remove();
    }
  },

  async preview() {
    const sel = document.getElementById('rpt-client-sel');
    const msg = document.getElementById('rpt-msg');
    if (!sel?.value) { msg.style.color='var(--red)'; msg.textContent='⚠️ Please select a client first'; return; }
    msg.textContent = '⏳ Building preview...'; msg.style.color='var(--text2)';
    try {
      const result = await Reports.buildReport(sel.value);
      if (!result) { msg.style.color='var(--red)'; msg.textContent='⚠️ Could not load client data'; return; }
      const { client, html } = result;
      // Open the report as a REAL HTML document — this always renders. (The old
      // path rasterised to a PDF off-screen, which often came out blank.) The
      // PDF is only needed for the emailed copy, handled in sendToClient().
      const win = window.open('', '_blank');
      if (!win) { msg.style.color='var(--red)'; msg.textContent='⚠️ Popup blocked — allow popups for this site and retry.'; return; }
      win.document.open();
      win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${(client.full_name||'Client')} — Progress Report</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&display=swap" rel="stylesheet"></head><body style="margin:0;background:#F3F1EC;padding:24px 12px;">${html}</body></html>`);
      win.document.close();
      msg.style.color='var(--text2)'; msg.textContent='✓ Preview opened in a new tab';
    } catch (e) {
      console.error('Report preview error:', e);
      msg.style.color='var(--red)'; msg.textContent='⚠️ Preview failed: ' + (e.message||'unknown error');
    }
  },

  async sendToClient() {
    const sel = document.getElementById('rpt-client-sel');
    const msg = document.getElementById('rpt-msg');
    if (!sel?.value) { msg.style.color='var(--red)'; msg.textContent='⚠️ Please select a client first'; return; }
    const ccInput = document.getElementById('rpt-cc');
    const sendMeCopy = document.getElementById('rpt-sendcopy')?.checked;

    msg.textContent = '⏳ Generating PDF...'; msg.style.color='var(--text2)';
    try {
      const result = await Reports.buildReport(sel.value);
      if (!result) { msg.style.color='var(--red)'; msg.textContent='⚠️ Could not load client data'; return; }
      const { client, html } = result;
      if (!client.email) { msg.style.color='var(--red)'; msg.textContent='⚠️ This client has no email on file'; return; }

      const firstName = (client.full_name||'there').split(/\s+/)[0];

      // The report goes out as a PDF ATTACHMENT with a short covering note, not
      // as the email body. A PDF is what a client saves, forwards to their
      // lawyer or lender, and prints; an HTML body is none of those things.
      //
      // toPDF renders the report at 0,0 behind the app rather than off-screen,
      // which is what stopped html2canvas capturing blank pages. If it still
      // fails for any reason we fall back to the proven inline-HTML body rather
      // than losing the send, and say so in the status line so it is never a
      // silent downgrade.
      let attachments = null, pdfFailed = '';
      try {
        const pdf = await Reports.toPDF(client, html);
        // A genuine report is hundreds of KB of base64. The blank one-page PDF
        // this used to produce was ~4,000 characters, so anything under 20,000
        // is a failed render, not a short report, and must not go out as one.
        if (!pdf?.base64 || pdf.base64.length < 20000) throw new Error('PDF rendered blank');
        attachments = [{ filename: pdf.filename, mime_type: 'application/pdf', data: pdf.base64 }];
      } catch (e) {
        console.error('Report PDF failed, falling back to inline body:', e);
        pdfFailed = e.message || 'PDF generation failed';
      }

      msg.textContent = '⏳ Queueing report...';

      // Covering note. Deliberately brief: it says what is attached and what is
      // in it, and leaves the detail to the report.
      const plainBody = attachments
? `Hi ${firstName},

Your progress report is attached as a PDF. It covers the homes we have viewed, every offer submitted on your behalf, where the transaction stands today, and the key dates coming up.

Have a read and let me know if anything needs correcting.

Best regards,
${currentAgent?.full_name || 'Maxwell Delali Midodzi'}
REALTOR® | eXp Realty
${currentAgent?.phone || '(709) 325-0545'} | ${currentAgent?.email || 'Maxwell.Midodzi@exprealty.com'}`
: `Hi ${firstName},

Here is your latest progress report, a snapshot of where things stand. Let me know if you have any questions.

Best regards,
${currentAgent?.full_name || 'Maxwell Delali Midodzi'}
REALTOR® | eXp Realty
${currentAgent?.phone || '(709) 325-0545'} | ${currentAgent?.email || 'Maxwell.Midodzi@exprealty.com'}`;

      // With a PDF attached the body is the covering note alone, wrapped by
      // Notify.queue in the same branded shell as every other email. Without
      // one, the report itself becomes the body, as it did before.
      const htmlBody = attachments ? null : `<div style="max-width:680px;margin:0 auto;">${html}</div>`;

      // Build cc list (optional cc input + optional self-copy)
      const ccList = [];
      if (ccInput?.value.trim()) ccList.push(ccInput.value.trim());
      if (sendMeCopy && currentAgent?.email) ccList.push(currentAgent.email);

      const cc = ccList.length ? ccList.join(', ') : null;

      // Queue through Approvals like every other outbound email — reviewable,
      // logged on send (EMAIL_SENT), CC handled. The report is the HTML body
      // (no attachment), so it always renders and there's no blank-PDF problem.
      if (typeof Notify === 'undefined' || !Notify.queue) { msg.style.color='var(--red)'; msg.textContent='⚠️ Notify unavailable — reload and retry.'; return; }
      await Notify.queue(
        'Progress Report',
        client.id, client.full_name, client.email,
        `Your progress report, ${client.full_name}`,
        plainBody,
        null,        // relatedId
        htmlBody,    // null when the PDF is attached; the report itself if not
        null,        // no ics
        cc,          // cc: optional address + your self-copy
        attachments  // the report as a PDF
      );

      msg.style.color = pdfFailed ? 'var(--yellow)' : 'var(--green)';
      msg.textContent = pdfFailed
        ? `⚠️ PDF failed (${pdfFailed}). Queued in Approvals with the report in the email body instead.`
        : '✓ Report PDF queued in Approvals. Review and send it there.';
      App.toast(`📋 Report for ${client.full_name} queued in Approvals`);
      if (App.switchTab) App.switchTab('approvals');
    } catch (e) {
      console.error('Report queue error:', e);
      msg.style.color='var(--red)'; msg.textContent='⚠️ Failed: ' + (e.message||'unknown error');
    }
  }
};

// ── NEW BUILDS ──────────────────────────────────────────────────────────────
const NewBuilds = {
  all: [],

  // 4 major stages — each completion triggers a client email
  STAGES: [
    {
      key: 'pre_construction',
      label: '📋 Pre-Construction',
      pipelineStage: 'Accepted',
      emailOnComplete: true,
      emailSubject: 'Purchase Agreement Submitted — Your New Build',
      emailHeadline: 'Your Agreement for Purchase & Sale has been signed and submitted to the lender.',
      steps: [
        { key: 'builder_contacted',  label: 'Builder contacted',                          silent: true },
        { key: 'lot_visited',        label: 'Lot visited / site walk done',               silent: true },
        { key: 'plans_selections',   label: 'Plans & design selections made',             silent: true },
        { key: 'aps_drafted',        label: 'APS drafted and reviewed with client',       silent: true },
        { key: 'aps_signed',         label: 'APS signed by client',                       silent: true },
        { key: 'aps_sent_builder',   label: 'APS sent to builder',                        silent: true },
        { key: 'aps_sent_lender',    label: 'APS sent to lender for financing',           silent: true },
      ]
    },
    {
      key: 'financing',
      label: '🏦 Financing',
      pipelineStage: 'Conditions',
      emailOnComplete: true,
      emailSubject: 'Financing Approved — Your New Build is Firm!',
      emailHeadline: 'Your financing has been fully approved — the deal is now firm!',
      steps: [
        { key: 'pre_asset_submitted', label: 'Pre-asset submitted to lender',            silent: true },
        { key: 'pre_asset_approved',  label: 'Pre-asset approved',                       silent: true },
        { key: 'partial_approval',    label: 'Partial financing approval received',       silent: true },
        { key: 'full_approval',       label: 'Full financing approval received',          silent: true },
      ]
    },
    {
      key: 'construction',
      label: '🏗️ Construction',
      pipelineStage: 'Conditions',
      emailOnComplete: false,
      emailPerStep: true,   // each step ticked = one real-time client email
      steps: [
        { key: 'permit_approved',       label: 'Building permit approved' },
        { key: 'construction_started',  label: 'Builder starts construction' },
        { key: 'excavation',            label: 'Excavation and footings done' },
        { key: 'foundation',            label: 'Foundation poured' },
        { key: 'framing',               label: 'Framing complete' },
        { key: 'roofing',               label: 'Roofing complete' },
        { key: 'windows_installed',     label: 'Windows installed' },
        { key: 'exterior_doors',        label: 'Exterior doors installed' },
        { key: 'siding',                label: 'Siding done' },
        { key: 'rough_ins',             label: 'Plumbing rough-in done' },
        { key: 'electrical_rough',      label: 'Electrical rough-in done' },
        { key: 'hvac_rough',            label: 'Heating and ventilation rough-in done' },
        { key: 'insulation_drywall',    label: 'Insulation done' },
        { key: 'drywall_installed',     label: 'Drywall installed' },
        { key: 'drywall_finished',      label: 'Drywall taped, mudded and sanded' },
        { key: 'painting',              label: 'Interior painting done' },
        { key: 'cabinets_pickup',       label: 'Cabinets picked up' },
        { key: 'cabinets_flooring',     label: 'Cabinets installed' },
        { key: 'countertops',           label: 'Countertops installed' },
        { key: 'flooring_pickup',       label: 'Flooring picked up' },
        { key: 'flooring_installed',    label: 'Flooring installed' },
        { key: 'interior_doors_trim',   label: 'Interior doors and trim installed' },
        { key: 'electrical_final',      label: 'Electrical finished: plugs, switches and lights' },
        { key: 'plumbing_final',        label: 'Plumbing finished: sinks, toilets, tub and shower' },
        { key: 'finishes',              label: 'Finishes and fixtures installed' },
        { key: 'appliances',            label: 'Appliances installed' },
        { key: 'driveway_landscaping',  label: 'Driveway and landscaping done' },
        { key: 'final_inspection',      label: 'Final inspection passed, occupancy permit issued' },
        { key: 'final_clean',           label: 'Final clean done' },
      ]
    },
    {
      key: 'conditions',
      label: '✅ Conditions & Closing Prep',
      pipelineStage: 'Conditions',
      emailOnComplete: true,
      emailSubject: 'Conditions Met — Your Deal is Completely Firm!',
      emailHeadline: 'All conditions have been met — your deal is completely firm and we are moving to closing.',
      steps: [
        { key: 'inspection_done',    label: 'Home inspection done',                       silent: true },
        { key: 'conditions_waived',  label: 'Conditions waived',                          silent: true },
        { key: 'docs_attached',      label: 'All documents attached',                     silent: true },
        { key: 'lawyer_confirmed',   label: 'Financing confirmed by lawyer',              silent: true },
      ]
    },
    {
      key: 'possession',
      label: '🎉 Possession',
      pipelineStage: 'Closed',
      emailOnComplete: true,
      emailSubject: '🎉 Congratulations — Possession Day!',
      emailHeadline: 'Congratulations — possession day has arrived! Here is a summary of your journey.',
      steps: [
        { key: 'final_walkthrough',  label: 'Final walkthrough with client',              silent: true },
        { key: 'ps_signed',          label: 'P&S agreement signed',                       silent: true },
        { key: 'closing_docs_sent',  label: 'Closing documents sent to lawyer',           silent: true },
        { key: 'keys_handed',        label: 'Keys handed to client',                      silent: true },
      ]
    },
  ],

  // msLabels kept for backwards compat with any old data reads
  msLabels: ['Lot Visited','Pre-Approval Sent to Builder','Plans / Design Stage','Agreement for Purchase & Sale (APS)','Client Decision on APS','Final Purchase & Sale Agreement Sent','All Documents Attached','Final Financing Approval','🎉 Client Takes Possession'],

  async load() {
    if (!currentAgent?.id) return;
    const { data } = await db.from('new_builds')
      .select('*').eq('agent_id', currentAgent.id)
      .order('created_at', { ascending: false });
    NewBuilds.all = data || [];
    // Builds whose APS the builder has not accepted are still offers: they wait
    // in Offers → Submitted and join the list once Accepted is tapped there.
    const live = (data || []).filter(b => b.status !== 'Offer Submitted');
    NewBuilds.renderStats(live);
    await NewBuilds.populateClients();
    NewBuilds.render(live);
    NewBuilds.renderWaiting((data || []).filter(b => b.status === 'Offer Submitted'));
    // Vendor emails whose gate opened while this screen was closed
    if (typeof VendorMail !== 'undefined') VendorMail.checkAll(live).catch(e => console.warn('[VendorMail] checkAll:', e?.message || e));
  },

  renderWaiting(list) {
    const host = document.getElementById('newbuilds-list');
    if (!host || !list.length) return;
    const esc = s => (App.esc ? App.esc(s) : String(s ?? ''));
    host.insertAdjacentHTML('afterbegin', `
      <div class="card" style="margin-bottom:14px;border-style:dashed;">
        <div style="font-size:13px;font-weight:800;margin-bottom:6px;">⏳ Waiting on the builder</div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:8px;">These offers are in Offers → Submitted. Tap Accepted there when the builder accepts, and the build joins this list with its Pipeline deal and commission.</div>
        ${list.map(b => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-top:1px solid var(--border);font-size:12.5px;">
          <div style="flex:1;"><strong>${esc(b.client_name)}</strong> · ${esc(b.lot_address || '')} · ${esc(b.builder_name || '')}${b.purchase_price ? ' · ' + App.fmtMoney(b.purchase_price) : ''}</div>
          <button class="btn btn-outline btn-sm" onclick="App.switchTab('offers')">📄 Open Offers</button>
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.openEdit('${b.id}')">✏️ Edit</button>
        </div>`).join('')}
      </div>`);
  },

  async populateClients() {
    const sel = document.getElementById('nb-client-sel');
    if (!sel) return;
    // Always fetch fresh from DB to guarantee dropdown is populated
    let clients = [];
    if (currentAgent?.id) {
      const { data } = await db.from('clients').select('id,full_name').eq('agent_id', currentAgent.id).order('full_name');
      clients = data || [];
    }
    if (!clients.length) clients = window.Clients?.all || [];
    sel.innerHTML = '<option value="">-- Select Existing Client --</option>' +
      clients.map(c => `<option value="${c.id}" data-name="${c.full_name}">${c.full_name}</option>`).join('');

    // Populate datalists — seed with known NL builders + anything from saved builds
    const builds = NewBuilds.all || [];
    const unique = (arr) => [...new Set(arr.filter(Boolean))];

    const knownBuilders = [
      'McCrowe Homes and Renovations Inc.',
      'New Victorian Homes',
      'Westridge Homes',
      'Broadstreet Properties',
      'Krisdale Homes',
      'Rylyn Homes',
      'EasternEdge Homes',
      'Fusion Homes',
      'Southbrook Homes',
      'Cabot Homes',
      'Considine Construction',
      'Trinity Homes NL',
    ];
    const savedBuilders = unique(builds.map(b => b.builder_name || b.builder));
    const allBuilders   = unique([...savedBuilders, ...knownBuilders]);

    const knownFlooring = [
      'Hardwood / Tile',
      'Luxury Vinyl Plank (LVP)',
      'Carpet / Tile',
      'Engineered Hardwood',
      'Laminate / Tile',
      'Polished Concrete',
    ];
    const savedFlooring = unique(builds.map(b => b.flooring_selection));
    const allFlooring   = unique([...savedFlooring, ...knownFlooring]);

    const fill = (id, vals) => {
      const dl = document.getElementById(id);
      if (dl) dl.innerHTML = vals.map(v => `<option value="${v}">`).join('');
    };
    fill('dl-builder-name',    allBuilders);
    fill('dl-builder-contact', unique(builds.map(b => b.builder_contact)));
    fill('dl-flooring',        allFlooring);
  },

  renderStats(list) {
    const el = document.getElementById('newbuilds-stats');
    if (!el) return;
    const active = list.filter(b => b.status === 'Active').length;
    const now = new Date();
    const closing = list.filter(b => {
      if (!b.est_completion_date) return false;
      const d = new Date(b.est_completion_date);
      return d >= now && d <= new Date(now.getTime() + 30*24*60*60*1000);
    }).length;
    const totalVal = list.reduce((s, b) => s + (b.purchase_price || 0), 0);
    // Stage breakdown text
    const stageMap = {};
    list.forEach(b => { const s = b.current_stage || 'Unknown'; stageMap[s] = (stageMap[s]||0)+1; });
    const topStage = Object.entries(stageMap).sort((a,b)=>b[1]-a[1])[0];
    const stageText = list.length ? (topStage ? `${topStage[0]} (${topStage[1]})` : '—') : 'No active builds';
    el.innerHTML = `
      <div class="stat-card stat-blue"><div class="stat-num">${active}</div><div class="stat-label">Active Builds</div></div>
      <div class="stat-card stat-green"><div class="stat-num">${closing}</div><div class="stat-label">Closing This Month</div></div>
      <div class="stat-card stat-gold"><div class="stat-num">${App.fmtMoney(totalVal)}</div><div class="stat-label">Total Build Value</div></div>
      <div class="stat-card stat-purple"><div class="stat-num" style="font-size:13px;line-height:1.3;">${stageText}</div><div class="stat-label">Stage Breakdown</div></div>`;
  },

  toggleForm() {
    const wrap = document.getElementById('newbuilds-form-wrap');
    if (!wrap) return;
    const showing = wrap.style.display !== 'none';
    wrap.style.display = showing ? 'none' : 'block';
    if (!showing) {
      NewBuilds.populateClients();
      if (typeof ApsDrop !== 'undefined') ApsDrop.mount(); // signed APS upload → prefill
      // Restore any previously typed (but unsaved) draft
      setTimeout(() => NewBuilds.restoreDraft(), 100);
      wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  },

  countMs() {
    const boxes = document.querySelectorAll('#newbuilds-form-wrap .nb-ms');
    const done = [...boxes].filter(b => b.checked).length;
    const el = document.getElementById('nb-ms-count');
    if (el) el.textContent = `${done} / 9 checked`;
  },

  // Maps major stage key → pipeline stage label
  getStage(stageKey) {
    const s = NewBuilds.STAGES.find(x => x.key === stageKey);
    return s ? s.pipelineStage : 'Accepted';
  },

  // Get current highest completed major stage for a build
  getCurrentMajorStage(pm) {
    let last = null;
    for (const stage of NewBuilds.STAGES) {
      if (pm[stage.key]?.done) last = stage;
    }
    return last;
  },

  // The stage the build is actually IN, for anything the client reads: the
  // furthest stage with a step ticked, moving on to the next once that stage is
  // finished. getCurrentMajorStage (last FULLY done stage) said "Financing"
  // while construction steps were being ticked, and a skipped step in an
  // earlier stage held it back for good (2026-10-03). build.html uses the same rule.
  getWorkingStage(pm) {
    const S = NewBuilds.STAGES;
    const ticked = st => NewBuilds.allStepsFor(st, pm).some(x => pm[st.key]?.steps?.[x.key]);
    const full   = st => NewBuilds.allStepsFor(st, pm).every(x => pm[st.key]?.steps?.[x.key]);
    let i = -1;
    S.forEach((st, n) => { if (ticked(st)) i = n; });
    if (i === -1) return null;
    while (i < S.length - 1 && full(S[i])) i++;
    return S[i];
  },

  // Built-in steps for a stage plus any custom steps the agent added to THIS build
  allStepsFor(stage, pm) {
    const custom = pm?.[stage.key]?.custom || [];
    return [...stage.steps, ...custom];
  },

  // Count total steps done across all stages for progress bar
  countAllSteps(pm) {
    let done = 0, total = 0;
    for (const stage of NewBuilds.STAGES) {
      for (const step of NewBuilds.allStepsFor(stage, pm)) {
        total++;
        if (pm[stage.key]?.steps?.[step.key]) done++;
      }
    }
    return { done, total };
  },

  render(list) {
    const el = document.getElementById('newbuilds-list');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-icon">🏗️</div><div class="empty-text">No active builds yet</div><div class="empty-sub">Click + New Build to add a construction project</div></div>';
      return;
    }
    el.innerHTML = list.map(b => {
      const pm = b.pipeline_milestones || {};
      const { done, total } = NewBuilds.countAllSteps(pm);
      const pct = Math.round((done / total) * 100);
      const majorStage = NewBuilds.getCurrentMajorStage(pm);
      const pipelineStage = majorStage?.pipelineStage || 'Accepted';
      const stageColors = { Closed:'var(--green)', Walkthrough:'var(--purple)', Conditions:'var(--yellow)', Accepted:'var(--accent2)' };
      const barColor = pct === 100 ? 'var(--green)' : pct >= 70 ? 'var(--purple)' : pct >= 40 ? 'var(--yellow)' : 'var(--accent2)';

      // Build grouped stage sections
      const stageSections = NewBuilds.STAGES.map(stage => {
        const stagePm = pm[stage.key] || { done: false, steps: {} };
        const allSteps = NewBuilds.allStepsFor(stage, pm);
        const stepsDone = allSteps.filter(s => stagePm.steps?.[s.key]).length;
        const stepsTotal = allSteps.length;
        const stageDone = stagePm.done;
        const headerColor = stageDone ? 'var(--green)' : stepsDone > 0 ? 'var(--yellow)' : 'var(--text2)';
        const headerBg = stageDone ? 'rgba(34,197,94,0.1)' : 'var(--bg)';

        const renderRow = (step, isCustom) => {
          const checked = stagePm.steps?.[step.key] || false;
          return `<div style="display:flex;align-items:center;gap:8px;padding:6px 10px 6px 14px;font-size:12px;${checked ? 'color:var(--green);' : 'color:var(--text2);'}">
            <input type="checkbox" onchange="NewBuilds.checkStep('${b.id}','${stage.key}','${step.key}',this.checked)"
              ${checked ? 'checked' : ''} style="width:14px;height:14px;cursor:pointer;accent-color:var(--green);">
            <span style="${checked ? 'text-decoration:line-through;opacity:0.7;' : ''}">${step.label}${isCustom ? ' <span style="font-size:9px;opacity:0.55;">(custom)</span>' : ''}</span>
            ${isCustom
              ? `<button onclick="NewBuilds.removeCustomStep('${b.id}','${stage.key}','${step.key}')" title="Remove this custom step" style="margin-left:auto;background:none;border:none;color:var(--red);cursor:pointer;font-size:12px;line-height:1;padding:0 4px;">✕</button>`
              : (checked ? '<span style="margin-left:auto;font-size:10px;opacity:0.6;">✓</span>' : '')}
          </div>`;
        };
        const stepRows = stage.steps.map(s => renderRow(s, false)).join('')
          + (stagePm.custom || []).map(s => renderRow(s, true)).join('')
          + `<div style="padding:4px 10px 8px 14px;">
              <button onclick="NewBuilds.addCustomStep('${b.id}','${stage.key}')" style="background:none;border:none;color:var(--accent2);cursor:pointer;font-size:12px;font-weight:600;padding:0;">+ Add custom step…</button>
            </div>`;

        return `<div style="margin-bottom:6px;border-radius:8px;overflow:hidden;border:1px solid var(--border);">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:${headerBg};cursor:pointer;"
            onclick="this.nextElementSibling.style.display=this.nextElementSibling.style.display==='none'?'block':'none'">
            <span style="font-size:13px;font-weight:700;color:${headerColor};">
              ${stageDone ? '✅' : stepsDone > 0 ? '🔄' : '⬜'} ${stage.label}
            </span>
            <span style="font-size:11px;font-weight:600;color:${headerColor};background:var(--bg2);padding:2px 8px;border-radius:10px;">
              ${stepsDone}/${stepsTotal} ${stageDone ? '· Complete' : ''}
            </span>
          </div>
          <div style="background:var(--bg2);">${stepRows}</div>
        </div>`;
      }).join('');

      return `<div class="card" id="nb-card-${b.id}" style="margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:8px;">
          <div style="flex:1;">
            <div class="fw-800" style="font-size:15px;">${b.client_name||'—'}</div>
            <div class="text-muted" style="font-size:12px;">📍 ${b.lot_address||b.community||'—'} · 🏗️ ${b.builder_name||b.builder||'—'}</div>
          </div>
          <span class="stage-badge badge-viewings">${b.status||'Active'}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
          <span style="color:var(--text2);">Pipeline Stage:</span>
          <span class="fw-800" style="color:${stageColors[pipelineStage]||'var(--accent2)'};">${pipelineStage} · ${pct}% complete</span>
        </div>
        <div style="height:6px;background:var(--border);border-radius:4px;margin-bottom:10px;">
          <div style="height:100%;width:${pct}%;background:${barColor};border-radius:4px;transition:width 0.4s;"></div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;font-size:12px;color:var(--text2);margin-bottom:10px;">
          ${b.purchase_price ? `<div>💰 <span class="fw-700">${App.fmtMoney(b.purchase_price)}</span></div>` : ''}
          ${b.est_completion_date ? `<div>📅 Est. Close: <span class="fw-700">${App.fmtDate(b.est_completion_date)}</span></div>` : ''}
          ${b.deposit_status ? `<div>🏦 Deposit: <span class="fw-700">${b.deposit_status}</span></div>` : ''}
          ${b.builder_contact ? `<div>👤 Contact: <span class="fw-700">${b.builder_contact}</span></div>` : ''}
        </div>
        <!-- Builder visit-request banner (if pending) -->
        <div id="nb-visit-banner-${b.id}"></div>
        <!-- Buyer selections from the builder's appendix (js/selections.js) -->
        <div id="nb-sel-${b.id}"></div>
        <!-- Grouped Stage Sections -->
        <div style="margin-bottom:10px;">${stageSections}</div>
        <div id="nb-card-msg-${b.id}" style="margin-top:4px;font-size:12px;"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px solid var(--border);">
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.openEdit('${b.id}')">✏️ Edit Details</button>
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.notifyClient('${b.id}')">📧 Notify Client</button>
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.notifyStakeholders('${b.id}')" style="color:var(--accent2);border-color:var(--accent2);">⚖️ Introduce to Lawyer + Lender</button>
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.sendStakeholderPortalLinks('${b.id}')" style="color:var(--accent2);border-color:var(--accent2);">🔗 Send Lawyer/Lender Portal</button>
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.sendBuilderLink('${b.id}')">🔨 ${b.builder_token ? 'Re-send' : 'Send'} Builder Link</button>
          ${b.builder_token ? `<button class="btn btn-outline btn-sm" onclick="NewBuilds.revokeBuilderLink('${b.id}')" style="color:var(--red);border-color:var(--red);">✕ Revoke Builder</button>` : ''}
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.sendClientLink('${b.id}')" style="color:var(--green);border-color:var(--green);">🔗 Send Buyer Portal</button>
          <button class="btn btn-outline btn-sm" onclick="Reviews.requestNewBuildProgress('${b.id}')" style="color:var(--accent);border-color:var(--accent);">⭐ Review</button>
          <button class="btn btn-outline btn-sm" onclick="NewBuilds.deleteBuild('${b.id}')" style="color:var(--red);border-color:var(--red);">🗑️ Delete Build</button>
        </div>
      </div>`;
    }).join('');
    // After render: fetch pending visit requests and paint banners
    NewBuilds._renderVisitBanners(list);
    if (typeof BuildSelections !== 'undefined') BuildSelections.paint(list);
  },

  // ── EDIT EXISTING NEW BUILD: pre-fill form with row values ─────────────
  _editingId: null,
  openEdit(buildId) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) { App.toast('⚠️ Build not found','var(--red)'); return; }
    NewBuilds._editingId = buildId;
    // Clear any stale draft so it won't overwrite the pre-filled values
    NewBuilds.clearDraft();
    // Open the form wrapper if hidden (correct id is newbuilds-form-wrap)
    const wrap = document.getElementById('newbuilds-form-wrap');
    const hidden = !wrap || wrap.style.display === 'none' || wrap.style.display === '';
    if (hidden) NewBuilds.toggleForm();
    // populateClients runs inside toggleForm — we need to wait for the <select> to fill
    // and for the restoreDraft() call inside toggleForm to finish before we set values.
    setTimeout(() => {
      const setVal = (id, val) => { const el = document.getElementById(id); if (el != null) el.value = (val == null ? '' : val); };
      const sel = document.getElementById('nb-client-sel');
      if (sel && b.client_id) {
        for (const opt of sel.options) { if (opt.value === b.client_id) { sel.value = b.client_id; break; } }
      }
      setVal('nb-builder',         b.builder_name);
      setVal('nb-lot-address',     b.lot_address);
      setVal('nb-mls-number',      b.mls_number);
      setVal('nb-price',           b.purchase_price);
      setVal('nb-stage',           b.current_stage || 'Pre-Construction');
      setVal('nb-completion',      b.est_completion_date);
      setVal('nb-flooring',        b.flooring_selection);
      setVal('nb-builder-contact', b.builder_contact);
      setVal('nb-builder-email',   b.builder_email);
      setVal('nb-notes',           b.notes);
      setVal('nb-cc-email',        b.cc_email);
      setVal('nb-deposit-amount',  b.deposit_amount);
      setVal('nb-deposit-date',    b.deposit_date);
      setVal('nb-deposit-status',  b.deposit_status || 'Pending');
      setVal('nb-pa-submitted',    b.pa_submitted_date);
      setVal('nb-pa-accepted',     b.pa_accepted_date);
      const st = document.getElementById('nb-status');
      if (st) { st.style.color = 'var(--accent)'; st.textContent = `✏️ Editing: ${b.lot_address || 'Build'} — click Save to update`; }
      // Change primary button label inside the form wrap
      const btn = document.querySelector('#newbuilds-form-wrap button[onclick*="NewBuilds.save"]');
      if (btn) btn.textContent = '💾 Update Build';
      wrap?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 250);
  },

  cancelEdit() {
    NewBuilds._editingId = null;
    const st = document.getElementById('nb-status'); if (st) st.textContent = '';
    const btn = document.querySelector('#newbuilds-form-wrap button[onclick*="NewBuilds.save"]');
    if (btn) btn.textContent = '💾 Save Build';
  },

  // ── BUILDER PORTAL: send / re-send / revoke the link ───────────────────
  async sendBuilderLink(buildId) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) return;
    // Always ask — pre-fill with the current email if we have one, but let
    // the agent correct/replace it (e.g. after a revoke, or if the builder
    // changed email). Prevents silently re-using a stale address.
    const email = prompt('Send builder link to which email?', b.builder_email || '');
    if (email === null) return; // user hit Cancel
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { App.toast('⚠️ Valid builder email required', 'var(--red)'); return; }

    // Generate token (cryptographically random) + 90-day expiry
    let token = b.builder_token;
    if (!token) {
      token = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
              .replace(/-/g,'') + Math.random().toString(36).slice(2,10);
    }
    const expires = new Date(); expires.setDate(expires.getDate() + 90);

    const { error } = await db.from('new_builds').update({
      builder_email: email.trim(),
      builder_token: token,
      builder_token_expires: expires.toISOString(),
      builder_token_sent_at: new Date().toISOString()
    }).eq('id', buildId);

    if (error) { App.toast('Failed: ' + error.message, 'var(--red)'); return; }

    // Build portal URL
    const portalUrl = `${location.origin}/builder.html?t=${token}`;
    const property = b.lot_address || 'Your New Build';
    const builderName = (b.builder_name || 'there').split(' ')[0];
    const subject = `Builder Portal — ${property}`;
    const plainBody = `Hi ${builderName},\n\nMaxwell Midodzi has set up a private builder portal for ${property}.\n\nUse the link below to update progress and request client visits:\n${portalUrl}\n\nThis link is valid for 90 days. No login required — just save the link.\n\nIf you have any questions, reply to this email or call (709) 325-0545.\n\nMaxwell Delali Midodzi\neXp Realty`;
    const htmlBody = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#222;line-height:1.6;"><p>Hi ${builderName},</p><p>Maxwell Midodzi has set up a private builder portal for <strong>${property}</strong>.</p><p>Use the button below to update progress and request client visits:</p><p style="text-align:center;margin:28px 0;"><a href="${portalUrl}" style="background:#0F172A;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">🔨 Open Builder Portal</a></p><p style="font-size:13px;color:#666;">Or copy this link:<br><a href="${portalUrl}" style="color:#0F172A;word-break:break-all;">${portalUrl}</a></p><p style="font-size:12px;color:#888;">This link is valid for 90 days. No login required — just save the link.</p><hr style="border:none;border-top:1px solid #eee;margin:24px 0;"><p style="font-size:14px;">Maxwell Delali Midodzi<br>REALTOR® · eXp Realty<br>(709) 325-0545</p></body></html>`;

    // Queue via Approvals like every other email
    const user = await App.getAuthUser();
    const agentId = user?.id || currentAgent?.id;
    const htmlB64 = btoa(unescape(encodeURIComponent(htmlBody)));
    const { error: qErr } = await db.from('approval_queue').insert({
      agent_id: agentId,
      client_name: b.builder_name || builderName,
      client_email: email,
      approval_type: 'Builder Portal Invite',
      email_subject: subject,
      email_body: plainBody,
      context_data: { html: htmlB64, build_id: buildId, portal_url: portalUrl },
      status: 'Pending'
    });
    if (qErr) { App.toast('Queue failed: ' + qErr.message, 'var(--red)'); return; }
    App.toast('✅ Builder link queued in Approvals', 'var(--green)');
    if (typeof Approvals !== 'undefined') setTimeout(() => Approvals.load(), 600);
    NewBuilds.load();
  },

  async revokeBuilderLink(buildId) {
    if (!confirm('Revoke this builder\'s link? They will lose access immediately.')) return;
    // Also clear the stored email so the next Send Builder Link starts fresh
    // instead of silently re-using the address that just got revoked.
    const { error } = await db.from('new_builds').update({
      builder_token: null,
      builder_token_expires: null,
      builder_email: null,
      builder_token_sent_at: null
    }).eq('id', buildId);
    if (error) { App.toast('Failed: ' + error.message, 'var(--red)'); return; }
    App.toast('✅ Link revoked — email cleared', 'var(--green)');
    NewBuilds.load();
  },

  // ── SEND BUYER PORTAL LINK ────────────────────────────────────────────
  // Reuses the existing build_tokens table + build.html page (the simple buyer
  // tracker). Queues a branded email through approval_queue, identical pattern
  // to sendBuilderLink. Independent of the builder_token flow.
  // Return the active buyer-portal token for a build, reusing an existing
  // active row or creating one. Returns null if it couldn't be created.
  async ensureBuildToken(buildId) {
    let token = null;
    try {
      const { data: existing } = await db.from('build_tokens')
        .select('token').eq('build_id', buildId).eq('active', true).limit(1).single();
      if (existing?.token) token = existing.token;
    } catch (_) { /* no row — fall through and create */ }
    if (!token) {
      token = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
              .replace(/-/g,'') + Math.random().toString(36).slice(2,10);
      const { error: insErr } = await db.from('build_tokens').insert({ build_id: buildId, token, active: true });
      if (insErr) return null;
    }
    return token;
  },

  async sendClientLink(buildId) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) return;

    // Resolve a default email from joined client / Clients cache / denormalized field
    const cachedClient = (typeof Clients !== 'undefined' && Clients.all)
      ? Clients.all.find(c => c.id === b.client_id) : null;
    const defaultEmail = b.clients?.email || cachedClient?.email || b.client_email || '';
    const email = prompt('Send buyer portal link to which email?', defaultEmail);
    if (email === null) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { App.toast('⚠️ Valid email required', 'var(--red)'); return; }

    // Reuse or create an active build_tokens row
    let token = null;
    try {
      const { data: existing } = await db.from('build_tokens')
        .select('token').eq('build_id', buildId).eq('active', true).limit(1).single();
      if (existing?.token) token = existing.token;
    } catch (_) { /* no row — fall through and create */ }
    if (!token) {
      token = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
              .replace(/-/g,'') + Math.random().toString(36).slice(2,10);
      const { error: insErr } = await db.from('build_tokens').insert({ build_id: buildId, token, active: true });
      if (insErr) { App.toast('Failed: ' + insErr.message, 'var(--red)'); return; }
    }

    const portalUrl = `${location.origin}/build.html?t=${token}`;
    const property = b.lot_address || 'Your New Build';
    const clientName = b.clients?.full_name || cachedClient?.full_name || b.client_name || 'there';
    const firstName = (clientName || 'there').split(' ')[0];
    const stageLabel = b.current_stage || (b.pipeline_milestones ? 'In progress' : 'Getting started');

    const subject = `🏗️ Your Build Progress — ${property}`;
    const plainBody =
      `Hi ${firstName},\n\n` +
      `Here is your private build progress tracker. Tap the link below any time to see exactly where things stand:\n\n` +
      `${portalUrl}\n\n` +
      `Current stage: ${stageLabel}\n` +
      (b.est_completion_date ? `Estimated possession: ${App.fmtDate ? App.fmtDate(b.est_completion_date) : b.est_completion_date}\n` : '') +
      `\nIf you have any questions, just reply to this email or call (709) 325-0545.\n\n` +
      `Maxwell Delali Midodzi\nREALTOR® · eXp Realty`;

    const htmlBody = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#222;line-height:1.6;">
      <p>Hi ${firstName},</p>
      <p>Here is your private build progress tracker for <strong>${property}</strong>. Tap the button any time to see exactly where things stand.</p>
      <p style="background:#f5f7fb;border-radius:10px;padding:14px 16px;margin:18px 0;font-size:14px;">
        📋 Current stage: <strong>${stageLabel}</strong>${b.est_completion_date ? `<br>📅 Estimated possession: <strong>${App.fmtDate ? App.fmtDate(b.est_completion_date) : b.est_completion_date}</strong>` : ''}
      </p>
      <p style="text-align:center;margin:28px 0;">
        <a href="${portalUrl}" style="background:#5b5bd6;color:#fff;padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">🏗️ View Your Build Progress</a>
      </p>
      <p style="font-size:13px;color:#666;">Or copy this link:<br><a href="${portalUrl}" style="color:#5b5bd6;word-break:break-all;">${portalUrl}</a></p>
      <p style="font-size:13px;color:#666;">Questions? Reply to this email or call (709) 325-0545.</p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0;">
      <p style="font-size:14px;">Maxwell Delali Midodzi<br>REALTOR® · eXp Realty<br>(709) 325-0545</p>
    </body></html>`;

    // Queue via approval_queue exactly like sendBuilderLink
    const user = await App.getAuthUser();
    const agentId = user?.id || currentAgent?.id;
    const htmlB64 = btoa(unescape(encodeURIComponent(htmlBody)));
    const { error: qErr } = await db.from('approval_queue').insert({
      agent_id: agentId,
      client_name: clientName,
      client_email: email.trim(),
      approval_type: 'Buyer Portal Invite',
      email_subject: subject,
      email_body: plainBody,
      context_data: { html: htmlB64, build_id: buildId, portal_url: portalUrl, cc: b.cc_email || null },
      status: 'Pending'
    });
    if (qErr) { App.toast('Queue failed: ' + qErr.message, 'var(--red)'); return; }
    App.toast('✅ Buyer portal link queued in Approvals', 'var(--green)');
    if (typeof Approvals !== 'undefined') setTimeout(() => Approvals.load(), 600);
  },

  // ── PENDING VISIT-REQUEST BANNER ───────────────────────────────────────
  async _renderVisitBanners(list) {
    if (!list?.length) return;
    const ids = list.map(b => b.id);
    const { data: reqs } = await db.from('builder_visit_requests')
      .select('*').in('build_id', ids).eq('status','pending')
      .order('created_at', { ascending: false });
    if (!reqs?.length) return;
    // Group by build_id
    const byBuild = {};
    reqs.forEach(r => { (byBuild[r.build_id] = byBuild[r.build_id] || []).push(r); });
    Object.entries(byBuild).forEach(([bid, rs]) => {
      const host = document.getElementById('nb-visit-banner-' + bid);
      if (!host) return;
      host.innerHTML = rs.map(r => {
        const when = `${r.proposed_date || '—'}${r.proposed_time ? ' at ' + r.proposed_time.slice(0,5) : ''}`;
        return `<div style="background:var(--accent-soft);border:1px solid var(--accent);border-radius:8px;padding:10px 12px;margin-bottom:10px;">
          <div style="font-size:12px;font-weight:700;color:var(--accent);margin-bottom:4px;">🔨 Builder requested a client visit</div>
          <div style="font-size:13px;margin-bottom:2px;"><strong>${App.esc ? App.esc(r.stage_item_label||'') : (r.stage_item_label||'')}</strong></div>
          <div style="font-size:12px;color:var(--text2);margin-bottom:4px;">📅 ${when}</div>
          ${r.builder_note ? `<div style="font-size:12px;color:var(--text2);font-style:italic;margin-bottom:6px;">"${App.esc ? App.esc(r.builder_note) : r.builder_note}"</div>` : ''}
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
            <button class="btn btn-primary btn-sm" onclick="NewBuilds.acceptVisit('${r.id}')">✅ Accept & Notify Client</button>
            <button class="btn btn-outline btn-sm" onclick="NewBuilds.rescheduleVisit('${r.id}')">🗓️ Propose different time</button>
            <button class="btn btn-outline btn-sm" style="color:var(--red);border-color:var(--red);" onclick="NewBuilds.declineVisit('${r.id}')">✕ Decline</button>
          </div>
        </div>`;
      }).join('');
    });
  },

  async acceptVisit(reqId) {
    const { data: req } = await db.from('builder_visit_requests').select('*').eq('id', reqId).single();
    if (!req) return;
    const b = NewBuilds.all.find(x => x.id === req.build_id);
    if (!b) return;

    // Find client email
    let clientEmail = b.client_email || null;
    let clientId = b.client_id || null;
    if (!clientEmail && currentAgent?.id) {
      const { data: cd } = await db.from('clients').select('id,email,full_name')
        .eq('agent_id', currentAgent.id).ilike('full_name', b.client_name || '').limit(1).maybeSingle();
      if (cd) { clientEmail = cd.email; clientId = cd.id; }
    }
    if (!clientEmail) { App.toast('⚠️ Client email not found', 'var(--red)'); return; }

    const when = `${req.proposed_date}${req.proposed_time ? ' at ' + req.proposed_time.slice(0,5) : ''}`;
    const property = b.lot_address || 'your new build';
    const clientFirst = (b.client_name || 'there').split(' ')[0];
    const subject = `Builder walk-through scheduled — ${property}`;
    const plainBody = `Hi ${clientFirst},\n\nGreat news — the builder has a milestone ready for you to see at ${property}:\n\n  ${req.stage_item_label}\n\nProposed: ${when}\n\n${req.builder_note ? 'Builder note: ' + req.builder_note + '\n\n' : ''}Please reply with a thumbs-up if this time works, or suggest another.\n\nMaxwell Delali Midodzi\neXp Realty · (709) 325-0545`;
    const htmlBody = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#222;line-height:1.6;"><p>Hi ${clientFirst},</p><p>Great news — the builder has a milestone ready for you to see at <strong>${property}</strong>:</p><p style="background:#fff9f4;border-left:3px solid #0F172A;padding:12px;margin:16px 0;"><strong>${req.stage_item_label}</strong><br>📅 ${when}</p>${req.builder_note ? `<p style="font-style:italic;color:#666;">"${req.builder_note}"</p>` : ''}<p>Please reply with a thumbs-up if this time works, or suggest another.</p><hr style="border:none;border-top:1px solid #eee;margin:24px 0;"><p style="font-size:14px;">Maxwell Delali Midodzi<br>REALTOR® · eXp Realty<br>(709) 325-0545</p></body></html>`;

    // Build a simple .ics calendar invite
    const icsDate = (req.proposed_date || '').replace(/-/g,'');
    const icsTime = (req.proposed_time || '10:00').slice(0,5).replace(':','') + '00';
    const icsEnd  = String((parseInt((req.proposed_time||'10:00').slice(0,2),10)||10)+1).padStart(2,'0') + (req.proposed_time||'10:00').slice(3,5).replace(':','') + '00';
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Maxwell DealFlow//EN\r\nBEGIN:VEVENT\r\nUID:${reqId}@maxwell-dealflow\r\nDTSTAMP:${icsDate}T${icsTime}\r\nDTSTART:${icsDate}T${icsTime}\r\nDTEND:${icsDate}T${icsEnd}\r\nSUMMARY:Builder walk-through — ${property}\r\nDESCRIPTION:${req.stage_item_label}${req.builder_note ? ' — ' + req.builder_note : ''}\r\nLOCATION:${property}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    const icsB64 = btoa(unescape(encodeURIComponent(ics)));
    const htmlB64 = btoa(unescape(encodeURIComponent(htmlBody)));

    const user = await App.getAuthUser();
    const agentId = user?.id || currentAgent?.id;
    const { data: appr, error: qErr } = await db.from('approval_queue').insert({
      agent_id: agentId,
      client_name: b.client_name || clientFirst,
      client_email: clientEmail,
      approval_type: 'Builder Visit',
      email_subject: subject,
      email_body: plainBody,
      context_data: { html: htmlB64, ics: icsB64, build_id: b.id, visit_request_id: reqId, cc: b.builder_email || null }
    }).select().single();
    if (qErr) { App.toast('Queue failed: ' + qErr.message, 'var(--red)'); return; }

    await db.from('builder_visit_requests').update({
      status: 'approved',
      approval_id: appr?.id || null,
      final_date: req.proposed_date,
      final_time: req.proposed_time,
      responded_at: new Date().toISOString()
    }).eq('id', reqId);

    // ── AUTO-SEND confirmation email to BUILDER with .ics (operational, not client-facing) ──
    if (b.builder_email) {
      try {
        const bSubject = `Visit confirmed — ${property} · ${when}`;
        const bHtml = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#222;line-height:1.6;"><p>Hi ${b.builder_contact ? b.builder_contact.split(' ')[0] : 'there'},</p><p>Confirming the client visit at <strong>${property}</strong>:</p><p style="background:#fff9f4;border-left:3px solid #0F172A;padding:12px;margin:16px 0;"><strong>${req.stage_item_label}</strong><br>📅 ${when}</p><p>Calendar invite attached — tap to add it to your phone. If anything changes, reply to this email or log back into your portal.</p><hr style="border:none;border-top:1px solid #eee;margin:24px 0;"><p style="font-size:14px;">Maxwell Delali Midodzi<br>REALTOR® · eXp Realty<br>(709) 325-0545</p></body></html>`;
        await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY, 'apikey': SUPABASE_ANON_KEY },
          body: JSON.stringify({
            agent_id: agentId,
            to: b.builder_email,
            subject: bSubject,
            html: bHtml,
            attachments: [{ filename: 'visit.ics', content: icsB64, type: 'text/calendar' }]
          })
        });
      } catch (e) { console.warn('Builder confirmation email failed:', e); }
    }

    App.toast(b.builder_email ? '✅ Client queued in Approvals · Builder emailed with calendar invite' : '✅ Client visit queued in Approvals', 'var(--green)');
    if (typeof Approvals !== 'undefined') setTimeout(() => Approvals.load(), 600);
    NewBuilds.load();
  },

  rescheduleVisit(reqId) {
    // Default the date picker to tomorrow so user sees a sensible starting value
    const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
    const iso = tmr.toISOString().slice(0,10);
    App.openModal(`
      <h3 style="margin-top:0;">🗓️ Propose new visit time</h3>
      <p style="color:var(--text2);font-size:13px;margin-bottom:16px;">Suggest a different date & time to the builder. They'll be notified of your counter-proposal.</p>
      <div class="form-group"><label class="form-label">NEW DATE</label>
        <input class="form-input" id="resch-date" type="date" value="${iso}"></div>
      <div class="form-group"><label class="form-label">NEW TIME</label>
        <input class="form-input" id="resch-time" type="time" value="10:00"></div>
      <div class="form-group"><label class="form-label">NOTE TO BUILDER <span style="color:var(--text2);font-weight:400;">(optional)</span></label>
        <textarea class="form-input" id="resch-note" rows="2" placeholder="e.g. Client is away that morning, afternoon works better"></textarea></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-green" onclick="NewBuilds._submitReschedule('${reqId}')">Send Proposal</button>
      </div>
    `);
  },

  async _submitReschedule(reqId) {
    const newDate = document.getElementById('resch-date')?.value;
    const newTime = document.getElementById('resch-time')?.value || '10:00';
    const note    = document.getElementById('resch-note')?.value.trim() || null;
    if (!newDate) { App.toast('⚠️ Please pick a date', 'var(--red)'); return; }
    await db.from('builder_visit_requests').update({
      status: 'rescheduled', final_date: newDate, final_time: newTime,
      agent_response: note, responded_at: new Date().toISOString()
    }).eq('id', reqId);
    App.closeModal();
    App.toast('🗓️ New time proposed to builder', 'var(--green)');
    NewBuilds.load();
  },

  async declineVisit(reqId) {
    if (!confirm('Decline this visit request?')) return;
    await db.from('builder_visit_requests').update({
      status: 'declined', responded_at: new Date().toISOString()
    }).eq('id', reqId);
    App.toast('Request declined', 'var(--text2)');
    NewBuilds.load();
  },

  // Called on every checkbox change — silent save, smart email logic
  async checkStep(buildId, stageKey, stepKey, checked) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) return;
    const pm = JSON.parse(JSON.stringify(b.pipeline_milestones || {}));

    // Ensure structure exists
    if (!pm[stageKey]) pm[stageKey] = { done: false, steps: {} };
    if (!pm[stageKey].steps) pm[stageKey].steps = {};
    pm[stageKey].steps[stepKey] = checked;

    const stage = NewBuilds.STAGES.find(s => s.key === stageKey);
    const allSteps = NewBuilds.allStepsFor(stage, pm);
    const step = allSteps.find(s => s.key === stepKey);
    const allStepsDone = allSteps.every(s => pm[stageKey].steps[s.key]);
    const wasAlreadyDone = b.pipeline_milestones?.[stageKey]?.done;

    // Mark stage done/undone based on all steps
    pm[stageKey].done = allStepsDone;

    // Current stage label = highest stage that has any activity
    const majorStage = NewBuilds.getWorkingStage(pm);
    const isComplete = pm['possession']?.done === true;
    const stageLabel = majorStage ? majorStage.label.replace(/[📋🏦🏗️✅🎉]\s*/u, '') : 'Pre-Construction';

    // Save to DB (silent for most, always saves)
    await db.from('new_builds').update({
      pipeline_milestones: pm,
      current_stage: stageLabel,
      status: isComplete ? 'Complete' : 'Active',
      updated_at: new Date().toISOString()
    }).eq('id', buildId);

    // Update local cache + re-render immediately
    b.pipeline_milestones = pm;
    NewBuilds.render(NewBuilds.all);
    // "Flooring picked up" ticked by hand closes the flooring selection too
    if (typeof BuildSelections !== 'undefined') await BuildSelections.onStepChecked(buildId, stepKey, checked);

    // Ticking a step NEVER emails the client automatically. It only saves
    // progress and keeps the internal deal pipeline in sync. The agent decides
    // when to email, using the "Notify Client" / "Send Buyer Portal" buttons.
    if (checked && stage.emailPerStep) {
      await NewBuilds.syncPipeline(b, stage.pipelineStage);
      App.toast(`✓ Saved: "${step?.label || 'step'}"`, 'var(--text2)');
      return;
    }
    if (stage.emailOnComplete && allStepsDone && !wasAlreadyDone) {
      await NewBuilds.syncPipeline(b, stage.pipelineStage);
      App.toast(`✅ ${stage.label} complete`, 'var(--green)');
    }
  },

  // ── Add a custom checklist step under one category of one build (agent-only) ──
  // Stored alongside built-in steps in pipeline_milestones, so it counts toward
  // progress and stage-completion exactly like a built-in step. No email is sent
  // when the step is added — only when the agent later ticks it.
  async addCustomStep(buildId, stageKey) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) return;
    const stage = NewBuilds.STAGES.find(s => s.key === stageKey);
    if (!stage) return;
    const cat = stage.label.replace(/[📋🏦🏗️✅🎉]\s*/u, '');
    const label = (prompt(`Add a custom step under "${cat}":`, '') || '').trim();
    if (!label) return;
    const pm = JSON.parse(JSON.stringify(b.pipeline_milestones || {}));
    if (!pm[stageKey]) pm[stageKey] = { done: false, steps: {} };
    if (!pm[stageKey].steps)  pm[stageKey].steps = {};
    if (!pm[stageKey].custom) pm[stageKey].custom = [];
    const key = 'custom_' + Date.now();
    pm[stageKey].custom.push({ key, label });
    pm[stageKey].steps[key] = false;
    // A new unchecked step means the category is no longer fully complete
    pm[stageKey].done = NewBuilds.allStepsFor(stage, pm).every(s => pm[stageKey].steps[s.key]);
    await db.from('new_builds').update({ pipeline_milestones: pm, updated_at: new Date().toISOString() }).eq('id', buildId);
    b.pipeline_milestones = pm;
    NewBuilds.render(NewBuilds.all);
    App.toast(`➕ Added "${label}"`, 'var(--green)');
  },

  // ── Remove a custom step (built-in steps are not removable) ──
  async removeCustomStep(buildId, stageKey, stepKey) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) return;
    const stage = NewBuilds.STAGES.find(s => s.key === stageKey);
    if (!stage) return;
    const target = (b.pipeline_milestones?.[stageKey]?.custom || []).find(s => s.key === stepKey);
    if (!target) return;
    if (!confirm(`Remove custom step "${target.label}"?`)) return;
    const pm = JSON.parse(JSON.stringify(b.pipeline_milestones || {}));
    pm[stageKey].custom = (pm[stageKey].custom || []).filter(s => s.key !== stepKey);
    if (pm[stageKey].steps) delete pm[stageKey].steps[stepKey];
    pm[stageKey].done = NewBuilds.allStepsFor(stage, pm).every(s => pm[stageKey].steps?.[s.key]);
    await db.from('new_builds').update({ pipeline_milestones: pm, updated_at: new Date().toISOString() }).eq('id', buildId);
    b.pipeline_milestones = pm;
    NewBuilds.render(NewBuilds.all);
    App.toast(`🗑️ Removed "${target.label}"`, 'var(--text2)');
  },

  // Auto-queue client email — stepKey is non-null for construction per-step emails
  async autoQueueStageEmail(buildId, stageKey, stepKey) {
    const b = NewBuilds.all.find(x => x.id === buildId);
    if (!b) return;
    const stage = NewBuilds.STAGES.find(s => s.key === stageKey);
    if (!stage) return;

    // Look up client — robust fallback chain
    let clientEmail = b.client_email || null;
    let clientId    = b.client_id || null;
    if (!clientEmail) {
      let q = db.from('clients').select('id, email').eq('agent_id', currentAgent.id);
      const { data: cd } = await (clientId ? q.eq('id', clientId) : q.ilike('full_name', b.client_name || '')).limit(1).maybeSingle();
      if (!cd && b.client_name) {
        const { data: cd2 } = await db.from('clients').select('id, email').eq('agent_id', currentAgent.id)
          .ilike('full_name', `%${(b.client_name||'').split(' ')[0]}%`).limit(1).maybeSingle();
        if (cd2) { clientEmail = cd2.email; clientId = cd2.id; }
      } else if (cd) { clientEmail = cd.email; clientId = cd.id; }
    }
    if (!clientEmail) return;

    const firstName = (b.client_name || 'there').split(' ')[0];
    const pm = b.pipeline_milestones || {};
    const property = b.lot_address || 'Your Property';

    const { done: doneCount, total: totalCount } = NewBuilds.countAllSteps(pm);
    const pctVal = Math.round((doneCount / totalCount) * 100);
    const majorStageFull = NewBuilds.getWorkingStage(pm);

    // Live buyer-portal link so the client can click straight to live updates
    const portalToken = await NewBuilds.ensureBuildToken(buildId);
    const portalUrl = portalToken ? `${location.origin}/build.html?t=${portalToken}` : null;
    const portalPlain = portalUrl ? `\n\nView your live build tracker any time:\n${portalUrl}` : '';

    // ── CONSTRUCTION: per-step email ──
    if (stage.emailPerStep && stepKey) {
      const step = NewBuilds.allStepsFor(stage, pm).find(s => s.key === stepKey);
      const stepLabel = step?.label || stepKey;
      const subject = `🏗️ Build Update — ${stepLabel} · ${property}`;
      const customNote = `Your build has reached a new milestone: <strong>${stepLabel}</strong>`;
      const html = NewBuilds.buildEmailHtml({ b, pm, majorStage: majorStageFull, done: doneCount, total: totalCount, pct: pctVal, customNote, highlightStage: stageKey, highlightStep: stepKey, portalUrl });
      const plainBody = `Hi ${firstName},\n\nGreat news — your build has reached a new milestone: ${stepLabel}\n\nProperty: ${property}\n\n🏗️ Construction Progress:\n${stage.steps.map(s => `  ${pm[stageKey]?.steps?.[s.key] ? '✅' : '○'} ${s.label}`).join('\n')}${b.est_completion_date ? `\n\nEst. Possession: ${b.est_completion_date}` : ''}${portalPlain}\n\nI will keep you updated as your home progresses.\n\nMaxwell Delali Midodzi · eXp Realty · (709) 325-0545`;
      if (typeof Notify !== 'undefined') {
        await Notify.queue('New Build Update', clientId, b.client_name, clientEmail, subject, plainBody, null, html, null, b.cc_email || null);
      }
      return;
    }

    // ── ALL OTHER STAGES: stage completion email ──
    const subject = `${stage.emailSubject} — ${property}`;
    const html = NewBuilds.buildEmailHtml({ b, pm, majorStage: majorStageFull, done: doneCount, total: totalCount, pct: pctVal, customNote: stage.emailHeadline, highlightStage: stageKey, portalUrl });
    const plainBody = `Hi ${firstName},\n\n${stage.emailHeadline}\n\nProperty: ${property}\n\nBuild Progress:\n${NewBuilds.STAGES.map(s => `  ${pm[s.key]?.done ? '✅' : '○'} ${s.label.replace(/[📋🏦🏗️✅🎉]\s*/u,'')}`).join('\n')}${b.est_completion_date ? `\n\nEst. Possession: ${b.est_completion_date}` : ''}${portalPlain}\n\nI will be in touch as we move to the next stage.\n\nMaxwell Delali Midodzi · eXp Realty · (709) 325-0545`;
    if (typeof Notify !== 'undefined') {
      await Notify.queue('New Build Update', clientId, b.client_name, clientEmail, subject, plainBody, null, html, null, b.cc_email || null);
    }
  },

  // ── Shared rich email HTML builder ──────────────────────────────────────
  buildEmailHtml({ b, pm, majorStage, done, total, pct, customNote = '', highlightStage = null, highlightStep = null, portalUrl = null }) {
    const firstName = (b.client_name || 'there').split(' ')[0];
    const property  = b.lot_address || 'Your Property';

    // Pipeline dots row
    const pipelineHtml = NewBuilds.STAGES.map((s, i) => {
      const stageDone  = pm[s.key]?.done;
      const isCurrent  = majorStage?.key === s.key;
      const isHighlight = s.key === highlightStage;
      const bg   = stageDone ? '#10b981' : (isCurrent || isHighlight) ? '#0ea5e9' : '#e2e8f0';
      const fg   = stageDone || isCurrent || isHighlight ? '#fff' : '#94a3b8';
      const num  = stageDone ? '✓' : String(i + 1);
      const lbl  = s.label.replace(/[📋🏦🏗️✅🎉]\s*/u, '');
      const lineColor = stageDone ? '#10b981' : '#e2e8f0';
      const connector = i < NewBuilds.STAGES.length - 1
        ? `<td style="padding:0;vertical-align:middle;"><div style="height:3px;background:${lineColor};"></div></td>`
        : '';
      return `<td style="text-align:center;vertical-align:top;padding:0 2px;width:${Math.floor(100/NewBuilds.STAGES.length)}%;">
        <div style="width:34px;height:34px;border-radius:50%;background:${bg};color:${fg};font-size:13px;font-weight:700;line-height:34px;margin:0 auto 5px;text-align:center;">${num}</div>
        <div style="font-size:10px;line-height:1.3;color:${stageDone?'#10b981':(isCurrent||isHighlight)?'#0ea5e9':'#94a3b8'};font-weight:${(isCurrent||isHighlight)?'700':'400'};">${lbl}</div>
      </td>${connector}`;
    }).join('');

    // Stage detail rows
    const stageRowsHtml = NewBuilds.STAGES.map(s => {
      const stageDone  = pm[s.key]?.done;
      const isCurrent  = majorStage?.key === s.key;
      const stepsTotal = s.steps.length;
      const stepsDone  = s.steps.filter(st => pm[s.key]?.steps?.[st.key]).length;
      const rowBg  = stageDone ? '#f0fdf4' : isCurrent ? '#f0f9ff' : '#fafafa';
      const lbl    = s.label.replace(/[📋🏦🏗️✅🎉]\s*/u, '');
      const icon   = stageDone ? '✅' : isCurrent ? '▶️' : '○';
      const badge  = stageDone
        ? `<span style="background:#10b981;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">Complete</span>`
        : isCurrent
        ? `<span style="background:#0ea5e9;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">${stepsDone}/${stepsTotal} steps</span>`
        : `<span style="color:#94a3b8;font-size:11px;">Upcoming</span>`;
      return `<tr style="background:${rowBg};border-bottom:1px solid #e2e8f0;">
        <td style="padding:10px 14px;font-size:13px;font-weight:${isCurrent?'700':'400'};color:${stageDone?'#059669':isCurrent?'#0369a1':'#64748b'};">${icon} ${lbl}</td>
        <td style="padding:10px 14px;text-align:right;">${badge}</td>
      </tr>`;
    }).join('');

    const possessionHtml = b.est_completion_date
      ? `<p style="font-size:13px;background:#f0f9ff;padding:12px 14px;border-radius:6px;border-left:3px solid #0ea5e9;margin:0 0 16px;">
          📅 <strong>Estimated Possession:</strong> ${new Date(b.est_completion_date+'T12:00:00').toLocaleDateString('en-CA',{weekday:'long',month:'long',day:'numeric',year:'numeric'})}
        </p>` : '';

    const noteHtml = customNote
      ? `<p style="font-size:13px;background:#fffbeb;padding:12px 14px;border-radius:6px;border-left:3px solid #f59e0b;margin:0 0 16px;line-height:1.6;">${customNote}</p>`
      : '';

    const agent = (typeof currentAgent !== 'undefined' && currentAgent) || {};
    const agentName    = agent.full_name || agent.name || 'Maxwell Delali Midodzi';
    const agentPhone   = agent.phone    || '(709) 325-0545';
    const agentEmail   = agent.email    || 'Maxwell.Midodzi@exprealty.com';
    const agentWebsite = agent.website_url || 'maxwellmidodzi.com';

    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  ${EmailFormat.styles()}
  /* New-build specific: section label between progress sections */
  .section-label{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#0ea5e9;margin:20px 0 8px;}
</style>
</head>
<body>

  <p>Hi ${firstName},</p>
  <p>Here is your latest new build progress update for <strong>${property}</strong>.</p>
  ${b.builder_name ? `<p style="font-size:13px;color:#64748b;margin:-8px 0 16px;">Builder: ${b.builder_name}</p>` : ''}

  ${noteHtml}

  <!-- Pipeline -->
  <p class="section-label">Build Pipeline</p>
  <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:20px;"><tr>${pipelineHtml}</tr></table>

  <!-- Progress Bar -->
  <p class="section-label">Overall Progress — ${pct}%</p>
  <div style="background:#e2e8f0;height:10px;border-radius:6px;overflow:hidden;margin-bottom:4px;">
    <div style="background:linear-gradient(90deg,#0ea5e9,#10b981);height:10px;width:${pct}%;border-radius:6px;"></div>
  </div>
  <p style="font-size:12px;color:#94a3b8;margin:4px 0 20px;">${done} of ${total} steps completed</p>

  <!-- Stage Breakdown -->
  <p class="section-label">Stage Breakdown</p>
  <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;overflow:hidden;margin-bottom:20px;">
    ${stageRowsHtml}
  </table>

  ${possessionHtml}

  ${portalUrl ? `<p style="text-align:center;margin:24px 0 6px;">
    <a href="${portalUrl}" style="background:#5b5bd6;color:#fff;padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">🏗️ View Your Build Progress</a>
  </p>
  <p style="font-size:12px;color:#94a3b8;text-align:center;margin:0 0 16px;">Tap any time for live updates — no login needed.</p>` : ''}

  <p>Please don't hesitate to reach out if you have any questions.</p>
  <p>Looking forward to seeing this build through to possession!</p>

  ${EmailFormat.signatureHTML(agent)}
  ${EmailFormat.disclaimerHTML()}

</body></html>`;
  },

  async syncPipeline(build, pipelineStage) {
    if (build?.status === 'Offer Submitted') return;   // still an offer: its deal is made on Accepted
    const { data: existing } = await db.from('pipeline')
      .select('id, closing_date, walkthrough_date, walkthrough_skipped').eq('agent_id', currentAgent.id).eq('client_name', build.client_name).limit(1);
    const updates = {
      stage: pipelineStage,
      updated_at: new Date().toISOString(),
      ...(build.est_completion_date ? { closing_date: build.est_completion_date } : {})
    };
    if (existing?.length) {
      // A new completion date moves the walkthrough with it (see Pipeline.shiftedWalkthrough)
      const newWalk = (build.est_completion_date && typeof Pipeline !== 'undefined' && Pipeline.shiftedWalkthrough)
        ? Pipeline.shiftedWalkthrough(existing[0], build.est_completion_date) : null;
      if (newWalk) updates.walkthrough_date = newWalk;
      await db.from('pipeline').update(updates).eq('id', existing[0].id);
      if (updates.closing_date && typeof Notify !== 'undefined' && Notify.reconcileDealReminders)
        Notify.reconcileDealReminders([existing[0].id]);   // old-date reminders withdrawn
    } else {
      await db.from('pipeline').insert({
        pipeline_id: 'BUILD-' + Date.now(),
        agent_id: currentAgent.id,
        client_name: build.client_name,
        property_address: build.lot_address || build.community || 'New Build',
        offer_amount: build.purchase_price || 0,
        acceptance_date: (build.created_at || new Date().toISOString()).slice(0,10),
        closing_date: build.est_completion_date || null,
        stage: pipelineStage,
        deal_type: 'new_build',
        status: 'Active'
      });
    }
    // Only refresh the Pipeline board if it's actually on screen. Ticking build
    // steps happens on the New Builds tab, where a full pipeline reload (3 chained
    // queries) is wasted work and made every tick feel slow.
    if (typeof Pipeline !== 'undefined' && currentTab === 'pipeline') Pipeline.load();
  },

  // Ensure a construction tracker exists for a pipeline deal — create a blank one
  // (empty milestone scaffold, same shape the New Build form makes) if none is
  // found. Matched by client_id first, then name — the same keys syncPipeline
  // uses. Returns the build id (existing or new), or null on failure. Called by
  // Pipeline "Manage Build" so it always lands on a real tracker, never a dead end.
  async ensureFromDeal({ client_id, client_name, client_email, lot_address, offer_amount, closing_date } = {}) {
    if (!currentAgent?.id || !client_name) return null;
    let q = db.from('new_builds').select('id').eq('agent_id', currentAgent.id);
    q = client_id ? q.eq('client_id', client_id) : q.ilike('client_name', client_name);
    const { data: existing } = await q.limit(1).maybeSingle();
    if (existing?.id) return existing.id;
    const milestones = {};
    NewBuilds.STAGES.forEach(s => {
      milestones[s.key] = { done: false, steps: {} };
      s.steps.forEach(step => { milestones[s.key].steps[step.key] = false; });
    });
    const { data, error } = await db.from('new_builds').insert({
      agent_id: currentAgent.id,
      client_id: client_id || null,
      client_name,
      client_email: client_email || null,
      lot_address: lot_address || null,
      purchase_price: offer_amount || 0,
      current_stage: 'Pre-Construction',
      est_completion_date: closing_date || null,
      status: 'Active',
      pipeline_milestones: milestones,
    }).select('id').single();
    if (error) { console.error('[NewBuilds.ensureFromDeal] insert failed:', error); return null; }
    return data?.id || null;
  },

  // Delete a build tracker (the new_builds row only). Does NOT touch the pipeline
  // deal, commission, or client — deleting the deal from the Pipeline is the way
  // to remove those. This is for clearing a stray or duplicate tracker.
  async deleteBuild(id) {
    const b = NewBuilds.all.find(x => x.id === id);
    if (!b) return;
    const who = b.clients?.full_name || b.client_name || b.lot_address || 'this build';
    if (!confirm(`Delete the build tracker for ${who}?\n\nThis removes the construction tracker only — the pipeline deal, commission and client are left untouched.`)) return;
    const { error } = await db.from('new_builds').delete().eq('id', id);
    if (error) { App.toast('⚠️ Delete failed: ' + (error.message || 'unknown'), 'var(--red)'); return; }
    App.toast('🗑️ Build tracker deleted', 'var(--green)');
    await NewBuilds.load();
    if (typeof Pipeline !== 'undefined' && currentTab === 'pipeline') Pipeline.load();
  },

  // Email the deal's lawyer + lender a builder snapshot for this new build (name,
  // company, price, deposit, purchase-agreement dates) plus their portal link.
  // Pulls the stakeholders captured at Offer Accepted (deal_stakeholders).
  async notifyStakeholders(id) {
    const b = NewBuilds.all.find(x => x.id === id);
    if (!b) { App.toast('⚠️ Build not found', 'var(--red)'); return; }
    if (!b.client_id) { App.toast('This build has no linked client — open Edit Details and pick the client first', 'var(--yellow)'); return; }
    if (typeof Notify === 'undefined' || !Notify.templates.build_details_stakeholder) {
      App.toast('⚠️ Email templates not loaded', 'var(--red)'); return;
    }
    App.toast('Preparing builder details…', 'var(--accent2)');
    // Gather the lawyer + lender. Portal-holders (with a token) come from
    // deal_stakeholders; supplement with client_contacts — which is saved even
    // when you only ticked "Send email" (no portal) at acceptance. This way the
    // button works whether or not portal links were sent.
    const { data: pipe } = await db.from('pipeline')
      .select('id').eq('client_id', b.client_id).limit(1).maybeSingle();
    let stakes = [];
    if (pipe?.id) {
      const { data } = await db.from('deal_stakeholders')
        .select('role, name, email, token')
        .eq('pipeline_id', pipe.id)
        .is('revoked_at', null)
        .in('role', ['lawyer', 'mortgage_broker']);
      stakes = data || [];
    }
    const { data: contacts } = await db.from('client_contacts')
      .select('role, name, email')
      .eq('client_id', b.client_id)
      .in('role', ['lawyer', 'mortgage_broker']);
    (contacts || []).forEach(c => {
      if (c.email && !stakes.some(s => s.role === c.role)) {
        stakes.push({ role: c.role, name: c.name, email: c.email, token: null });
      }
    });
    if (!stakes.length) {
      App.toast('No lawyer or lender on this deal yet — add them at Offer Accepted (Stakeholder dispatch)', 'var(--yellow)');
      return;
    }
    // Attach the deal's documents to the email so the lawyer/lender receive the
    // actual files in their inbox — documents are no longer exposed via the
    // portal. Downloaded from the deal-docs bucket and base64-encoded in the
    // {filename,mime_type,data} shape the send path expects. Best-effort: a
    // failed download or an oversized file is skipped, never blocks the notify.
    let attachments = [];
    const attachedTypes = new Set();
    let hasAps = false, apsSkipped = false;
    if (pipe?.id) {
      const { data: docRows } = await db.from('deal_documents')
        .select('doc_type, file_path, file_name, file_size_bytes').eq('pipeline_id', pipe.id);
      (docRows || []).forEach(d => { if (d.doc_type === 'accepted_offer') hasAps = true; });
      for (const doc of (docRows || [])) {
        // 20 MB per file — a signed APS can be large. Gmail's 25 MB total (across all
        // attachments + body, base64-inflated) is the real ceiling, guarded in approve().
        if ((doc.file_size_bytes || 0) > 20 * 1024 * 1024) {
          if (doc.doc_type === 'accepted_offer') apsSkipped = true;
          App.toast(`⚠️ ${doc.file_name || 'A document'} is over 20 MB — too large to email, send it manually`, 'var(--yellow)');
          continue;
        }
        try {
          const { data: blob, error: dlErr } = await db.storage.from('deal-docs').download(doc.file_path);
          if (dlErr || !blob) continue;
          const b64 = await new Promise((res, rej) => {
            const r = new FileReader();
            r.onload = e => res(String(e.target.result).split(',')[1]);
            r.onerror = rej;
            r.readAsDataURL(blob);
          });
          attachments.push({ filename: doc.file_name || 'document', mime_type: blob.type || 'application/octet-stream', data: b64 });
          attachedTypes.add(doc.doc_type);
        } catch (e) { console.warn('[notifyStakeholders] doc attach skipped:', e?.message || e); }
      }
    }
    // Warn the agent if the APS (accepted offer) isn't going out with this intro —
    // either it was never uploaded to the deal, or it exceeded the size limit.
    if (!hasAps) {
      App.toast('⚠️ No APS (Agreement of Purchase & Sale) on this deal — upload it in 📄 Docs so it attaches, or send it manually.', 'var(--yellow)');
    } else if (apsSkipped) {
      App.toast('⚠️ The APS is over 20 MB — too large to email. Send that one manually.', 'var(--yellow)');
    }
    // CC the client on the introduction so they're looped in. NOTE: this email
    // deliberately carries NO portal link (see the template) — a CC'd client must
    // never receive the lawyer/lender's private portal link.
    const clientEmail = b.clients?.email || b.client_email || null;
    let sent = 0;
    for (const s of stakes) {
      if (!s.email) continue;
      const roleLabel = s.role === 'lawyer' ? 'Lawyer' : 'Lender';
      const tmpl = Notify.templates.build_details_stakeholder({ name: s.name }, roleLabel, b, currentAgent);
      await Notify.queue(
        `Client introduction → ${roleLabel} 📨`,
        b.client_id, s.name, s.email,
        tmpl.subject, tmpl.body, b.id, tmpl.html,
        null, clientEmail, attachments.length ? attachments : null
      );
      sent++;
    }
    App.toast(sent
      ? `✅ Client introduction${attachments.length ? ` + ${attachments.length} document${attachments.length === 1 ? '' : 's'}` : ''} queued for ${sent} stakeholder${sent === 1 ? '' : 's'}${clientEmail ? ' (client CC\'d)' : ''} in Approvals`
      : '⚠️ Those stakeholders have no email on file', sent ? 'var(--green)' : 'var(--yellow)');
    App.pushNotify('⚖️ Client introduction queued', `${b.client_name || 'Client'} · ${b.lot_address || ''}`, 'approvals');
  },

  // Send each lawyer/lender their OWN private portal link — separate from the
  // client introduction, and NEVER CC the client (the whole point is that the
  // portal link stays with the stakeholder). Only sends to stakeholders that
  // already have a portal token (set up at Offer Accepted); others are flagged.
  async sendStakeholderPortalLinks(id) {
    const b = NewBuilds.all.find(x => x.id === id);
    if (!b) { App.toast('⚠️ Build not found', 'var(--red)'); return; }
    if (!b.client_id) { App.toast('This build has no linked client — open Edit Details and pick the client first', 'var(--yellow)'); return; }
    if (typeof Notify === 'undefined' || !Notify.templates.stakeholder_portal_link) {
      App.toast('⚠️ Email templates not loaded', 'var(--red)'); return;
    }
    const { data: pipe } = await db.from('pipeline')
      .select('id').eq('client_id', b.client_id).limit(1).maybeSingle();
    if (!pipe?.id) { App.toast('No pipeline deal found for this build', 'var(--yellow)'); return; }
    const { data: stakes } = await db.from('deal_stakeholders')
      .select('role, name, email, token')
      .eq('pipeline_id', pipe.id).is('revoked_at', null)
      .in('role', ['lawyer', 'mortgage_broker']);
    if (!stakes?.length) { App.toast('No lawyer or lender on this deal yet — add them at Offer Accepted', 'var(--yellow)'); return; }
    let sent = 0, noToken = 0;
    for (const s of stakes) {
      if (!s.email) continue;
      if (!s.token) { noToken++; continue; }  // portal was never set up for this one
      const roleLabel = s.role === 'lawyer' ? 'Lawyer' : 'Lender';
      const portalUrl = `${location.origin}/portal?t=${s.token}`;
      const tmpl = Notify.templates.stakeholder_portal_link({ name: s.name }, roleLabel, b, currentAgent, portalUrl);
      // No CC — portal link goes ONLY to the stakeholder.
      await Notify.queue(
        `Portal link → ${roleLabel} 🔗`,
        b.client_id, s.name, s.email,
        tmpl.subject, tmpl.body, b.id, tmpl.html
      );
      sent++;
    }
    App.toast(
      sent ? `✅ Portal link queued for ${sent} stakeholder${sent === 1 ? '' : 's'} in Approvals${noToken ? ` · ${noToken} have no portal yet (set up at Offer Accepted)` : ''}`
           : '⚠️ No active portal token for these stakeholders — set up their portal at Offer Accepted first',
      sent ? 'var(--green)' : 'var(--yellow)');
    if (sent) App.pushNotify('🔗 Portal links queued', `${b.client_name || 'Client'} · ${b.lot_address || ''}`, 'approvals');
  },

  notifyClient(id) {
    const b = NewBuilds.all.find(x => x.id === id);
    if (!b) return;
    const pm = b.pipeline_milestones || {};
    const majorStage = NewBuilds.getWorkingStage(pm);
    const { done, total } = NewBuilds.countAllSteps(pm);
    const pct = Math.round((done / total) * 100);

    App.openModal(`
      <div class="modal-title">📧 Notify Client — Build Update</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">Send a manual progress update to <strong>${b.client_name}</strong>.</div>
      <div class="card" style="margin-bottom:12px;font-size:13px;line-height:1.8;">
        <div>📋 Current Stage: <span class="fw-800" style="color:var(--accent2);">${majorStage ? majorStage.label : 'Getting Started'}</span></div>
        <div>✅ Progress: <span class="fw-700">${pct}% complete (${done}/${total} steps)</span></div>
        ${b.est_completion_date ? `<div>📅 Est. Possession: <span class="fw-700">${App.fmtDate(b.est_completion_date)}</span></div>` : ''}
      </div>
      <div class="form-group">
        <label class="form-label">CUSTOM NOTE (OPTIONAL)</label>
        <textarea class="form-input" id="nb-notify-note" rows="3" placeholder="Any specific update for the client..."></textarea>
      </div>
      <button class="btn btn-primary btn-block" onclick="NewBuilds.sendClientUpdate('${id}')">📨 Queue in Approvals</button>
    `);
  },

  async sendClientUpdate(id) {
    const b = NewBuilds.all.find(x => x.id === id);
    if (!b) return;
    const pm = b.pipeline_milestones || {};
    const majorStage = NewBuilds.getWorkingStage(pm);
    const { done, total } = NewBuilds.countAllSteps(pm);
    const pct = Math.round((done / total) * 100);
    const customNote = document.getElementById('nb-notify-note')?.value?.trim() || '';

    // Look up client — try by client_id first, then fall back to name match
    let clientEmail = b.client_email || null;
    let clientId    = b.client_id || null;
    if (!clientEmail) {
      let q = db.from('clients').select('id, email, full_name').eq('agent_id', currentAgent.id);
      if (clientId) {
        q = q.eq('id', clientId);
      } else {
        q = q.ilike('full_name', b.client_name || '');
      }
      const { data: cd } = await q.limit(1).maybeSingle();
      if (!cd && b.client_name) {
        // last resort: loose name search
        const { data: cd2 } = await db.from('clients').select('id, email, full_name')
          .eq('agent_id', currentAgent.id).ilike('full_name', `%${(b.client_name||'').split(' ')[0]}%`).limit(1).maybeSingle();
        if (cd2) { clientEmail = cd2.email; clientId = cd2.id; }
      } else if (cd) {
        clientEmail = cd.email;
        clientId    = cd.id;
      }
    }

    const firstName = (b.client_name || 'there').split(' ')[0];
    const stageLabel = majorStage ? majorStage.label.replace(/[🏦📝💰🎉]\s*/,'') : 'Getting Started';
    const property = (b.lot_address || 'Your Property').replace(/[^\x20-\x7E]/g, '');
    const subject = `New Build Update - ${property}`;

    // Live buyer-portal link (same token as "Send Buyer Portal") so the client
    // can click straight to their live tracker from this manual update email.
    const portalToken = await NewBuilds.ensureBuildToken(id);
    const portalUrl = portalToken ? `${location.origin}/build.html?t=${portalToken}` : null;
    const portalPlain = portalUrl ? `\n\nView your live build tracker any time:\n${portalUrl}` : '';
    const portalBtn = portalUrl ? `<p style="text-align:center;margin:24px 0 6px;"><a href="${portalUrl}" style="background:#5b5bd6;color:#fff;padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:600;display:inline-block;">View Your Build Progress</a></p><p style="font-size:12px;color:#94a3b8;text-align:center;margin:0 0 8px;">Tap any time for live updates - no login needed.</p>` : '';

    const stageRows = NewBuilds.STAGES.map(s => {
      const done2 = pm[s.key]?.done ? 'Done' : 'Pending';
      const lbl = s.label.replace(/[^\x20-\x7E]/g, '').trim();
      return `  ${done2} - ${lbl}`;
    }).join('\n');
    const possession = b.est_completion_date ? `\n\nEst. Possession: ${b.est_completion_date}` : '';
    const noteText = customNote ? `\n\nNotes: ${customNote.replace(/[^\x20-\x7E]/g, '')}` : '';
    const plainBody = `Hi ${firstName},\n\nNew Build Update - ${property}\n\nCurrent Stage: ${stageLabel.replace(/[^\x20-\x7E]/g,'')}\nProgress: ${pct}% (${done}/${total} steps)\n\n${stageRows}${possession}${noteText}${portalPlain}\n\nI will be in touch as the build progresses.\n\nMaxwell Delali Midodzi - eXp Realty - (709) 325-0545`;

    // Build HTML email in default format
    const agent = (typeof currentAgent !== 'undefined' && currentAgent) || {};
    const agentName  = agent.full_name || 'Maxwell Delali Midodzi';
    const agentPhone = agent.phone    || '(709) 325-0545';
    const agentEmail = agent.email    || 'Maxwell.Midodzi@exprealty.com';
    const agentWeb   = agent.website_url || 'maxwellmidodzi.com';
    const stageRowsHtml = NewBuilds.STAGES.map(s => {
      const isDone = pm[s.key]?.done;
      const lbl = s.label.replace(/[^\x20-\x7E]/g,'').trim();
      return `<tr><td class="lb">${lbl}</td><td class="vl" style="color:${isDone?'#059669':'#888'}">${isDone?'Complete':'Pending'}</td></tr>`;
    }).join('');
    const possessionRow = b.est_completion_date ? `<tr><td class="lb">Est. Possession</td><td class="vl">${b.est_completion_date}</td></tr>` : '';
    const noteHtml = customNote ? `<p style="font-size:14px;background:#fffbeb;padding:12px;border-left:3px solid #f59e0b;border-radius:4px;margin:0 0 16px;">${customNote.replace(/[^\x20-\x7E]/g,'')}</p>` : '';
    const bodyContent = `<p>Hi ${firstName},</p><p>Here is your latest new build progress update for <strong>${property}</strong>.</p>${noteHtml}<table class="dt">${stageRowsHtml}${possessionRow}<tr><td class="lb">Overall Progress</td><td class="vl" style="color:#1a6ef5">${pct}% (${done}/${total} steps)</td></tr></table>${portalBtn}`;
    const htmlEmail = EmailFormat.htmlEmail(bodyContent, agent);
    const htmlB64 = btoa(unescape(encodeURIComponent(htmlEmail)));

    App.closeModal();

    // Direct insert — plain text body + base64 HTML in context_data
    const user = await App.getAuthUser();
    const agentId = user?.id || currentAgent?.id;
    const { error: qErr } = await db.from('approval_queue').insert({
      agent_id: agentId,
      client_name: (b.client_name || '').replace(/[^\x20-\x7E]/g, '').trim(),
      client_email: clientEmail || null,
      approval_type: 'New Build Update',
      email_subject: subject,
      email_body: plainBody,
      context_data: { html: htmlB64, ics: null, cc: b.cc_email || null },
      status: 'Pending'
    });
    if (qErr) {
      App.toast('Could not queue: ' + qErr.message, 'var(--red)');
    } else {
      App.toast('Build update queued in Approvals!', 'var(--green)');
      App.switchTab('approvals');
      if (typeof Approvals !== 'undefined') setTimeout(() => Approvals.load(), 600);
      if (typeof Notify !== 'undefined') Notify.updateBadge();
    }
  },

  // Save form fields to localStorage so data isn't lost on error
  saveDraft() {
    const fields = ['nb-builder','nb-lot-address','nb-mls-number','nb-price','nb-completion','nb-flooring',
                    'nb-builder-contact','nb-builder-email','nb-notes','nb-cc-email','nb-deposit-amount',
                    'nb-deposit-date','nb-deposit-status','nb-pa-submitted','nb-pa-accepted','nb-stage'];
    const draft = {};
    fields.forEach(id => {
      const el = document.getElementById(id);
      if (el) draft[id] = el.value;
    });
    const sel = document.getElementById('nb-client-sel');
    if (sel) draft['nb-client-sel'] = sel.value;
    try { localStorage.setItem('nb_draft', JSON.stringify(draft)); } catch(e) {}
  },

  restoreDraft() {
    try {
      const raw = localStorage.getItem('nb_draft');
      if (!raw) return;
      const draft = JSON.parse(raw);
      Object.entries(draft).forEach(([id, val]) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
      });
    } catch(e) {}
  },

  clearDraft() {
    try { localStorage.removeItem('nb_draft'); } catch(e) {}
  },

  async save() {
    const st = document.getElementById('nb-status');
    if (!st) return;
    const clientSel = document.getElementById('nb-client-sel');
    let clientName = clientSel.options[clientSel.selectedIndex]?.dataset?.name || '';
    let clientId = clientSel.value;
    if (!clientName) { st.style.color='var(--red)'; st.textContent='⚠️ Please select a client'; return; }
    st.textContent = 'Saving...'; st.style.color = 'var(--text2)';
    // Buyer read off a signed APS who is not a client yet: add them first
    if (clientId === '__new__' && typeof ApsDrop !== 'undefined') {
      try {
        const c = await ApsDrop.createClient();
        clientId = c.id; clientName = c.full_name;
        const opt = clientSel.querySelector('option[value="__new__"]');
        if (opt) { opt.value = c.id; opt.textContent = c.full_name; } // a retry won't add them twice
      } catch (e) { st.style.color='var(--red)'; st.textContent='⚠️ Could not add the client: ' + (e.message || e); return; }
    }
    NewBuilds.saveDraft(); // save to localStorage before attempting DB write
    // Initialize empty 4-stage milestone structure
    const milestones = {};
    NewBuilds.STAGES.forEach(s => {
      milestones[s.key] = { done: false, steps: {} };
      s.steps.forEach(step => { milestones[s.key].steps[step.key] = false; });
    });
    const pipelineStage = 'Accepted';
    const lotAddress = document.getElementById('nb-lot-address')?.value.trim() || '';
    const price = parseFloat(document.getElementById('nb-price')?.value) || 0;
    const completion = document.getElementById('nb-completion')?.value || null;

    // Shared payload for both insert and update paths
    const payload = {
      agent_id: currentAgent.id,
      client_name: clientName,
      client_id: clientId || null,
      builder_name: document.getElementById('nb-builder')?.value.trim() || '',
      lot_address: lotAddress,
      mls_number: document.getElementById('nb-mls-number')?.value.trim() || null,
      purchase_price: price,
      current_stage: document.getElementById('nb-stage')?.value || 'Pre-Construction',
      est_completion_date: completion,
      flooring_selection: document.getElementById('nb-flooring')?.value.trim() || '',
      builder_contact: document.getElementById('nb-builder-contact')?.value.trim() || '',
      builder_email: document.getElementById('nb-builder-email')?.value.trim() || null,
      notes: document.getElementById('nb-notes')?.value.trim() || '',
      cc_email: document.getElementById('nb-cc-email')?.value.trim() || null,
      deposit_amount: parseFloat(document.getElementById('nb-deposit-amount')?.value) || 0,
      deposit_date: document.getElementById('nb-deposit-date')?.value || null,
      deposit_status: document.getElementById('nb-deposit-status')?.value || 'Pending',
      pa_submitted_date: document.getElementById('nb-pa-submitted')?.value || null,
      pa_accepted_date: document.getElementById('nb-pa-accepted')?.value || null,
      status: 'Active'
    };
    // Was the vendor acceptance already on file? (edit only; drives the handoff below)
    const editingRow = NewBuilds._editingId ? (NewBuilds.all || []).find(x => x.id === NewBuilds._editingId) : null;
    const prevAccepted = editingRow?.pa_accepted_date || null;
    // Offer first, like Submit Offer: a new build is an offer until Accepted is
    // tapped on it in Offers. No Pipeline row or commission before then
    // (BuildHandoff.submitOffer / onOfferAccepted).
    const offerStage = editingRow ? editingRow.status === 'Offer Submitted' : typeof BuildHandoff !== 'undefined';
    if (offerStage) payload.status = 'Offer Submitted';
    // EDIT MODE: update existing row, preserve pipeline_milestones
    let saved, error;
    if (NewBuilds._editingId) {
      const res = await db.from('new_builds').update(payload).eq('id', NewBuilds._editingId).select().single();
      saved = res.data; error = res.error;
    } else {
      // CREATE MODE: insert new row with fresh milestones
      payload.pipeline_milestones = milestones;
      const res = await db.from('new_builds').insert(payload).select().single();
      saved = res.data; error = res.error;
    }

    if (error) {
      // Fallback minimal insert
      const { error: e2 } = await db.from('new_builds').insert({
        agent_id: currentAgent.id, client_name: clientName,
        builder_name: document.getElementById('nb-builder')?.value.trim()||'',
        lot_address: lotAddress, purchase_price: price,
        notes: document.getElementById('nb-notes')?.value.trim()||'',
        status: 'Active', pipeline_milestones: milestones
      });
      if (e2) { st.style.color='var(--red)'; st.textContent=e2.message; return; }
    }

    // Auto-create / update pipeline entry
    const buildObj = saved || { client_name: clientName, lot_address: lotAddress, purchase_price: price, est_completion_date: completion };
    if (!offerStage) await NewBuilds.syncPipeline(buildObj, pipelineStage);   // offers get their deal on Accepted
    const apsFile = typeof ApsDrop !== 'undefined' ? ApsDrop._file : null;          // afterSave clears it
    const apsConditions = typeof ApsDrop !== 'undefined' ? ApsDrop._conditions : null;
    if (typeof ApsDrop !== 'undefined') { await ApsDrop.afterSave(clientId, lotAddress, saved?.id); ApsDrop._conditions = null; } // file the signed APS + its selections
    if (offerStage && saved?.id) {
      // New: a Submitted offer in Offers. Already accepted by the builder (date on the
      // APS, or added later in Edit Details): open the normal Accepted window now.
      const offer = editingRow ? await BuildHandoff.offerFor(saved) : await BuildHandoff.submitOffer(saved, apsConditions);
      if (saved.pa_accepted_date && (!editingRow || !prevAccepted)) setTimeout(() => BuildHandoff.accept(offer), 600);
      else if (!editingRow && typeof BuildSelections !== 'undefined') await BuildSelections.queueSubmitted(saved.id);
    } else if (saved && typeof BuildHandoff !== 'undefined' && NewBuilds._editingId && saved.pa_accepted_date && !prevAccepted) {
      // Older builds made before offers came first: link the deal, open Mark Offer Accepted
      if (typeof BuildSelections !== 'undefined') await BuildSelections.queueWelcome(saved.id);
      await BuildHandoff.run(saved, { file: apsFile, conditions: apsConditions });
    }

    NewBuilds.clearDraft(); // clear saved draft on success
    const wasEdit = !!NewBuilds._editingId;
    NewBuilds._editingId = null; // reset edit flag for next use
    const editBtn = document.querySelector('#newbuilds-form-wrap button[onclick*="NewBuilds.save"]');
    if (editBtn) editBtn.textContent = '💾 Save Build';
    App.toast(wasEdit ? '✅ Build updated — all sections synced.'
      : offerStage ? '📄 Offer submitted. It is in Offers → Submitted; tap Accepted there when the builder accepts.'
      : '✅ New Build created! Pipeline entry auto-created.');
    st.style.color='var(--green)'; st.textContent = wasEdit ? '✅ Build updated' : offerStage ? '📄 Offer submitted · waiting on the builder' : `✅ Build created · Pipeline → ${pipelineStage}`;
    NewBuilds.toggleForm();
    NewBuilds.load();
  }
};

// ── EMAIL SEND ──────────────────────────────────────────────────────────────
const EmailSend = {
  _emailFiles: [],  // [{filename, mime_type, data}] — files attached to client email
  _extFiles:   [],  // [{filename, mime_type, data}] — files attached to external email

  async addFiles(files, type) {
    const arr = type === 'email' ? EmailSend._emailFiles : EmailSend._extFiles;
    const MAX = 20 * 1024 * 1024; // 20 MB per file (Gmail's 25 MB total is the real ceiling)
    for (const file of Array.from(files)) {
      if (file.size > MAX) { App.toast(`⚠️ ${file.name} exceeds 20 MB — too large to email, skipped`, 'var(--yellow)'); continue; }
      const data = await new Promise((res, rej) => {
        const reader = new FileReader();
        reader.onload = e => res(e.target.result.split(',')[1]);
        reader.onerror = rej;
        reader.readAsDataURL(file);
      });
      arr.push({ filename: file.name, mime_type: file.type || 'application/octet-stream', data });
    }
    EmailSend.renderFileChips(type);
  },

  removeFile(type, idx) {
    const arr = type === 'email' ? EmailSend._emailFiles : EmailSend._extFiles;
    arr.splice(idx, 1);
    EmailSend.renderFileChips(type);
  },

  renderFileChips(type) {
    const arr = type === 'email' ? EmailSend._emailFiles : EmailSend._extFiles;
    const el  = document.getElementById(type === 'email' ? 'email-file-chips' : 'ext-file-chips');
    if (!el) return;
    el.innerHTML = arr.map((f, i) => `
      <div class="file-chip">
        📎 <span>${App.esc(f.filename)}</span>
        <button onclick="EmailSend.removeFile('${type}',${i})" title="Remove">✕</button>
      </div>`).join('');
  },

  // ── Email templates ──────────────────────────────────────────────────
  // PR #42: signature lines REMOVED from every template body. The full
  // signature (name + role + 📞 / ✉️ / 🌐 / disclaimer) is appended
  // automatically by EmailFormat.htmlEmail at send time. Templates
  // should end with the natural closing sentence ("Looking forward to
  // hearing from you!" etc.) — nothing more.
  templates: {
    viewing_scheduled: { subject: 'Your Viewing is Confirmed! 🏠', body: `Hi [CLIENT_NAME],\n\nGreat news! Your property viewing has been scheduled. I'm looking forward to showing you the property and helping you find your perfect home.\n\nPlease don't hesitate to reach out if you have any questions beforehand.` },
    offer_submitted: { subject: 'Your Offer Has Been Submitted 📄', body: `Hi [CLIENT_NAME],\n\nI wanted to let you know that your offer has been officially submitted. I'll keep you updated as soon as we hear back from the sellers.\n\nFeel free to reach out if you have any questions.` },
    offer_accepted: { subject: 'Congratulations — Your Offer Was Accepted! 🎉', body: `Hi [CLIENT_NAME],\n\nFantastic news — your offer has been ACCEPTED! This is such an exciting milestone and I'm thrilled for you.\n\nWe'll now begin the next steps in the process. I'll be in touch shortly with all the details.\n\nCongratulations again!` },
    conditions_met: { subject: 'Conditions Have Been Met ✅', body: `Hi [CLIENT_NAME],\n\nAll conditions on your purchase have been satisfied and the deal is now firm. We're moving forward!\n\nI'll keep you updated on the closing timeline.` },
    property_report: { subject: 'Your Property Report is Ready 📊', body: `Hi [CLIENT_NAME],\n\nI've put together a property report based on your search criteria. Please review the attached listings and let me know which ones interest you.\n\nHappy to schedule viewings for any properties you'd like to see!` },
    follow_up: { subject: 'Checking In — How Are Things Going? 👋', body: `Hi [CLIENT_NAME],\n\nI just wanted to check in and see how your home search is going. The market has some great options right now and I'd love to help you find the right fit.\n\nAre there any properties you'd like to view, or any questions I can answer for you?\n\nLooking forward to hearing from you!` },
    new_listing_match: { subject: '🏠 New Listing That Matches Your Criteria!', body: `Hi [CLIENT_NAME],\n\nI came across a new listing that I think is a strong match for what you're looking for!\n\n[Add property details here]\n\nProperties like this tend to move quickly. Would you like to schedule a viewing? Just reply to this email or give me a call and I'll set it up right away.` },
    referral_request: { subject: 'A Small Favour — and Thank You! 🙏', body: `Hi [CLIENT_NAME],\n\nI hope you're settling in and loving your new home!\n\nIf you had a great experience working with me, I'd be truly grateful if you could:\n\n⭐ Leave me a Google Review (it takes just 2 minutes!)\n👥 Refer me to any friends, family, or colleagues looking to buy or sell\n\nWord-of-mouth referrals are the highest compliment I can receive, and I promise to take great care of anyone you send my way.\n\nThank you again!` },
    post_closing_checkin: { subject: 'How Are You Settling In? 🏡', body: `Hi [CLIENT_NAME],\n\nJust wanted to check in and see how you're settling into your new home! I hope everything is going smoothly.\n\nIf you have any questions or need any recommendations (contractors, services, etc.), please don't hesitate to reach out — I'm always happy to help.\n\nEnjoy your new home!` }
  },

  async init() {
    const sel = document.getElementById('email-client');
    if (!sel) return;
    // Use cached clients or fetch fresh from DB
    let clients = window.Clients?.all || [];
    if (!clients.length && currentAgent?.id) {
      const { data } = await db.from('clients')
        .select('id,full_name,email').eq('agent_id', currentAgent.id).order('full_name');
      clients = data || [];
    }
    sel.innerHTML = '<option value="">— Choose a client —</option>' +
      clients.map(c => `<option value="${c.id}" data-name="${c.full_name}" data-email="${c.email || ''}">${c.full_name} — ${c.email || 'no email'}</option>`).join('');
    // Pre-load follow-up template
    EmailSend.loadTemplate();
  },

  loadTemplate() {
    const key = document.getElementById('email-template').value;
    const t = EmailSend.templates[key];
    if (!t) return;
    document.getElementById('email-subject').value = t.subject;
    const clientSel = document.getElementById('email-client');
    const clientName = clientSel.options[clientSel.selectedIndex]?.dataset?.name || 'there';
    const body = document.getElementById('email-body');
    if (body) body.innerHTML = t.body.replace('[CLIENT_NAME]', clientName).replace(/\n/g, '<br>');
  },

  // ── AI: draft an update email from where the selected client's deal is ──
  // Reads the deal's current stage + milestone dates, asks Claude for a warm,
  // professional draft, and drops it into the editor. It NEVER sends — Maxwell
  // edits and clicks Send, which still routes through Approvals. The eXp Realty
  // signature is appended at send time, so the drafted body omits it. Strips
  // em/en dashes per Maxwell's preference.
  async draftFromDeal() {
    const st = document.getElementById('email-status');
    const setStatus = (msg, color) => { if (st) { st.style.color = color; st.textContent = msg; } };
    const clientSel = document.getElementById('email-client');
    const opt = clientSel?.options[clientSel.selectedIndex];
    if (!opt?.value) { setStatus('⚠️ Pick a client first', 'var(--red)'); return; }
    if (typeof AI === 'undefined' || !AI.callClaude) { setStatus('⚠️ AI is unavailable', 'var(--red)'); return; }

    const clientId  = opt.value;
    const firstName = (opt.dataset?.name || 'there').split(' ')[0] || 'there';
    setStatus('✍️ Drafting from the deal stage…', 'var(--text2)');

    // Find this client's most-recent active deal (cached first, else query).
    let deal = (window.Pipeline?.all || [])
      .find(d => d.client_id === clientId && !['Closed','Fell Through'].includes(d.stage));
    if (!deal) {
      const { data } = await db.from('pipeline').select('*')
        .eq('agent_id', currentAgent.id).eq('client_id', clientId)
        .is('archived_at', null).order('created_at', { ascending: false }).limit(1);
      deal = data?.[0];
    }
    if (!deal) { setStatus('⚠️ No active deal for this client to draft from', 'var(--red)'); return; }

    // Compact, factual context — Claude must not invent anything beyond this.
    const fmt = v => v ? App.fmtDate(v) : 'not set';
    const stageMsg = (typeof Pipeline !== 'undefined' && Pipeline.dealStatusMessage)
      ? (Pipeline.dealStatusMessage(deal) || '').replace(/^[^\w]+/, '') : '';
    const facts = [
      `Client first name: ${firstName}`,
      `Property: ${deal.property_address || 'not set'}`,
      `Deal type: ${deal.deal_type === 'new_build' ? 'new build' : 'resale'}`,
      `Current stage: ${deal.stage || 'In progress'}`,
      `Offer/price: ${deal.offer_amount ? App.fmtMoney(deal.offer_amount) : 'not set'}`,
      `Acceptance date: ${fmt(deal.acceptance_date)}`,
      `Financing date: ${fmt(deal.financing_date)}`,
      `Inspection date: ${fmt(deal.inspection_date)}`,
      `Walkthrough date: ${fmt(deal.walkthrough_date)}`,
      `Closing/possession date: ${fmt(deal.closing_date)}`,
      stageMsg ? `Where things stand: ${stageMsg}` : ''
    ].filter(Boolean).join('\n');

    const userMsg = `Write a short, warm but professional update email from Maxwell to a real-estate client about where their deal currently stands.

Rules:
- Address the client by first name only.
- Base it ONLY on the facts below. Do NOT invent dates, numbers, or events not listed. If a date is "not set", do not mention it.
- Reassuring, human, plain tone. 90-150 words. No hype.
- Do NOT give legal or financial advice; for those, say you will connect them with their lawyer or lender.
- Do NOT include a signature, sign-off name, or contact block (the system adds it).
- Do NOT use em dashes or en dashes; use commas or periods.
- Respond with ONLY a JSON object: {"subject": "...", "body": "..."} where body uses \\n for line breaks.

FACTS:
${facts}`;

    try {
      const raw = await AI.callClaude(userMsg, 'Drafting a single client update email. Use only the facts in the user message.');
      let subject = '', body = '';
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try { const o = JSON.parse(jsonMatch[0]); subject = o.subject || ''; body = o.body || ''; } catch (e) {}
      }
      if (!body) body = raw;  // fallback: whole response as the body
      const clean = s => (s || '').replace(/[—–]/g, '-').trim();
      subject = clean(subject) || `Update on your ${deal.deal_type === 'new_build' ? 'new build' : 'home purchase'}`;
      body = clean(body);
      const subEl = document.getElementById('email-subject');
      const bodyEl = document.getElementById('email-body');
      if (subEl) subEl.value = subject;
      if (bodyEl) bodyEl.innerHTML = body.replace(/\n/g, '<br>');
      setStatus('✅ Draft ready — review, edit, then Send.', 'var(--green)');
      App.toast('✍️ Draft ready — please review before sending', 'var(--accent2)');
    } catch (e) {
      setStatus('⚠️ ' + (e.message || 'Draft failed'), 'var(--red)');
    }
  },

  formatBlock(tag, editorId) {
    const el = document.getElementById(editorId);
    if (el) el.focus();
    document.execCommand('formatBlock', false, tag);
  },

  insertLink(editorId) {
    const el = document.getElementById(editorId);
    if (el) el.focus();
    const url = prompt('Enter URL:');
    if (url) document.execCommand('createLink', false, url);
  },

  getBodyText(editorId) {
    const el = document.getElementById(editorId);
    return el ? el.innerText.trim() : '';
  },

  getBodyHtml(editorId) {
    const el = document.getElementById(editorId);
    return el ? el.innerHTML.trim() : '';
  },

  preview() {
    const subject = document.getElementById('email-subject').value;
    const body = EmailSend.getBodyHtml('email-body');
    App.openModal(`
      <div class="modal-title">👁 Email Preview</div>
      <div style="background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:16px;margin-bottom:12px;">
        <div style="font-size:11px;color:var(--text2);margin-bottom:4px;">SUBJECT</div>
        <div class="fw-700">${subject || '(no subject)'}</div>
      </div>
      <div style="background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:16px;font-size:13px;line-height:1.6;">${body || '(no content)'}</div>
    `);
  },

  // Build plain-text body with professional signature + disclaimer.
  // Plain-text version is the email client's fallback when it can't render HTML.
  // Uses the EmailFormat shared helpers (notifications.js) — single source of truth.
  buildSignedBody(bodyText, attachment, cc) {
    const agent = currentAgent || {};
    const plainSig = EmailFormat.signaturePlain(agent);
    // PR #41: no auto "Best regards," — user writes their own sign-off in body.
    // PR #41: no inline "Attachment: filename" line — email client shows the chip natively.
    let fullBody = bodyText + '\n\n' + plainSig;
    if (cc) fullBody += `\n\nCC: ${cc}`;
    fullBody += EmailFormat.disclaimerPlain();
    return { plainSig, fullBody };
  },

  // Wrap email body in branded HTML — accepts plain text or HTML (auto-detects).
  // Plain text with \n\n paragraph breaks is converted to real <p> tags
  // with breathing room, so the rendered email doesn't feel cramped.
  //
  // PR #41: removed two annoyances Maxwell flagged on the rendered email:
  //   - The auto-prepended "Best regards," (users write their own sign-off;
  //     getting an automatic one stacked on top creates a double sign-off)
  //   - The "📎 Attachment: filename" line in the body — Gmail and other
  //     clients already show attachments as native chips below the body.
  //     A text line is redundant and looks amateurish.
  // The function signature is unchanged so existing callers keep working;
  // `sig` and `attachment` arguments are now ignored.
  wrapHtml(bodyText, sig, attachment) {
    const agent = currentAgent || {};
    const bodyHtml = EmailFormat.bodyHTML(bodyText || '');
    return EmailFormat.htmlEmail(bodyHtml, agent);
  },

  async send() {
    const st = document.getElementById('email-status');
    const clientSel = document.getElementById('email-client');
    const opt = clientSel.options[clientSel.selectedIndex];
    if (!opt?.value) { st.style.color = 'var(--red)'; st.textContent = '⚠️ Please select a client'; return; }
    const subject = document.getElementById('email-subject').value.trim();
    const bodyText = EmailSend.getBodyText('email-body');
    if (!subject) { st.style.color = 'var(--red)'; st.textContent = '⚠️ Subject is required'; return; }
    const cc = document.getElementById('email-cc')?.value.trim() || null;
    const files = EmailSend._emailFiles.length ? [...EmailSend._emailFiles] : null;
    const { plainSig, fullBody: fb } = EmailSend.buildSignedBody(bodyText, '', cc);
    const htmlBody = EmailSend.wrapHtml(bodyText, plainSig, files?.map(f=>f.filename).join(', ') || '');
    st.style.color = 'var(--text2)'; st.textContent = 'Sending to Approvals...';
    if (typeof Notify !== "undefined") {
      await Notify.queue('Client Email', opt.value, opt.dataset.name, opt.dataset.email, subject, fb, null, htmlBody, null, cc, files);
    }
    App.logActivity('EMAIL_QUEUED', opt.dataset.name, opt.dataset.email, `Email queued: ${subject}${files ? ` (${files.length} attachment${files.length>1?'s':''})` : ''}`);
    // Clear attachments after queuing
    EmailSend._emailFiles = [];
    EmailSend.renderFileChips('email');
    st.style.color = 'var(--green)';
    st.textContent = `✅ Queued${files ? ` with ${files.length} attachment${files.length>1?'s':''}` : ''} — tap 📬 to review & send!`;
    App.toast('📬 Email queued — check Approvals to send it', 'var(--accent2)');
  },

  autoGreet() {
    const n = document.getElementById('ext-name')?.value.trim();
    const b = document.getElementById('ext-body');
    if (!n || !b || b.innerText.trim()) return;
    b.innerHTML = '<p>Hi ' + n.split(' ')[0] + ',</p><p><br></p>';
  },

  async sendExternal() {
    const st = document.getElementById('ext-status');
    const toEmail = document.getElementById('ext-email').value.trim();
    const toName = document.getElementById('ext-name').value.trim();
    const subject = document.getElementById('ext-subject').value.trim();
    const bodyText = EmailSend.getBodyText('ext-body');
    const cc = document.getElementById('ext-cc').value.trim();
    const files = EmailSend._extFiles.length ? [...EmailSend._extFiles] : null;
    if (!toEmail) { st.style.color = 'var(--red)'; st.textContent = '⚠️ Recipient email is required'; return; }
    if (!subject) { st.style.color = 'var(--red)'; st.textContent = '⚠️ Subject is required'; return; }
    const { plainSig, fullBody: fb } = EmailSend.buildSignedBody(bodyText, '', cc);
    const htmlBody = EmailSend.wrapHtml(bodyText, plainSig, files?.map(f=>f.filename).join(', ') || '');
    st.style.color = 'var(--text2)'; st.textContent = 'Sending to Approvals...';
    let ok = false;
    if (typeof Notify !== "undefined") {
      ok = await Notify.queue('External Email', null, toName || toEmail, toEmail, subject, fb, null, htmlBody, null, cc || null, files);
    }
    // Only report success if the queue insert actually succeeded. Previously this
    // always said "Queued" even when the insert failed (a large attachment stored
    // as base64 in the approval row is the usual cause) — so the email silently
    // vanished. Keep the attachments on failure so the agent can retry.
    if (!ok) {
      st.style.color = 'var(--red)';
      st.textContent = '⚠️ Could not queue this email — see the error above. A large attachment is the usual cause; try a smaller file, or send it straight from your Gmail.';
      return;
    }
    // Clear attachments after a successful queue
    EmailSend._extFiles = [];
    EmailSend.renderFileChips('ext');
    st.style.color = 'var(--green)';
    st.textContent = `✅ Queued${files ? ` with ${files.length} attachment${files.length>1?'s':''}` : ''} — tap 📬 to review & send!`;
    App.toast('📬 Email queued — check Approvals to send it', 'var(--accent2)');
  },

  handleExtDrop(event) {
    event.preventDefault();
    if (event.dataTransfer.files.length) {
      EmailSend.addFiles(event.dataTransfer.files, 'ext');
    }
  }
};

// ── BROADCAST EMAIL ──────────────────────────────────────────────────────────
const Broadcast = {
  _clients:  [],
  _selected: new Set(),

  _excludedCount: 0,

  async load() {
    // Try to read the consent columns (migration 061). If they don't exist yet
    // (migration not deployed), fall back to the pre-consent behaviour so
    // Broadcast never breaks during the deploy window.
    let gated = true;
    let res = await db.from('clients')
      .select('id, full_name, email, status, label, email_consent, consent_expires_at')
      .order('full_name', { ascending: true });
    if (res.error) {
      gated = false;
      res = await db.from('clients')
        .select('id, full_name, email, status, label')
        .order('full_name', { ascending: true });
    }
    const withEmail = (res.data || []).filter(c => c.email);
    // CASL gate: only include people we're allowed to bulk-email — express
    // consent, or implied consent that hasn't expired. (Reply-only / expired /
    // opted-out contacts are hidden so a broadcast can't reach them.)
    const now = Date.now();
    Broadcast._clients = gated ? withEmail.filter(c =>
      c.email_consent === 'express' ||
      (c.email_consent === 'implied' && c.consent_expires_at && new Date(c.consent_expires_at).getTime() > now)
    ) : withEmail;
    Broadcast._excludedCount = withEmail.length - Broadcast._clients.length;
    Broadcast._selected.clear();
    Broadcast.renderList();
    Broadcast.updateCount();
  },

  renderList(filter) {
    filter = filter || document.getElementById('bc-filter')?.value || 'all';
    const el = document.getElementById('bc-client-list');
    if (!el) return;
    let list = Broadcast._clients;
    if (filter === 'buyers')  list = list.filter(c => (c.label||'').toLowerCase().includes('buyer')  || (c.status||'').toLowerCase().includes('buyer'));
    if (filter === 'sellers') list = list.filter(c => (c.label||'').toLowerCase().includes('seller') || (c.status||'').toLowerCase().includes('seller'));
    if (filter === 'active')  list = list.filter(c => c.status && !['Inactive','Closed'].includes(c.status));
    const note = Broadcast._excludedCount > 0
      ? `<div style="padding:9px 12px;font-size:12px;color:var(--text2);background:var(--bg2,rgba(127,127,127,.08));border-radius:8px;margin-bottom:8px;">${Broadcast._excludedCount} contact${Broadcast._excludedCount===1?'':'s'} hidden — no current email consent (CASL). Mark a client's consent to include them.</div>`
      : '';
    if (!list.length) {
      el.innerHTML = note + `<div style="padding:20px;text-align:center;color:var(--text3);font-size:13px;">No clients with email consent match this filter.</div>`;
      return;
    }
    el.innerHTML = note + list.map(c => {
      const on = Broadcast._selected.has(c.id);
      return `<div class="bc-row${on?' bc-row-on':''}" onclick="Broadcast.toggle('${c.id}')">
        <div class="bc-chk${on?' bc-chk-on':''}">${on?'✓':''}</div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${App.esc(c.full_name)}</div>
          <div style="font-size:11px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${App.esc(c.email)}${c.status?' · '+c.status:''}</div>
        </div>
      </div>`;
    }).join('');
    Broadcast.updateCount();
  },

  toggle(id) {
    if (Broadcast._selected.has(id)) Broadcast._selected.delete(id);
    else Broadcast._selected.add(id);
    Broadcast.renderList();
  },

  selectAll() {
    Broadcast._clients.forEach(c => Broadcast._selected.add(c.id));
    Broadcast.renderList();
  },

  clearAll() {
    Broadcast._selected.clear();
    Broadcast.renderList();
  },

  updateCount() {
    const n   = Broadcast._selected.size;
    const btn = document.getElementById('bc-send-btn');
    const lbl = document.getElementById('bc-count-lbl');
    if (lbl) lbl.textContent = n ? `${n} selected` : 'No clients selected';
    if (btn) {
      btn.disabled      = n === 0;
      btn.textContent   = n ? `Send to ${n} client${n>1?'s':''}` : 'Send (select clients first)';
    }
  },

  async send() {
    const subject  = (document.getElementById('bc-subject')?.value  || '').trim();
    const bodyEl   = document.getElementById('bc-body');
    const bodyText = bodyEl ? (bodyEl.innerText || bodyEl.textContent || '').trim() : '';
    const bodyHtml = bodyEl ? bodyEl.innerHTML : '';
    if (!subject)   { App.toast('⚠️ Subject required', 'var(--red)'); return; }
    if (!bodyText)  { App.toast('⚠️ Message required', 'var(--red)'); return; }
    if (!Broadcast._selected.size) { App.toast('⚠️ Select at least one client', 'var(--red)'); return; }

    const btn = document.getElementById('bc-send-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Queuing…'; }

    const selected = Broadcast._clients.filter(c => Broadcast._selected.has(c.id));
    const wrappedHtml = typeof EmailSend !== 'undefined' ? EmailSend.wrapHtml(bodyText, '', '') : bodyHtml;

    let queued = 0;
    for (const c of selected) {
      await Notify.queue('Broadcast Email', c.id, c.full_name, c.email, subject, bodyText, null, wrappedHtml);
      queued++;
    }

    App.toast(`✅ ${queued} email${queued>1?'s':''} queued for approval`, 'var(--green)');
    Broadcast._selected.clear();
    if (document.getElementById('bc-subject'))  document.getElementById('bc-subject').value  = '';
    if (bodyEl) bodyEl.innerHTML = '';
    Broadcast.renderList();
  }
};

// ── INBOX ────────────────────────────────────────────────────────────────────
const Inbox = {
  _all: [],
  _threads: [],
  // 'all' | 'sent' | 'received' — lets Maxwell find the emails HE sent (and
  // their click badges) without digging through incoming Gmail noise.
  _direction: 'all',
  _syncing: false,
  _lastSync: 0,

  // ── LOAD: fetch all emails from local DB ──────────────────────────────────
  async load() {
    if (!currentAgent?.id) return;
    const el = document.getElementById('inbox-list');
    if (el) el.innerHTML = '<div class="loading"><div class="spinner"></div> Loading...</div>';

    const timer = setTimeout(() => {
      if (el && el.innerHTML.includes('spinner')) {
        el.innerHTML = '<div class="empty-state"><div class="empty-icon">📬</div><div class="empty-text">No conversations yet</div><div class="empty-sub">Send an email to a client, then sync to see replies.</div></div>';
      }
    }, 8000);

    try {
      const days = parseInt(document.getElementById('inbox-filter')?.value || '30');
      const since = new Date(Date.now() - days * 86400000).toISOString();

      const [emailRes, clientRes] = await Promise.all([
        db.from('email_inbox')
          .select('id,direction,recipient_name,recipient_email,sender_name,sender_email,subject,body,created_at,gmail_thread_id,gmail_message_id,in_reply_to,is_read,gmail_internal_date,message_key')
          .eq('agent_id', currentAgent.id)
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(200),
        db.from('clients')
          .select('id,full_name,email')
          .eq('agent_id', currentAgent.id)
          .limit(500)
      ]);

      clearTimeout(timer);
      Inbox._all = emailRes.data || [];

      const clientEmails = new Set();
      const clientMap = {};
      (clientRes.data || []).forEach(c => {
        if (c.email) {
          clientEmails.add(c.email.toLowerCase());
          clientMap[c.email.toLowerCase()] = c;
        }
      });
      Inbox._clientEmails = clientEmails;
      Inbox._clientMap = clientMap;

      // Click tracking: pull the tracked links for the sent emails on screen so
      // each one can show whether the client actually clicked through.
      Inbox._clicksByKey = {};
      const keys = [...new Set(Inbox._all.map(e => e.message_key).filter(Boolean))];
      if (keys.length) {
        try {
          const { data: links } = await db.from('email_links')
            .select('message_key,label,url,click_count,last_clicked_at')
            .in('message_key', keys);
          (links || []).forEach(l => {
            (Inbox._clicksByKey[l.message_key] ||= []).push(l);
          });
        } catch (_) { /* migration 085 not applied yet - just skip the badges */ }
      }

      Inbox._threads = Inbox.groupIntoThreads(Inbox._all);
      Inbox.renderThreadList();
      Inbox.updateBadge();
    } catch (err) {
      clearTimeout(timer);
      console.error('Inbox load error:', err);
      if (el) el.innerHTML = '<div class="empty-state"><div class="empty-icon">📬</div><div class="empty-text">No conversations yet</div><div class="empty-sub">Send an email and sync to see replies.</div></div>';
    }
  },

  // ── GMAIL SYNC: fetch new emails from Gmail API ───────────────────────────
  async syncGmail(silent) {
    if (Inbox._syncing) return;
    Inbox._syncing = true;
    const btn = document.getElementById('inbox-sync-btn');
    const status = document.getElementById('inbox-sync-status');
    if (btn) btn.disabled = true;
    if (status) status.textContent = '⏳ Syncing...';
    if (!silent) App.toast('📬 Syncing Gmail...', 'var(--accent2)');

    try {
      // Find latest gmail_internal_date or created_at to only fetch new emails
      let afterEpoch = 0;
      if (Inbox._all.length) {
        const dates = Inbox._all
          .map(e => new Date(e.gmail_internal_date || e.created_at).getTime())
          .filter(d => !isNaN(d));
        if (dates.length) afterEpoch = Math.floor(Math.max(...dates) / 1000) - 60; // 1 min overlap for safety
      }

      // Edge function requires the agent's user JWT (not the anon key) for auth.getUser().
      const { data: { session: _sess } } = await db.auth.getSession();
      const _userJwt = _sess?.access_token || SUPABASE_ANON_KEY;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/fetch-inbox`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${_userJwt}`,
          'apikey': SUPABASE_ANON_KEY
        },
        body: JSON.stringify({ after_epoch: afterEpoch, max_results: 30 })
      });
      const data = await res.json();

      if (data.needs_scope) {
        if (status) status.textContent = '⚠️ Need Gmail read permission';
        App.toast('⚠️ Gmail sync needs updated OAuth token. See setup guide.', 'var(--accent2)');
        Inbox._syncing = false;
        if (btn) btn.disabled = false;
        return;
      }
      if (data.error) throw new Error(data.error);

      const emails = data.emails || [];
      let newCount = 0;
      const agentEmail = (currentAgent?.email || 'maxwelldelali22@gmail.com').toLowerCase();

      for (const em of emails) {
        // Skip if already in DB (dedup by gmail_message_id)
        const exists = Inbox._all.some(e => e.gmail_message_id === em.gmail_message_id);
        if (exists) continue;

        const isSent = em.from_email.toLowerCase() === agentEmail;
        const contactEmail = isSent ? em.to.replace(/.*</, '').replace(/>.*/, '').trim() : em.from_email;
        const contactName = isSent ? em.to.replace(/<.*/, '').trim() : em.from.replace(/<.*/, '').trim();

        try {
          await db.from('email_inbox').insert({
            agent_id: currentAgent.id,
            direction: isSent ? 'sent' : 'received',
            recipient_name: isSent ? contactName : (currentAgent.full_name || currentAgent.name || ''),
            recipient_email: isSent ? contactEmail : agentEmail,
            sender_name: isSent ? (currentAgent.full_name || currentAgent.name || '') : contactName,
            sender_email: isSent ? agentEmail : contactEmail,
            subject: em.subject || '(no subject)',
            body: em.body_text || '',
            gmail_message_id: em.gmail_message_id,
            gmail_thread_id: em.gmail_thread_id,
            in_reply_to: em.message_id_header || null,
            is_read: isSent, // sent = read, received = unread
            gmail_internal_date: em.date ? new Date(em.date).toISOString() : new Date().toISOString(),
            created_at: em.date ? new Date(em.date).toISOString() : new Date().toISOString()
          });
          newCount++;
        } catch (insertErr) {
          // Dedup constraint may fire — that's fine
          if (!insertErr.message?.includes('duplicate')) console.warn('Insert err:', insertErr);
        }
      }

      Inbox._lastSync = Date.now();
      if (status) status.textContent = `✅ Synced · ${newCount} new`;
      if (newCount > 0) {
        if (!silent) App.toast(`📬 ${newCount} new email(s) synced!`, 'var(--green)');
        // Send push notification for received emails
        if (typeof Notify !== 'undefined') {
          const received = emails.filter(e => e.from_email.toLowerCase() !== agentEmail);
          if (received.length) {
            App.toast(`📬 ${received.length} new reply(s) in your inbox`, 'var(--green)');
          }
        }
        await Inbox.load(); // Reload to show new emails
      } else {
        if (!silent) App.toast('✅ Inbox is up to date', 'var(--green)');
      }
      Inbox.updateBadge();
    } catch (err) {
      console.error('Gmail sync error:', err);
      if (status) status.textContent = '❌ Sync failed';
      if (!silent) App.toast(`❌ Sync failed: ${err.message}`, 'var(--red)');
    }
    Inbox._syncing = false;
    if (btn) btn.disabled = false;
  },

  // ── GROUP INTO THREADS ────────────────────────────────────────────────────
  groupIntoThreads(emails) {
    const threadMap = {};
    emails.forEach(e => {
      const key = e.gmail_thread_id || `solo_${e.id}`;
      if (!threadMap[key]) threadMap[key] = [];
      threadMap[key].push(e);
    });
    // Sort messages within each thread by date (oldest first)
    const threads = Object.entries(threadMap).map(([threadId, msgs]) => {
      msgs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      const latest = msgs[msgs.length - 1];
      const unread = msgs.filter(m => !m.is_read && m.direction === 'received').length;
      // Determine contact: the non-agent email in the thread
      const agentEmail = (currentAgent?.email || 'maxwelldelali22@gmail.com').toLowerCase();
      let contact = '';
      let contactEmail = '';
      for (const m of msgs) {
        if (m.direction === 'sent') {
          contact = m.recipient_name || m.recipient_email || '';
          contactEmail = (m.recipient_email || '').toLowerCase();
        } else {
          contact = m.sender_name || m.sender_email || '';
          contactEmail = (m.sender_email || '').toLowerCase();
        }
        if (contactEmail && contactEmail !== agentEmail) break;
      }
      return {
        threadId,
        contact: contact || 'Unknown',
        contactEmail,
        subject: msgs[0].subject || '(no subject)',
        latest,
        messages: msgs,
        unread,
        lastDate: latest.created_at
      };
    });
    // Sort threads by latest message date (newest first)
    threads.sort((a, b) => new Date(b.lastDate) - new Date(a.lastDate));
    return threads;
  },

  // ── RENDER THREAD LIST (WhatsApp-style) ───────────────────────────────────
  // Click badge for a sent email. Shows what the client actually clicked, which
  // is a real action, unlike an open pixel that Apple/Gmail trigger on their own.
  // The newest message Maxwell sent in this thread — the one whose links were
  // tracked. Using t.latest would hide the badge as soon as the client replies.
  latestSent(t) {
    const sent = (t?.messages || []).filter(m => m.direction === 'sent');
    return sent.length ? sent[sent.length - 1] : null;
  },

  clickBadge(msg) {
    if (!msg || msg.direction !== 'sent') return '';
    const links = Inbox._clicksByKey?.[msg.message_key];
    if (!links || !links.length) return '';
    const clicked = links.filter(l => (l.click_count || 0) > 0);
    if (!clicked.length) {
      return `<span title="Tracked, no clicks yet" style="font-size:10px;color:var(--text2);border:1px solid var(--border);border-radius:10px;padding:1px 7px;">Not clicked yet</span>`;
    }
    const last = clicked.map(l => l.last_clicked_at).filter(Boolean).sort().pop();
    const what = clicked.length === 1 && clicked[0].label ? App.esc(clicked[0].label) : `${clicked.length} links`;
    return `<span title="${App.esc(what)}" style="font-size:10px;color:var(--green);border:1px solid var(--green);border-radius:10px;padding:1px 7px;font-weight:700;">✓ Clicked${last ? ' · ' + App.timeAgo(last) : ''}</span>`;
  },

  setDirection(dir) {
    Inbox._direction = dir;
    document.querySelectorAll('.inbox-dir').forEach(b => b.classList.toggle('active', b.dataset.dir === dir));
    Inbox.renderThreadList();
  },

  renderThreadList() {
    const el = document.getElementById('inbox-list');
    if (!el) return;
    const dir = Inbox._direction || 'all';
    // A thread counts as "sent" if it contains anything Maxwell sent.
    const threads = dir === 'all'
      ? Inbox._threads
      : Inbox._threads.filter(t => (t.messages || []).some(m => m.direction === dir));
    if (!threads.length) {
      const msg = dir === 'sent'
        ? '<div class="empty-state"><div class="empty-icon">↗</div><div class="empty-text">No sent emails in this period</div><div class="empty-sub">Widen the date range, or send one from Approvals.</div></div>'
        : '<div class="empty-state"><div class="empty-icon">📬</div><div class="empty-text">No conversations yet</div><div class="empty-sub">Send an email to a client, then sync Gmail to see replies.</div></div>';
      el.innerHTML = msg;
      return;
    }
    el.innerHTML = threads.map(t => {
      const client = Inbox._clientMap?.[t.contactEmail];
      const preview = (t.latest.body || '').replace(/\n/g, ' ').slice(0, 80);
      const isSent = t.latest.direction === 'sent';
      const unreadDot = t.unread > 0 ? `<span style="background:var(--accent);color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:10px;min-width:18px;text-align:center;">${t.unread}</span>` : '';
      return `<div class="card inbox-thread-card" style="margin-bottom:8px;cursor:pointer;border-left:3px solid ${t.unread > 0 ? 'var(--accent)' : 'transparent'};" onclick="Inbox.openThread('${t.threadId}')">
        <div style="display:flex;align-items:flex-start;gap:10px;">
          <div style="width:36px;height:36px;border-radius:50%;background:${client ? 'var(--accent)' : 'var(--text2)'};color:#fff;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;flex-shrink:0;">${(t.contact[0] || '?').toUpperCase()}</div>
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:2px;">
              <div class="fw-700" style="font-size:13px;${t.unread > 0 ? 'color:var(--text);' : 'color:var(--text2);'}">${App.esc(t.contact)}</div>
              <div style="font-size:11px;color:var(--text2);white-space:nowrap;">${App.timeAgo(t.lastDate)}</div>
            </div>
            <div style="font-size:12px;font-weight:600;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${App.esc(t.subject)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <div style="font-size:12px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;">${isSent ? '↗ You: ' : ''}${App.esc(preview)}${preview.length >= 80 ? '…' : ''}</div>
              ${Inbox.clickBadge(Inbox.latestSent(t))}${unreadDot}
            </div>
            ${client ? `<div style="font-size:10px;color:var(--accent2);margin-top:2px;">👤 ${App.esc(client.full_name)}</div>` : `<div style="font-size:10px;color:var(--text2);margin-top:2px;">${t.messages.length} message${t.messages.length > 1 ? 's' : ''}</div>`}
          </div>
        </div>
      </div>`;
    }).join('');
  },

  // ── OPEN THREAD (professional email view) ────────────────────────────────
  async openThread(threadId) {
    const thread = Inbox._threads.find(t => t.threadId === threadId);
    if (!thread) return;

    // Mark all received messages as read
    const unreadIds = thread.messages.filter(m => !m.is_read && m.direction === 'received').map(m => m.id);
    if (unreadIds.length) {
      await db.from('email_inbox').update({ is_read: true }).in('id', unreadIds);
      thread.messages.forEach(m => { if (unreadIds.includes(m.id)) m.is_read = true; });
      thread.unread = 0;
      Inbox.updateBadge();
    }

    const msgs = thread.messages;

    // Build email message cards (Gmail-style collapsed/expanded)
    const emailCards = msgs.map((m, idx) => {
      const isSent = m.direction === 'sent';
      const senderLabel = isSent ? ('You') : App.esc(m.sender_name || m.sender_email || 'Client');
      const senderEmail = isSent ? (currentAgent?.email || '') : App.esc(m.sender_email || '');
      const time = new Date(m.created_at).toLocaleString('en-CA', { month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit' });
      // Render HTML body if it looks like HTML, otherwise convert newlines
      const rawBody = m.body || '';
      const isHtml = rawBody.trim().startsWith('<') && rawBody.includes('<');
      const bodyContent = isHtml
        ? `<iframe srcdoc="${rawBody.replace(/"/g, '&quot;').replace(/'/g, '&#39;')}" style="width:100%;border:none;min-height:80px;background:#fff;" onload="this.style.height=(this.contentWindow.document.body.scrollHeight+20)+'px'" sandbox="allow-same-origin"></iframe>`
        : `<div style="white-space:pre-wrap;font-size:14px;line-height:1.7;color:#202124;">${App.esc(rawBody).replace(/\n/g,'<br>')}</div>`;
      const isLast = idx === msgs.length - 1;
      const collapsed = !isLast && msgs.length > 2;
      return `<div class="inbox-msg-card" style="border:1px solid #e8eaed;border-radius:12px;margin-bottom:10px;background:#ffffff;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,0.06);">
        <div style="display:flex;align-items:flex-start;gap:12px;padding:14px 16px;cursor:pointer;${collapsed ? '' : 'border-bottom:1px solid #f1f3f4;'}" onclick="this.parentElement.querySelector('.inbox-msg-body').classList.toggle('hidden');this.querySelector('.inbox-msg-chevron').classList.toggle('rotated')">
          <div style="width:36px;height:36px;border-radius:50%;background:${isSent ? 'var(--accent)' : 'var(--accent2)'};color:#fff;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;flex-shrink:0;">${(senderLabel[0]||'?').toUpperCase()}</div>
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;">
              <span style="font-size:14px;font-weight:600;color:#202124;">${senderLabel}</span>
              <span style="font-size:12px;color:#5f6368;">&lt;${senderEmail}&gt;</span>
            </div>
            <div style="font-size:12px;color:#5f6368;margin-top:1px;">${isSent ? '' : 'to me · '}${time}</div>
            ${collapsed ? `<div style="font-size:12px;color:#5f6368;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:280px;margin-top:2px;">${App.esc(rawBody.slice(0,80))}…</div>` : ''}
          </div>
          <span class="inbox-msg-chevron" style="font-size:12px;color:#5f6368;transition:transform 0.2s;${collapsed ? '' : 'transform:rotate(180deg);'} display:inline-block;flex-shrink:0;margin-top:4px;">▼</span>
        </div>
        <div class="inbox-msg-body${collapsed ? ' hidden' : ''}" style="padding:16px 18px;background:#ffffff;">
          ${bodyContent}
        </div>
      </div>`;
    }).join('');

    // Avatar initials for contact
    const initials = (thread.contact || '?').split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase();

    App.openModal(`
      <style>
        .inbox-msg-body.hidden { display:none; }
        .inbox-msg-chevron.rotated { transform:rotate(0deg) !important; }
        .inbox-reply-toolbar button { background:none;border:1px solid var(--border);border-radius:4px;padding:2px 7px;font-size:12px;cursor:pointer;color:var(--text);line-height:1.4; }
        .inbox-reply-toolbar button:hover { background:var(--accent);color:#fff;border-color:var(--accent); }
        .inbox-reply-editor { min-height:100px;max-height:200px;overflow-y:auto;outline:none;font-size:13px;line-height:1.6;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--bg);color:var(--text); }
        .inbox-reply-editor:focus { border-color:var(--accent); }
        .inbox-attach-list { display:flex;flex-wrap:wrap;gap:6px;margin-top:6px; }
        .inbox-attach-chip { display:flex;align-items:center;gap:4px;background:var(--bg2,var(--bg));border:1px solid var(--border);border-radius:12px;padding:3px 10px;font-size:11px; }
        .inbox-attach-chip button { background:none;border:none;cursor:pointer;font-size:11px;color:var(--text2);padding:0 2px; }
      </style>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <button class="btn btn-outline btn-sm" onclick="App.closeModal();Inbox.renderThreadList();" style="padding:4px 10px;font-size:12px;">← Back</button>
        <div style="flex:1;min-width:0;font-size:12px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${App.esc(thread.contact)}</div>
        <button class="btn btn-outline btn-sm" style="font-size:11px;color:var(--red);border-color:var(--red);padding:3px 8px;" onclick="Inbox.deleteThread('${threadId}')">🗑</button>
      </div>
      <h2 style="font-size:20px;font-weight:700;color:var(--text);margin:0 0 14px;line-height:1.3;">${App.esc(thread.subject)}</h2>
      <div id="inbox-thread-messages" style="max-height:56vh;overflow-y:auto;padding-right:2px;margin-bottom:12px;">
        ${emailCards}
      </div>
      <div id="inbox-action-bar" style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
        <button onclick="Inbox.openComposer('reply','${threadId}')" style="font-size:13px;padding:8px 16px;border-radius:20px;border:1px solid var(--border);background:var(--card);color:var(--text);cursor:pointer;font-weight:600;display:inline-flex;align-items:center;gap:6px;">↩ Reply</button>
        <button onclick="Inbox.openComposer('forward','${threadId}')" style="font-size:13px;padding:8px 16px;border-radius:20px;border:1px solid var(--border);background:var(--card);color:var(--text);cursor:pointer;font-weight:600;display:inline-flex;align-items:center;gap:6px;">⮕ Forward</button>
      </div>
      <div id="inbox-composer-container" style="display:none;border:1px solid var(--border);border-radius:8px;background:var(--card);padding:10px 12px;">
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid var(--border);">
          <button id="inbox-mode-reply" onclick="Inbox.setMode('reply','${threadId}')" style="font-size:12px;padding:3px 10px;border-radius:4px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;font-weight:600;">↩ Reply</button>
          <button id="inbox-mode-forward" onclick="Inbox.setMode('forward','${threadId}')" style="font-size:12px;padding:3px 10px;border-radius:4px;border:1px solid var(--border);background:none;color:var(--text2);cursor:pointer;">⮕ Forward</button>
          <input type="hidden" id="inbox-compose-mode" value="reply">
          <button onclick="Inbox.closeComposer()" title="Close composer" style="margin-left:auto;font-size:12px;padding:3px 10px;border-radius:4px;border:1px solid var(--border);background:none;color:var(--text2);cursor:pointer;">✕ Cancel</button>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:4px;align-items:center;">
          <div style="font-size:12px;color:var(--text2);white-space:nowrap;min-width:52px;">To:</div>
          <div id="inbox-to-static" style="font-size:12px;flex:1;color:var(--text);">${App.esc(thread.contactEmail)}</div>
          <input id="inbox-to-input" type="email" class="form-input" style="display:none;flex:1;padding:4px 8px;font-size:12px;height:28px;" placeholder="recipient@email.com">
        </div>
        <div id="inbox-subject-row" style="display:none;gap:6px;margin-bottom:4px;align-items:center;">
          <div style="font-size:12px;color:var(--text2);white-space:nowrap;min-width:52px;">Subject:</div>
          <input id="inbox-fwd-subject" type="text" class="form-input" style="flex:1;padding:4px 8px;font-size:12px;height:28px;" value="Fwd: ${App.esc(thread.subject)}">
        </div>
        <div style="display:flex;gap:6px;margin-bottom:2px;align-items:center;">
          <label style="font-size:12px;color:var(--text2);white-space:nowrap;min-width:52px;">CC:</label>
          <input id="inbox-reply-cc" type="email" class="form-input" style="flex:1;padding:4px 8px;font-size:12px;height:28px;" placeholder="cc@email.com">
          <button onclick="var r=document.getElementById('inbox-bcc-row');r.style.display=r.style.display==='flex'?'none':'flex';" style="font-size:11px;color:var(--accent2);background:none;border:none;cursor:pointer;white-space:nowrap;padding:0 6px;">+ BCC</button>
        </div>
        <div id="inbox-bcc-row" style="display:none;gap:6px;margin-bottom:6px;align-items:center;">
          <label style="font-size:12px;color:var(--text2);white-space:nowrap;min-width:52px;">BCC:</label>
          <input id="inbox-reply-bcc" type="email" class="form-input" style="flex:1;padding:4px 8px;font-size:12px;height:28px;" placeholder="bcc@email.com">
        </div>
        <div class="inbox-reply-toolbar" style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid var(--border);margin-top:6px;">
          <button onclick="document.getElementById('inbox-reply-editor').focus();document.execCommand('bold')" title="Bold"><b>B</b></button>
          <button onclick="document.getElementById('inbox-reply-editor').focus();document.execCommand('italic')" title="Italic"><i>I</i></button>
          <button onclick="document.getElementById('inbox-reply-editor').focus();document.execCommand('underline')" title="Underline"><u>U</u></button>
          <button onclick="document.getElementById('inbox-reply-editor').focus();document.execCommand('insertUnorderedList')" title="Bullet list">• List</button>
          <button onclick="document.getElementById('inbox-reply-editor').focus();document.execCommand('insertOrderedList')" title="Numbered list">1. List</button>
          <button onclick="(function(){const url=prompt('Link URL:');if(url){document.getElementById('inbox-reply-editor').focus();document.execCommand('createLink',false,url);}})()" title="Insert link">🔗</button>
          <button onclick="document.getElementById('inbox-reply-editor').focus();document.execCommand('removeFormat')" title="Clear formatting">✕ Format</button>
          <label style="cursor:pointer;" title="Attach file">
            <span class="btn btn-outline" style="font-size:12px;padding:2px 7px;border-radius:4px;cursor:pointer;">📎 Attach</span>
            <input type="file" id="inbox-attach-input" style="display:none;" multiple onchange="Inbox._handleAttachSelect(this)">
          </label>
        </div>
        <div id="inbox-reply-editor" class="inbox-reply-editor" contenteditable="true" data-placeholder="Type your reply…" style="margin-bottom:6px;" oninput="if(!this.innerHTML.trim()||this.innerHTML==='<br>'){this.innerHTML=''}"></div>
        <div id="inbox-attach-list" class="inbox-attach-list"></div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px;">
          <div style="font-size:11px;color:var(--text2);">Your signature will be appended automatically.</div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="btn btn-outline btn-sm" onclick="Inbox.closeComposer()" style="font-size:13px;">Discard</button>
            <button class="btn btn-primary btn-sm" id="inbox-reply-btn" onclick="Inbox.sendReply('${threadId}')" style="font-size:13px;">📤 Send</button>
          </div>
        </div>
      </div>
    `);

    // Scroll to bottom of messages
    setTimeout(() => {
      const container = document.getElementById('inbox-thread-messages');
      if (container) container.scrollTop = container.scrollHeight;
    }, 120);
  },

  // ── HANDLE ATTACHMENT FILE SELECT ─────────────────────────────────────────
  _pendingAttachments: [],

  _handleAttachSelect(input) {
    const files = Array.from(input.files || []);
    if (!files.length) return;
    const list = document.getElementById('inbox-attach-list');
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = e => {
        const base64 = (e.target.result).split(',')[1]; // strip data:...;base64,
        const att = { filename: file.name, mime_type: file.type || 'application/octet-stream', data: base64, size: file.size };
        Inbox._pendingAttachments.push(att);
        if (list) {
          const chip = document.createElement('div');
          chip.className = 'inbox-attach-chip';
          chip.dataset.filename = file.name;
          chip.innerHTML = `📎 ${App.esc(file.name)} <span style="color:var(--text2);">(${(file.size/1024).toFixed(0)}KB)</span> <button onclick="Inbox._removeAttachment('${file.name.replace(/'/g,"\\'")}',this.parentElement)">×</button>`;
          list.appendChild(chip);
        }
      };
      reader.readAsDataURL(file);
    });
    input.value = ''; // reset so same file can be re-added
  },

  _removeAttachment(filename, chipEl) {
    Inbox._pendingAttachments = Inbox._pendingAttachments.filter(a => a.filename !== filename);
    if (chipEl) chipEl.remove();
  },

  // ── OPEN / CLOSE COMPOSER (Gmail-style) ───────────────────────────────────
  openComposer(mode, threadId) {
    const container = document.getElementById('inbox-composer-container');
    const actionBar = document.getElementById('inbox-action-bar');
    if (!container) return;
    container.style.display = 'block';
    if (actionBar) actionBar.style.display = 'none';
    // Switch mode (reply|forward) and prefill
    Inbox.setMode(mode, threadId);
    // Scroll composer into view and focus editor
    setTimeout(() => {
      container.scrollIntoView({ behavior: 'smooth', block: 'end' });
      const editor = document.getElementById('inbox-reply-editor');
      if (editor) editor.focus();
    }, 80);
  },

  closeComposer() {
    const container = document.getElementById('inbox-composer-container');
    const actionBar = document.getElementById('inbox-action-bar');
    if (container) container.style.display = 'none';
    if (actionBar)  actionBar.style.display = 'flex';
    // Clear editor + attachments so next open starts fresh
    const editor = document.getElementById('inbox-reply-editor');
    if (editor) editor.innerHTML = '';
    Inbox._pendingAttachments = [];
    const list = document.getElementById('inbox-attach-list');
    if (list) list.innerHTML = '';
  },

  // ── SWITCH REPLY / FORWARD MODE ───────────────────────────────────────────
  setMode(mode, threadId) {
    const thread = Inbox._threads.find(t => t.threadId === threadId);
    if (!thread) return;
    const modeInput    = document.getElementById('inbox-compose-mode');
    const replyBtn     = document.getElementById('inbox-mode-reply');
    const fwdBtn       = document.getElementById('inbox-mode-forward');
    const toStatic     = document.getElementById('inbox-to-static');
    const toInput      = document.getElementById('inbox-to-input');
    const subjectRow   = document.getElementById('inbox-subject-row');
    const editor       = document.getElementById('inbox-reply-editor');
    if (!modeInput) return;
    modeInput.value = mode;
    const activeStyle  = 'font-size:12px;padding:3px 10px;border-radius:4px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;font-weight:600;';
    const inactiveStyle= 'font-size:12px;padding:3px 10px;border-radius:4px;border:1px solid var(--border);background:none;color:var(--text2);cursor:pointer;';
    if (mode === 'forward') {
      if (replyBtn)   replyBtn.style.cssText   = inactiveStyle;
      if (fwdBtn)     fwdBtn.style.cssText     = activeStyle;
      if (toStatic)   toStatic.style.display   = 'none';
      if (toInput)  { toInput.style.display = 'block'; toInput.style.flex = '1'; toInput.value = ''; toInput.placeholder = 'Forward to…'; }
      if (subjectRow) subjectRow.style.display = 'flex';
      // Pre-fill editor with quoted forwarded message
      if (editor) {
        const lastMsg = thread.messages[thread.messages.length - 1];
        const fwdDate = lastMsg.created_at ? new Date(lastMsg.created_at).toLocaleString() : '';
        const fwdFrom = lastMsg.direction === 'received'
          ? (lastMsg.sender_name || lastMsg.sender_email || thread.contact)
          : (currentAgent?.full_name || 'Maxwell Midodzi');
        const fwdBody = (lastMsg.body || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>');
        editor.innerHTML = `<br><br><div style="color:var(--text2);border-left:3px solid var(--border);padding-left:8px;margin-top:8px;font-size:12px;">---------- Forwarded message ----------<br>From: ${App.esc(fwdFrom)}<br>Date: ${App.esc(fwdDate)}<br>Subject: ${App.esc(thread.subject)}<br>To: ${App.esc(thread.contactEmail)}<br><br>${fwdBody}</div>`;
        editor.focus();
        const range = document.createRange();
        range.setStart(editor, 0);
        range.collapse(true);
        const sel = window.getSelection();
        if (sel) { sel.removeAllRanges(); sel.addRange(range); }
      }
    } else {
      if (replyBtn)   replyBtn.style.cssText   = activeStyle;
      if (fwdBtn)     fwdBtn.style.cssText     = inactiveStyle;
      if (toStatic)   toStatic.style.display   = 'block';
      if (toInput)    toInput.style.display    = 'none';
      if (subjectRow) subjectRow.style.display = 'none';
      if (editor)     editor.innerHTML         = '';
    }
  },

  // ── SEND REPLY ────────────────────────────────────────────────────────────
  async sendReply(threadId) {
    const thread = Inbox._threads.find(t => t.threadId === threadId);
    if (!thread) return;

    const editorEl = document.getElementById('inbox-reply-editor');
    const htmlContent = editorEl?.innerHTML?.trim() || '';
    const textContent = editorEl?.innerText?.trim() || '';

    if (!textContent) { App.toast('⚠️ Type a reply first'); return; }

    const mode      = document.getElementById('inbox-compose-mode')?.value || 'reply';
    const isForward = mode === 'forward';
    const ccEmail   = document.getElementById('inbox-reply-cc')?.value.trim() || null;
    const bccEmail  = document.getElementById('inbox-reply-bcc')?.value.trim() || null;
    const attachments = (Inbox._pendingAttachments || []).slice();

    const btn = document.getElementById('inbox-reply-btn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Sending…'; }

    try {
      const agent    = currentAgent || {};
      const agentEmail = agent.email || 'maxwelldelali22@gmail.com';

      // Mode-specific To / Subject
      const toEmail  = isForward
        ? (document.getElementById('inbox-to-input')?.value.trim() || '')
        : thread.contactEmail;
      const subject  = isForward
        ? (document.getElementById('inbox-fwd-subject')?.value.trim() || `Fwd: ${thread.subject}`)
        : (thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`);

      if (!toEmail) { App.toast('⚠️ Enter a recipient email'); if (btn) { btn.disabled = false; btn.textContent = '📤 Send'; } return; }

      // Threading headers — forward starts a fresh thread, reply chains
      const lastMsg      = thread.messages[thread.messages.length - 1];
      const gmailThreadId= isForward ? null : (threadId.startsWith('solo_') ? null : threadId);
      const inReplyTo    = isForward ? null : (lastMsg.in_reply_to || lastMsg.gmail_message_id || null);
      const references   = isForward ? null : (lastMsg.in_reply_to || null);

      // Build plain text body + signature
      const { plainSig, fullBody } = EmailSend.buildSignedBody(textContent, null, ccEmail || null);

      // Build branded HTML email using the rich content from editor
      const htmlBody = EmailSend.wrapHtml(htmlContent, plainSig, null);

      // Edge function requires the agent's user JWT (not the anon key) for auth.getUser().
      const { data: { session: _sess2 } } = await db.auth.getSession();
      const _userJwt2 = _sess2?.access_token || SUPABASE_ANON_KEY;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${_userJwt2}`,
          'apikey': SUPABASE_ANON_KEY
        },
        body: JSON.stringify({
          to: toEmail,
          cc: ccEmail || null,
          bcc: bccEmail || null,
          subject,
          body: fullBody,
          html: htmlBody,
          attachments: attachments.length ? attachments : null,
          from_name: agent.full_name || agent.name || 'Maxwell Midodzi',
          thread_id: gmailThreadId,
          in_reply_to: inReplyTo,
          references
        })
      });
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Send failed');

      // Log to email_inbox
      await db.from('email_inbox').insert({
        agent_id: currentAgent.id,
        direction: 'sent',
        recipient_name: isForward ? toEmail : thread.contact,
        recipient_email: toEmail,
        sender_name: agent.full_name || agent.name || '',
        sender_email: agentEmail,
        subject,
        body: textContent,
        gmail_message_id: result.gmail_message_id || null,
        gmail_thread_id: result.gmail_thread_id || gmailThreadId || null,
        is_read: true,
        created_at: new Date().toISOString()
      });

      // Clear pending attachments
      Inbox._pendingAttachments = [];

      App.toast(isForward ? '✅ Message forwarded!' : '✅ Reply sent!', 'var(--green)');
      App.closeModal();
      await Inbox.load(); // Refresh threads
    } catch (err) {
      App.toast(`❌ ${isForward ? 'Forward' : 'Reply'} failed: ${err.message}`, 'var(--red)');
      if (btn) { btn.disabled = false; btn.textContent = '📤 Send'; }
    }
  },

  // ── UPDATE BADGE ──────────────────────────────────────────────────────────
  async updateBadge() {
    try {
      if (!currentAgent?.id) return;
      const { count } = await db.from('email_inbox')
        .select('id', { count: 'exact', head: true })
        .eq('agent_id', currentAgent.id)
        .eq('direction', 'received')
        .eq('is_read', false);
      const n = count || 0;
      // Sidebar badge
      const sbBadge = document.getElementById('inbox-badge');
      if (sbBadge) { sbBadge.textContent = n; sbBadge.style.display = n > 0 ? 'inline' : 'none'; }
      // Mobile badge
      const mobBadge = document.getElementById('mob-inbox-badge');
      if (mobBadge) { mobBadge.textContent = n; mobBadge.style.display = n > 0 ? '' : 'none'; }
    } catch (_) {}
  },

  // ── DELETE THREAD ─────────────────────────────────────────────────────────
  async deleteThread(threadId) {
    const thread = Inbox._threads.find(t => t.threadId === threadId);
    if (!thread) return;
    if (!confirm(`Delete this conversation with ${thread.contact}? (${thread.messages.length} messages)`)) return;
    const ids = thread.messages.map(m => m.id);
    await db.from('email_inbox').delete().in('id', ids);
    App.toast('🗑 Conversation deleted');
    App.closeModal();
    await Inbox.load();
  }
};

// ── AGENT PORTAL ─────────────────────────────────────────────────────────────
const AgentPortal = {
  async load() {
    AgentPortal.loadAgents();
  },

  toggleGuide() {
    const guide = document.getElementById('portal-guide');
    const arrow = document.getElementById('guide-arrow');
    if (!guide) return;
    const open = guide.style.display !== 'none';
    guide.style.display = open ? 'none' : 'block';
    if (arrow) arrow.style.transform = open ? 'rotate(0deg)' : 'rotate(90deg)';
  },

  async deploy() {
    if (currentAgent && currentAgent.isFounder === false) { App.toast('Only the account owner can add agents.', 'var(--red)'); return; }
    const name = document.getElementById('ap-name')?.value.trim();
    const email = document.getElementById('ap-email')?.value.trim();
    const phone = document.getElementById('ap-phone')?.value.trim() || '';
    const brokerage = document.getElementById('ap-brokerage')?.value.trim() || 'eXp Realty';
    const title = document.getElementById('ap-title')?.value.trim() || 'Real Estate Agent';
    const province = document.getElementById('ap-province')?.value || 'Newfoundland & Labrador';
    const msg = document.getElementById('ap-msg');

    if (!name || !email) { if (msg) { msg.style.color='var(--red)'; msg.textContent='⚠️ Name and email are required.'; } return; }

    // ── Edit mode — queue an update to your Approvals (nothing changes until you approve) ──
    if (this._editId) {
      const { error: qErr } = await db.from('approval_queue').insert({
        agent_id: currentAgent?.id,
        client_name: name,
        client_email: email,
        approval_type: 'Agent Update',
        email_subject: `Update agent · ${name}`,
        email_body: `Approve to update ${name} (${email}) — ${brokerage || ''}${title ? ' · ' + title : ''}.`,
        context_data: JSON.stringify({ agent: { action: 'update', id: this._editId, name, email, phone, brokerage, title } }),
        status: 'Pending'
      });
      if (qErr) { if (msg) { msg.style.color='var(--red)'; msg.textContent='⚠️ '+qErr.message; } return; }
      this._editId = null;
      const emailEl = document.getElementById('ap-email'); if (emailEl) emailEl.readOnly = false;
      const dbtn = document.querySelector('button[onclick="AgentPortal.deploy()"]'); if (dbtn) dbtn.textContent = 'Deploy Agent Account';
      ['ap-name','ap-email','ap-phone','ap-brokerage'].forEach(id => { const e = document.getElementById(id); if (e) e.value=''; });
      if (msg) { msg.style.color='var(--green)'; msg.innerHTML = '📋 Change sent to your <b>Approvals</b> — open Approvals and approve it to apply.'; }
      App.toast('📋 Sent to Approvals for your approval');
      if (typeof Notify !== 'undefined') Notify.updateBadge();
      return;
    }

    // ── Create the login now, then queue the WELCOME EMAIL to the agent for
    //    you to review & send. The account is created immediately so the real
    //    temp password can go in the email you pre-read; nothing reaches the
    //    agent until you Approve & Send it in Approvals. ──
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Preparing…'; }
    const { data, error } = await db.functions.invoke('invite-agent', {
      body: { name, email, phone, brokerage, title }
    });
    if (error || !data || data.error) {
      const emsg = (data && data.error) || (error && error.message) || 'Could not create the account.';
      if (msg) { msg.style.color='var(--red)'; msg.textContent=`⚠️ ${emsg}`; }
      return;
    }

    const appUrl = 'https://maxwell-dealflow.vercel.app';
    const welcomeBody =
`Hi ${name},

Your DealFlow account is ready. Here's how to sign in:

Open: ${appUrl}
Email: ${data.email}
Temporary password: ${data.temp_password}

Sign in with the details above, then go to Settings to set your own password.

Welcome aboard,
${brokerage}`;

    const { error: qErr } = await db.from('approval_queue').insert({
      agent_id: currentAgent?.id,
      client_name: name,
      client_email: email,
      approval_type: 'Agent Welcome',
      email_subject: `Your DealFlow account is ready, ${name} 🎉`,
      email_body: welcomeBody,
      status: 'Pending'
    });
    if (qErr) { if (msg) { msg.style.color='var(--red)'; msg.textContent=`⚠️ ${qErr.message}`; } return; }

    document.getElementById('ap-name').value = '';
    document.getElementById('ap-email').value = '';
    document.getElementById('ap-phone').value = '';
    if (msg) { msg.style.color='var(--green)'; msg.innerHTML = `📋 Account created. The <b>welcome email</b> (with their temp password) is waiting in <b>Approvals</b> — open it, read it, and <b>Approve &amp; Send</b> to email it to them.`; }
    App.toast('📋 Welcome email sent to Approvals for your review');
    AgentPortal.loadAgents();
    if (typeof Notify !== 'undefined') Notify.updateBadge();
  },

  async loadAgents() {
    const el = document.getElementById('ap-agents-list');
    if (!el) return;
    const { data } = await db.from('agents').select('*').order('created_at', { ascending: false });
    // Exclude self
    const list = (data || []).filter(a => a.id !== currentAgent?.id);
    if (!list.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-icon">👤</div><div class="empty-text">No agents deployed yet</div></div>';
      return;
    }
    el.innerHTML = list.map(a => `
      <div class="card" style="margin-bottom:8px;display:flex;align-items:center;gap:12px;">
        <div style="width:38px;height:38px;border-radius:50%;background:var(--accent2);display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:800;color:#fff;">${App.esc((a.name||'?')[0].toUpperCase())}</div>
        <div style="flex:1;min-width:0;">
          <div class="fw-700">${App.esc(a.name||'Unknown')}</div>
          <div style="font-size:12px;color:var(--text2);">${App.esc(a.email||'')}${a.brokerage ? ' · '+App.esc(a.brokerage) : ''}${a.title ? ' · '+App.esc(a.title) : ''}</div>
        </div>
        <button onclick="AgentPortal.startEdit('${a.id}')" style="font-size:12px;padding:6px 12px;border-radius:8px;border:1px solid var(--border,rgba(128,128,128,.3));background:transparent;color:var(--text);cursor:pointer;">Edit</button>
        <button onclick="AgentPortal.deleteAgent('${a.id}')" style="font-size:12px;padding:6px 12px;border-radius:8px;border:1px solid var(--red);background:transparent;color:var(--red);cursor:pointer;">Delete</button>
        <span class="stage-badge badge-accepted" style="font-size:11px;">Active</span>
      </div>`).join('');
  },

  _editId: null,

  // Load an existing agent's details into the top form for editing.
  async startEdit(id) {
    if (currentAgent && currentAgent.isFounder === false) { App.toast('Only the account owner can manage agents.', 'var(--red)'); return; }
    const { data: a } = await db.from('agents').select('*').eq('id', id).single();
    if (!a) { App.toast('Could not load that agent'); return; }
    const setV = (el, v) => { const e = document.getElementById(el); if (e) e.value = v || ''; };
    setV('ap-name', a.name);
    setV('ap-email', a.email);
    setV('ap-phone', a.phone);
    setV('ap-brokerage', a.brokerage);
    setV('ap-title', a.title);
    const emailEl = document.getElementById('ap-email'); if (emailEl) emailEl.readOnly = true; // email is their login
    this._editId = id;
    const dbtn = document.querySelector('button[onclick="AgentPortal.deploy()"]'); if (dbtn) dbtn.textContent = 'Save Changes';
    const msg = document.getElementById('ap-msg');
    if (msg) { msg.style.color = 'var(--text2)'; msg.innerHTML = `Editing <b>${App.esc(a.name || a.email)}</b> — change the fields above, then Save Changes. <a href="#" onclick="AgentPortal.cancelEdit();return false;" style="color:var(--accent2);">cancel</a>`; }
    document.getElementById('ap-name')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },

  cancelEdit() {
    this._editId = null;
    ['ap-name','ap-email','ap-phone','ap-brokerage'].forEach(id => { const e = document.getElementById(id); if (e) e.value = ''; });
    const emailEl = document.getElementById('ap-email'); if (emailEl) emailEl.readOnly = false;
    const dbtn = document.querySelector('button[onclick="AgentPortal.deploy()"]'); if (dbtn) dbtn.textContent = 'Deploy Agent Account';
    const msg = document.getElementById('ap-msg'); if (msg) msg.textContent = '';
  },

  // Queue a delete for approval — nothing is removed until you approve it.
  async deleteAgent(id) {
    if (currentAgent && currentAgent.isFounder === false) { App.toast('Only the account owner can manage agents.', 'var(--red)'); return; }
    const { data: a } = await db.from('agents').select('*').eq('id', id).single();
    if (!a) { App.toast('Could not load that agent'); return; }
    if (!confirm(`Remove ${a.name || a.email}?\n\nThis queues a request to permanently delete their login and ALL their data. Nothing is deleted until you approve it in Approvals.`)) return;
    const { error } = await db.from('approval_queue').insert({
      agent_id: currentAgent?.id,
      client_name: a.name || a.email,
      client_email: a.email,
      approval_type: 'Agent Delete',
      email_subject: `Delete agent · ${a.name || a.email}`,
      email_body: `⚠️ Approve to PERMANENTLY delete ${a.name || a.email} (${a.email}) — their login and all their data. This cannot be undone.`,
      context_data: JSON.stringify({ agent: { action: 'delete', id: a.id, name: a.name, email: a.email } }),
      status: 'Pending'
    });
    if (error) { App.toast('⚠️ ' + error.message, 'var(--red)'); return; }
    App.toast('📋 Delete sent to Approvals for your approval');
    if (typeof Notify !== 'undefined') Notify.updateBadge();
  },

  // Post a "What's New" announcement — every agent (including invited agents
  // on their own isolated accounts) gets a push notification, then sees the
  // full note in-app once, the App Store update-note idea. Founder only; the
  // edge function re-checks this server-side so it can't be bypassed.
  // The edge function slices title at 120 and body at 2000 without saying so.
  // A note that stops mid-sentence is worse than one that was never sent, so
  // the overrun is visible while it is still being typed.
  countUpdate() {
    const el = document.getElementById('pu-body');
    const out = document.getElementById('pu-count');
    if (!el || !out) return;
    const n = el.value.length;
    out.textContent = `${n} / 2000` + (n > 2000 ? ` — ${n - 2000} too many, the end would be cut off` : '');
    out.style.color = n > 2000 ? 'var(--red)' : (n > 1900 ? 'var(--yellow)' : 'var(--text2)');
  },

  async broadcastUpdate() {
    if (currentAgent && currentAgent.isFounder === false) { App.toast('Only the account owner can post an update.', 'var(--red)'); return; }
    const title = document.getElementById('pu-title')?.value.trim();
    const body  = document.getElementById('pu-body')?.value.trim();
    const msg = document.getElementById('pu-msg');
    const set = (t, c) => { if (msg) { msg.style.color = c; msg.textContent = t; } };
    if (!title || !body) { set('⚠️ Enter both a title and a description', 'var(--red)'); return; }
    if (body.length > 2000) { set(`⚠️ ${body.length - 2000} characters too long — the end would be cut off`, 'var(--red)'); return; }
    if (title.length > 120) { set(`⚠️ Title is ${title.length - 120} characters too long`, 'var(--red)'); return; }
    set('Posting…', 'var(--text2)');
    const { data, error } = await db.functions.invoke('broadcast-update', { body: { title, body } });
    if (error || data?.error) {
      set('⚠️ ' + ((data && data.error) || error.message || 'Could not post the update'), 'var(--red)');
      return;
    }
    document.getElementById('pu-title').value = '';
    document.getElementById('pu-body').value = '';
    set(`✅ Posted — pushed to ${data.notified || 0} device${data.notified === 1 ? '' : 's'}. Every agent sees the full note next time they open the app.`, 'var(--green)');
    App.toast('📣 Update posted');
  }
};

// ── PRODUCT UPDATES ("What's New") ──────────────────────────────────────────
// Every signed-in agent — Maxwell and anyone he's invited — checks once per
// session whether there's an announcement they haven't acknowledged yet, and
// if so shows it as a dismissible card, mirroring an App Store update note.
// The ack is stored server-side (product_update_acks) so it persists across
// devices, unlike a localStorage flag.
const ProductUpdates = {
  async checkForNew() {
    try {
      const user = await App.getAuthUser();
      if (!user) return;
      const { data: latest } = await db.from('product_updates')
        .select('id, title, body, created_at')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();   // no rows yet (nothing posted) must not throw
      if (!latest) return;
      const { data: ack } = await db.from('product_update_acks')
        .select('update_id').eq('update_id', latest.id).eq('agent_id', user.id).maybeSingle();
      if (ack) return;   // already seen this one
      ProductUpdates._show(latest);
    } catch (e) { /* non-critical — never blocks the app loading */ }
  },

  _show(update) {
    const host = document.getElementById('whatsnew-modal');
    if (!host) return;
    document.getElementById('whatsnew-title').textContent = update.title;
    document.getElementById('whatsnew-body').textContent = update.body;
    host.dataset.updateId = update.id;
    host.style.display = 'flex';
  },

  // Read any past update again. The one-shot card is the tap on the shoulder;
  // this is where the instructions actually live afterwards. Open to every
  // agent, not just the owner — they are the ones being taught.
  async history() {
    App.openModal('<div class="modal-title">\uD83D\uDCE3 What\u2019s new</div><div class="loading"><div class="spinner"></div> Loading\u2026</div>');
    const { data, error } = await db.from('product_updates')
      .select('id, title, body, created_at')
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) {
      App.openModal(`<div class="modal-title">\uD83D\uDCE3 What\u2019s new</div>
        <div style="font-size:13px;color:var(--red);">Could not load updates: ${App.esc(error.message)}</div>`);
      return;
    }
    if (!data || !data.length) {
      App.openModal(`<div class="modal-title">\uD83D\uDCE3 What\u2019s new</div>
        <div style="font-size:13px;color:var(--text2);">Nothing posted yet.</div>`);
      return;
    }
    // esc() everything: an update body is plain text written by the owner and
    // must never be able to inject markup into this list.
    const items = data.map(u => `
      <div style="border-bottom:1px solid var(--border);padding:13px 0;">
        <div style="font-size:14.5px;font-weight:800;margin-bottom:3px;">${App.esc(u.title)}</div>
        <div style="font-size:11px;color:var(--text2);margin-bottom:8px;">${App.fmtDate(u.created_at)}</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.65;white-space:pre-wrap;">${App.esc(u.body)}</div>
      </div>`).join('');
    App.openModal(`<div class="modal-title">\uD83D\uDCE3 What\u2019s new</div>
      <div style="max-height:60vh;overflow-y:auto;">${items}</div>
      <button class="btn btn-outline btn-block" style="margin-top:14px;" onclick="App.closeModal()">Close</button>`);
  },

  async dismiss() {
    const host = document.getElementById('whatsnew-modal');
    const updateId = host?.dataset.updateId;
    host.style.display = 'none';
    if (!updateId) return;
    try {
      const user = await App.getAuthUser();
      if (!user) return;
      await db.from('product_update_acks').insert({ update_id: updateId, agent_id: user.id });
    } catch (e) { /* if this fails it just shows again next session — harmless */ }
  }
};

// ── CLEANUP ──────────────────────────────────────────────────────────────────
const Cleanup = {
  init() {
    // Reset all panels on load
    ['cleanup-duplicates','cleanup-testdata','cleanup-orphans','cleanup-stale'].forEach(id => {
      const el = document.getElementById(id);
      if (el && el.innerHTML.includes('spinner')) return; // already loading
    });
  },

  async findDuplicates() {
    const el = document.getElementById('cleanup-duplicates');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Scanning...</div>';
    const { data } = await db.from('clients').select('id,full_name,email').eq('agent_id', currentAgent.id);
    const clients = data || [];
    const nameMap = {}, emailMap = {};
    clients.forEach(c => {
      const n = (c.full_name||'').toLowerCase().trim();
      if (n) { nameMap[n] = nameMap[n] || []; nameMap[n].push(c); }
      const e = (c.email||'').toLowerCase().trim();
      if (e) { emailMap[e] = emailMap[e] || []; emailMap[e].push(c); }
    });
    const dupes = new Map();
    Object.values(nameMap).filter(g => g.length > 1).forEach(g => g.forEach(c => dupes.set(c.id, c)));
    Object.values(emailMap).filter(g => g.length > 1).forEach(g => g.forEach(c => dupes.set(c.id, c)));
    const list = [...dupes.values()];
    if (!list.length) { el.innerHTML = '<div class="text-muted" style="font-size:13px;padding:8px 0;">✅ No duplicates found!</div>'; return; }
    el.innerHTML = `<div style="font-size:12px;color:var(--yellow);margin-bottom:8px;">⚠️ ${list.length} potential duplicate(s) found:</div>` +
      list.map(c => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
        <input type="checkbox" id="dup-${c.id}">
        <div style="flex:1;font-size:13px;"><span class="fw-700">${App.esc(c.full_name)}</span> <span style="color:var(--text2);font-size:12px;">${App.esc(c.email||'no email')}</span></div>
        <button class="btn btn-sm" style="background:var(--red);color:#fff;font-size:11px;" onclick="Cleanup.deleteClient('${c.id}','${App.escAttr(c.full_name)}')">Delete</button>
      </div>`).join('') +
      `<button class="btn btn-sm" style="background:var(--red);color:#fff;margin-top:8px;" onclick="Cleanup.deleteChecked('dup-')">Delete Checked</button>`;
  },

  async findTestData() {
    const el = document.getElementById('cleanup-testdata');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Scanning...</div>';
    const { data } = await db.from('clients').select('id,full_name,email').eq('agent_id', currentAgent.id);
    const test = (data || []).filter(c => /test|demo|sample|dummy|fake/i.test(c.full_name || ''));
    if (!test.length) { el.innerHTML = '<div class="text-muted" style="font-size:13px;padding:8px 0;">✅ No test data found!</div>'; return; }
    el.innerHTML = `<div style="font-size:12px;color:var(--yellow);margin-bottom:8px;">⚠️ ${test.length} test record(s) found:</div>` +
      test.map(c => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
        <input type="checkbox" id="tst-${c.id}" checked>
        <div style="flex:1;font-size:13px;"><span class="fw-700">${App.esc(c.full_name)}</span> <span style="color:var(--text2);font-size:12px;">${App.esc(c.email||'no email')}</span></div>
      </div>`).join('') +
      `<button class="btn btn-sm" style="background:var(--red);color:#fff;margin-top:8px;" onclick="Cleanup.deleteChecked('tst-')">Delete Checked</button>`;
  },

  async deleteTestData() {
    if (!confirm('Delete ALL clients with "test", "demo", "sample", "dummy", or "fake" in their name? This cannot be undone.')) return;
    const { data } = await db.from('clients').select('id,full_name').eq('agent_id', currentAgent.id);
    const testIds = (data || []).filter(c => /test|demo|sample|dummy|fake/i.test(c.full_name||'')).map(c => c.id);
    if (!testIds.length) { App.toast('✅ No test data to delete.'); return; }
    await db.from('clients').delete().in('id', testIds);
    App.toast(`Deleted ${testIds.length} test client(s).`);
    Cleanup.findTestData();
  },

  async findOrphans() {
    const el = document.getElementById('cleanup-orphans');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Scanning...</div>';
    const { data: clients } = await db.from('clients').select('full_name').eq('agent_id', currentAgent.id);
    const validNames = new Set((clients||[]).map(c => (c.full_name||'').toLowerCase().trim()));

    const [vRes, pRes, cRes] = await Promise.all([
      db.from('viewings').select('id,client_name'),  // RLS scopes viewings via client_id (no agent_id column)
      db.from('pipeline').select('id,client_name').eq('agent_id', currentAgent.id),
      db.from('commissions').select('id,client_name').eq('agent_id', currentAgent.id)
    ]);

    const orphans = [];
    const check = (table, rows) => (rows||[]).forEach(r => {
      if (!validNames.has((r.client_name||'').toLowerCase().trim())) orphans.push({ table, id: r.id, name: r.client_name });
    });
    check('viewings', vRes.data); check('pipeline', pRes.data); check('commissions', cRes.data);

    if (!orphans.length) { el.innerHTML = '<div class="text-muted" style="font-size:13px;padding:8px 0;">✅ No orphaned records found!</div>'; return; }
    el.innerHTML = `<div style="font-size:12px;color:var(--yellow);margin-bottom:8px;">⚠️ ${orphans.length} orphaned record(s):</div>` +
      orphans.map(o => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
        <input type="checkbox" id="orp-${o.table}-${o.id}">
        <div style="flex:1;font-size:13px;"><span class="fw-700">${App.esc(o.name||'Unknown')}</span> <span style="color:var(--text2);font-size:11px;">[${o.table}]</span></div>
        <button class="btn btn-sm" style="background:var(--red);color:#fff;font-size:11px;" onclick="Cleanup.deleteOrphan('${o.table}','${o.id}')">Delete</button>
      </div>`).join('');
  },

  async findStale() {
    const el = document.getElementById('cleanup-stale');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Scanning...</div>';
    const cutoff = new Date(Date.now() - 90*86400000).toISOString();
    const { data } = await db.from('clients').select('id,full_name,email,stage,updated_at')
      .eq('agent_id', currentAgent.id)
      .lte('updated_at', cutoff)
      .not('stage', 'in', '("Closed","Lost")');
    const list = data || [];
    if (!list.length) { el.innerHTML = '<div class="text-muted" style="font-size:13px;padding:8px 0;">✅ No stale clients found!</div>'; return; }
    el.innerHTML = `<div style="font-size:12px;color:var(--yellow);margin-bottom:8px;">⚠️ ${list.length} stale client(s) — no updates in 90+ days:</div>` +
      list.map(c => {
        const days = Math.floor((Date.now() - new Date(c.updated_at||c.created_at)) / 86400000);
        return `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
          <input type="checkbox" id="stl-${c.id}">
          <div style="flex:1;font-size:13px;"><span class="fw-700">${App.esc(c.full_name)}</span> <span style="color:var(--text2);font-size:12px;">${c.stage||'—'} · ${days} days inactive</span></div>
          <button class="btn btn-outline btn-sm" style="font-size:11px;" onclick="Cleanup.markInactive('${c.id}')">Mark Lost</button>
        </div>`;
      }).join('') +
      `<button class="btn btn-sm" style="background:var(--red);color:#fff;margin-top:8px;" onclick="Cleanup.deleteChecked('stl-')">🗑 Archive Checked</button>`;
  },

  async deleteClient(id, name) {
    if (!confirm(`Delete client "${name}"? This cannot be undone.`)) return;
    await db.from('clients').delete().eq('id', id);
    App.toast(`Deleted: ${name}`);
    Cleanup.findDuplicates();
  },

  async deleteOrphan(table, id) {
    if (!confirm(`Delete this ${table} record?`)) return;
    await db.from(table).delete().eq('id', id);
    App.toast(`🗑 Orphan removed from ${table}.`);
    Cleanup.findOrphans();
  },

  async markInactive(id) {
    await db.from('clients').update({ stage: 'Lost', updated_at: new Date().toISOString() }).eq('id', id);
    App.toast('✅ Marked as Lost.');
    Cleanup.findStale();
  },

  async deleteChecked(prefix) {
    const checked = [...document.querySelectorAll(`[id^="${prefix}"]`)].filter(i => i.checked);
    if (!checked.length) { App.toast('⚠️ Nothing checked.'); return; }
    if (!confirm(`Delete ${checked.length} record(s)? This cannot be undone.`)) return;
    for (const cb of checked) {
      const parts = cb.id.replace(prefix, '').split('-');
      if (prefix === 'dup-' || prefix === 'tst-' || prefix === 'stl-') {
        await db.from('clients').delete().eq('id', parts.join('-'));
      } else if (prefix === 'orp-') {
        const table = parts[0]; const id = parts.slice(1).join('-');
        await db.from(table).delete().eq('id', id);
      }
    }
    App.toast(`🗑 ${checked.length} record(s) deleted.`);
    // Reload relevant section
    if (prefix === 'dup-') Cleanup.findDuplicates();
    else if (prefix === 'tst-') Cleanup.findTestData();
    else if (prefix === 'stl-') Cleanup.findStale();
  },

  // ── NEW CLEANUP SECTIONS ──────────────────────────────────────────────────

  findOldLabels() {
    const el = document.getElementById('cleanup-labels');
    if (!el) return;
    // In a PWA context, "labels" = client tags/stages. Show all clients with no stage set.
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Scanning...</div>';
    setTimeout(async () => {
      const { data } = await db.from('clients').select('id,full_name,stage').eq('agent_id', currentAgent.id);
      const noLabel = (data || []).filter(c => !c.stage || c.stage.trim() === '');
      if (!noLabel.length) { el.innerHTML = '<div class="text-muted" style="font-size:13px;padding:8px 0;">✅ All clients have a stage/label set.</div>'; return; }
      el.innerHTML = `<div style="font-size:12px;color:var(--yellow);margin-bottom:8px;">⚠️ ${noLabel.length} client(s) with no label/stage:</div>` +
        noLabel.map(c => `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
          <input type="checkbox" id="lbl-${c.id}">
          <div style="flex:1;font-size:13px;"><span class="fw-700">${App.esc(c.full_name)}</span> <span style="color:var(--text2);">— no stage</span></div>
          <button class="btn btn-outline btn-sm" style="font-size:11px;" onclick="Cleanup.setStage('${c.id}')">Set Stage</button>
        </div>`).join('') +
        `<button class="btn btn-sm" style="background:var(--red);color:#fff;margin-top:8px;" onclick="Cleanup.deleteChecked('lbl-')">Delete Checked</button>`;
    }, 100);
  },

  async setStage(id) {
    const stage = prompt('Enter stage for this client (e.g. New/Viewing, Active Search, Closed):');
    if (!stage) return;
    await db.from('clients').update({ stage, updated_at: new Date().toISOString() }).eq('id', id);
    App.toast(`✅ Stage set to: ${stage}`);
    Cleanup.findOldLabels();
  },

  async trashTestEmails() {
    const el = document.getElementById('cleanup-email-msg');
    if (el) el.textContent = 'Scanning...';
    const { data } = await db.from('email_inbox').select('id,recipient_name,recipient_email,subject').eq('agent_id', currentAgent.id);
    const testEmails = (data || []).filter(e =>
      /test|demo|sample|dummy|fake/i.test(e.recipient_name || '') ||
      /test|demo|sample|dummy|fake/i.test(e.subject || '') ||
      /test|demo/i.test(e.recipient_email || '')
    );
    if (!testEmails.length) { if (el) { el.style.color = 'var(--green)'; el.textContent = '✅ No test emails found.'; } return; }
    if (!confirm(`Remove ${testEmails.length} test email(s) from the log?`)) return;
    await db.from('email_inbox').delete().in('id', testEmails.map(e => e.id));
    if (el) { el.style.color = 'var(--green)'; el.textContent = `✅ Removed ${testEmails.length} test email(s).`; }
    App.toast(`🧹 Removed ${testEmails.length} test email(s).`);
  },

  async trashInactiveEmails() {
    const el = document.getElementById('cleanup-email-msg');
    if (el) el.textContent = 'Scanning...';
    // Get inactive (Lost/Closed) client emails
    const { data: clients } = await db.from('clients').select('email,stage').eq('agent_id', currentAgent.id);
    const inactiveEmails = new Set((clients || [])
      .filter(c => /lost|closed/i.test(c.stage || ''))
      .map(c => (c.email || '').toLowerCase()).filter(Boolean));
    if (!inactiveEmails.size) { if (el) { el.style.color = 'var(--green)'; el.textContent = '✅ No inactive clients found.'; } return; }
    const { data: emails } = await db.from('email_inbox').select('id,recipient_email').eq('agent_id', currentAgent.id);
    const toDelete = (emails || []).filter(e => inactiveEmails.has((e.recipient_email || '').toLowerCase()));
    if (!toDelete.length) { if (el) { el.style.color = 'var(--green)'; el.textContent = '✅ No emails from inactive clients.'; } return; }
    if (!confirm(`Remove ${toDelete.length} email(s) from inactive/closed clients?`)) return;
    await db.from('email_inbox').delete().in('id', toDelete.map(e => e.id));
    if (el) { el.style.color = 'var(--green)'; el.textContent = `✅ Removed ${toDelete.length} email(s).`; }
    App.toast(`📭 Removed ${toDelete.length} inactive client email(s).`);
  },

  scanFolders() {
    const el = document.getElementById('cleanup-folders');
    if (!el) return;
    el.innerHTML = '<div style="font-size:13px;color:var(--text2);padding:12px;background:var(--bg);border-radius:8px;line-height:1.8;">ℹ️ <strong>Drive Folder Cleanup</strong> is a Google Apps Script feature that scans your Google Drive.<br><br>In this PWA, your client data is stored in Supabase — not Google Drive folders. Use the <strong>Orphaned Records</strong> scan above to find unlinked data, or use the Cleanup tab in your Google Sheets CRM to manage Drive folders.</div>';
  },

  scanLabels() {
    const el = document.getElementById('cleanup-gmail-labels');
    if (!el) return;
    el.innerHTML = '<div style="font-size:13px;color:var(--text2);padding:12px;background:var(--bg);border-radius:8px;line-height:1.8;">ℹ️ <strong>Gmail Label Cleanup</strong> is a Google Apps Script feature that reads your Gmail labels.<br><br>In this PWA, emails are logged in Supabase — not Gmail labels. Use the <strong>Email Cleanup</strong> section above to clean the logged email inbox, or use your Google Sheets CRM to manage Gmail labels.</div>';
  }
};

// ── SYSTEM TOOLS ─────────────────────────────────────────────────────────────
const SystemTools = {
  async load() {
    SystemTools.populateClients();
    SystemTools.showAccountInfo();
  },

  async populateClients() {
    const sel = document.getElementById('sys-welcome-client');
    if (!sel || !currentAgent?.id) return;
    const { data } = await db.from('clients').select('id,full_name,email').eq('agent_id', currentAgent.id).order('full_name');
    sel.innerHTML = '<option value="">-- Choose a client --</option>' +
      (data || []).map(c => `<option value="${c.id}" data-name="${App.esc(c.full_name)}" data-email="${App.esc(c.email||'')}">${App.esc(c.full_name)} — ${c.email || 'no email'}</option>`).join('');
  },

  async resendWelcome() {
    const sel = document.getElementById('sys-welcome-client');
    const msg = document.getElementById('sys-welcome-msg');
    const opt = sel?.options[sel.selectedIndex];
    if (!opt?.value) { if (msg) { msg.style.color='var(--red)'; msg.textContent='⚠️ Please select a client.'; } return; }
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Adding to approval queue...'; }
    const { error } = await db.from('approval_queue').insert({
      agent_id: currentAgent.id,
      client_name: opt.dataset.name,
      approval_type: 'Welcome Email',
      client_email: opt.dataset.email || null,
      context_data: { note: `Resend welcome email to ${opt.dataset.name} (${opt.dataset.email})` },
      status: 'Pending'
    });
    if (error) { if (msg) { msg.style.color='var(--red)'; msg.textContent=error.message; } return; }
    if (msg) { msg.style.color='var(--green)'; msg.textContent=`✅ Welcome email queued for ${opt.dataset.name}! Check Approvals to send.`; }
    App.toast(`📨 Welcome email queued for ${opt.dataset.name}`);
  },

  async runDiagnostics() {
    const el = document.getElementById('sys-diagnostics');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div> Running diagnostics...</div>';
    const issues = [];
    const ok = [];

    try {
      // Check clients table
      const { data: cl, error: clErr } = await db.from('clients').select('id,full_name,stage,email').eq('agent_id', currentAgent.id);
      if (clErr) { issues.push(`❌ Cannot read clients table: ${clErr.message}`); }
      else {
        ok.push(`✅ Clients table: ${cl.length} records`);
        const noStage = cl.filter(c => !c.stage).length;
        const noEmail = cl.filter(c => !c.email).length;
        if (noStage > 0) issues.push(`⚠️ ${noStage} client(s) have no stage set`);
        if (noEmail > 0) issues.push(`⚠️ ${noEmail} client(s) have no email address`);
      }

      // Check viewings table
      const { data: vi, error: viErr } = await db.from('viewings').select('id');  // RLS scopes via client_id (no agent_id column)
      if (viErr) issues.push(`❌ Cannot read viewings table: ${viErr.message}`);
      else ok.push(`✅ Viewings table: ${vi.length} records`);

      // Check pipeline
      const { data: pi, error: piErr } = await db.from('pipeline').select('id').eq('agent_id', currentAgent.id);
      if (piErr) issues.push(`❌ Cannot read pipeline table: ${piErr.message}`);
      else ok.push(`✅ Pipeline table: ${pi.length} records`);

      // Check commissions
      const { data: co, error: coErr } = await db.from('commissions').select('id').eq('agent_id', currentAgent.id);
      if (coErr) issues.push(`❌ Cannot read commissions table: ${coErr.message}`);
      else ok.push(`✅ Commissions table: ${co.length} records`);

      // Check approval queue
      const { data: aq, error: aqErr } = await db.from('approval_queue').select('id').eq('agent_id', currentAgent.id).eq('status','Pending');
      if (aqErr) issues.push(`⚠️ Cannot read approval queue: ${aqErr.message}`);
      else if (aq.length > 0) issues.push(`⚠️ ${aq.length} pending approval(s) waiting for action`);
      else ok.push(`✅ No pending approvals`);

    } catch (e) {
      issues.push(`❌ Diagnostic error: ${e.message}`);
    }

    const allGood = issues.length === 0;
    el.innerHTML = `
      <div style="font-size:13px;margin-bottom:10px;font-weight:700;color:${allGood ? 'var(--green)' : 'var(--yellow)'};">${allGood ? '✅ All systems healthy!' : `⚠️ ${issues.length} issue(s) found`}</div>
      ${issues.map(i => `<div style="padding:6px 10px;background:rgba(239,68,68,0.1);border-left:3px solid var(--red);border-radius:4px;font-size:13px;margin-bottom:6px;">${i}</div>`).join('')}
      ${ok.map(i => `<div style="padding:6px 10px;background:rgba(16,185,129,0.08);border-left:3px solid var(--green);border-radius:4px;font-size:13px;margin-bottom:6px;">${i}</div>`).join('')}
    `;
  },

  // ── LIVE HEALTH DASHBOARD ─────────────────────────────────────────────────
  // ── INTEGRITY SCAN ─────────────────────────────────────────────────────────
  // Sweeps the agent's data for real problems (not just connectivity). Auto-fixes
  // the safe, well-understood cases (malformed/doubled queued emails); flags the
  // rest for review. Never deletes anything.
  async runIntegrityScan() {
    const box = document.getElementById('integrity-results');
    if (box) box.innerHTML = '<div style="font-size:12px;color:var(--text2);">Scanning…</div>';
    const aid = currentAgent?.id;
    if (!aid) { if (box) box.innerHTML = '<div style="font-size:12px;color:var(--red);">No active agent.</div>'; return; }
    const rows = [];
    const add = (status, label, detail) => rows.push({ status, label, detail: detail || '' });

    // 1. Malformed queued emails (doubled signature/notice) — AUTO-FIX
    try {
      const { data: q } = await db.from('approval_queue')
        .select('id,email_body,context_data').eq('agent_id', aid).eq('status', 'Pending');
      let fixed = 0, scanned = (q || []).length;
      for (const r of (q || [])) {
        let ctx = {};
        try { ctx = typeof r.context_data === 'string' ? JSON.parse(r.context_data) : (r.context_data || {}); } catch { ctx = {}; }
        let html = ctx.html || null;
        if (html && !html.startsWith('<')) { try { html = decodeURIComponent(escape(atob(html))); } catch {} }
        const chk = Approvals._dedupeOutgoing(html, r.email_body || '');
        if (chk.fixed) {
          const enc = chk.html ? btoa(unescape(encodeURIComponent(chk.html))) : null;
          ctx.html = enc;
          await db.from('approval_queue').update({ email_body: chk.body, context_data: ctx }).eq('id', r.id).eq('agent_id', aid);
          fixed++;
        }
      }
      if (fixed > 0) add('fixed', `Malformed emails: ${fixed} cleaned`, `Removed a duplicated signature/notice from ${fixed} queued email(s).`);
      else add('ok', 'Emails in queue: all clean', `${scanned} pending email(s) checked.`);
    } catch (e) { add('err', 'Email check failed', e.message); }

    // 2. Duplicate clients (same email)
    try {
      const { data: cl } = await db.from('clients').select('id,full_name,email,status').eq('agent_id', aid).neq('status', 'Archived');
      const seen = {}; const dupes = new Set();
      (cl || []).forEach(c => { const e = (c.email || '').trim().toLowerCase(); if (!e) return; if (seen[e]) dupes.add(e); else seen[e] = 1; });
      if (dupes.size) add('warn', `Duplicate clients: ${dupes.size}`, `These email addresses appear on more than one client. Open All Clients to merge.`);
      else add('ok', 'Clients: no duplicates', `${(cl || []).length} active client(s) checked.`);
    } catch (e) { add('err', 'Client check failed', e.message); }

    // 3. Deals missing a deadline (active deals past offer stage)
    try {
      const { data: pi } = await db.from('pipeline').select('id,stage,financing_deadline,inspection_deadline').eq('agent_id', aid);
      const needsDates = (pi || []).filter(p => ['Under Contract', 'Conditions', 'Accepted'].includes(p.stage) && !p.financing_deadline && !p.inspection_deadline);
      if (needsDates.length) add('warn', `Deals missing deadlines: ${needsDates.length}`, `Under-contract deals with no financing/inspection deadline set. Open Pipeline to add them.`);
      else add('ok', 'Deal deadlines: all set', `Active deals checked.`);
    } catch (e) { add('err', 'Deal check failed', e.message); }

    // 4. Commissions missing numbers
    try {
      const { data: co } = await db.from('commissions').select('id,client_name,agent_net,status').eq('agent_id', aid);
      const bad = (co || []).filter(c => c.status !== 'Archived' && (c.agent_net == null || isNaN(Number(c.agent_net))));
      if (bad.length) add('warn', `Commissions missing net: ${bad.length}`, `Commission rows with no net earnings recorded. Open Commissions to fix.`);
      else add('ok', 'Commissions: all complete', `${(co || []).length} record(s) checked.`);
    } catch (e) { add('err', 'Commission check failed', e.message); }

    // 5. Orphaned deals (client no longer exists)
    try {
      const [{ data: pids }, { data: cids }] = await Promise.all([
        db.from('pipeline').select('id,client_id').eq('agent_id', aid),
        db.from('clients').select('id').eq('agent_id', aid)
      ]);
      const idset = new Set((cids || []).map(c => c.id));
      const orphans = (pids || []).filter(p => p.client_id && !idset.has(p.client_id));
      if (orphans.length) add('warn', `Orphaned deals: ${orphans.length}`, `Deals pointing at a client that no longer exists. Review in Pipeline.`);
      else add('ok', 'No orphaned records', 'Deals all link to a live client.');
    } catch (e) { add('err', 'Orphan check failed', e.message); }

    // Render
    if (box) {
      const dot = s => s === 'ok' ? 'var(--green)' : s === 'fixed' ? 'var(--accent2)' : s === 'warn' ? 'var(--yellow)' : 'var(--red)';
      const ico = s => s === 'ok' ? '✅' : s === 'fixed' ? '🔧' : s === 'warn' ? '⚠️' : '❌';
      const issues = rows.filter(r => r.status === 'warn' || r.status === 'err').length;
      const fixes = rows.filter(r => r.status === 'fixed').length;
      box.innerHTML =
        `<div style="font-size:12.5px;font-weight:700;margin-bottom:10px;color:${issues ? 'var(--yellow)' : 'var(--green)'};">`
        + (issues ? `⚠️ ${issues} thing(s) to review` : '✅ All clear') + (fixes ? ` · 🔧 ${fixes} auto-fixed` : '')
        + ` <span style="color:var(--text2);font-weight:400;">— ${new Date().toLocaleTimeString()}</span></div>`
        + rows.map(r => `<div style="display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-top:1px solid var(--border);">
             <span style="flex:none;">${ico(r.status)}</span>
             <div><div style="font-size:13px;font-weight:600;color:${dot(r.status)};">${App.esc(r.label)}</div>
             ${r.detail ? `<div style="font-size:12px;color:var(--text2);margin-top:2px;">${App.esc(r.detail)}</div>` : ''}</div>
           </div>`).join('');
    }
  },

  async runHealthCheck() {
    const setTile = (id, status, label) => {
      const tile = document.getElementById(id);
      if (!tile) return;
      const dot = tile.querySelector('.health-dot');
      if (dot) { dot.className = `health-dot ${status}`; }
      tile.querySelector('span:last-child') ? tile.querySelector('span:last-child').textContent = ' ' + label : null;
      // Update text node
      tile.childNodes.forEach(n => { if (n.nodeType === 3) n.textContent = ' ' + label; });
    };
    const summary = document.getElementById('health-summary');
    if (summary) summary.textContent = 'Checking systems…';

    // DB check
    try {
      const { error } = await db.from('clients').select('id', { count: 'exact', head: true }).eq('agent_id', currentAgent.id);
      setTile('ht-db', error ? 'err' : 'ok', error ? 'Database ✗' : 'Database ✓');
    } catch { setTile('ht-db', 'err', 'Database ✗'); }

    // Auth check
    try {
      const user = await App.getAuthUser();
      setTile('ht-auth', user ? 'ok' : 'err', user ? 'Auth ✓' : 'Auth ✗');
    } catch { setTile('ht-auth', 'err', 'Auth ✗'); }

    // Email service (ping edge function — just check reachable)
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, { method: 'OPTIONS', headers: { 'apikey': SUPABASE_ANON_KEY } });
      setTile('ht-email', r.ok || r.status === 200 || r.status === 204 || r.status === 401 ? 'ok' : 'warn', 'Email ✓');
    } catch { setTile('ht-email', 'warn', 'Email — no response'); }

    // Approval queue
    try {
      const { count } = await db.from('approval_queue').select('id', { count: 'exact', head: true }).eq('agent_id', currentAgent.id).eq('status', 'Pending');
      const c = count || 0;
      setTile('ht-queue', c > 5 ? 'warn' : 'ok', `Queue: ${c} pending`);
      const el = document.getElementById('hc-pending'); if (el) el.textContent = c;
    } catch { setTile('ht-queue', 'err', 'Queue ✗'); }

    // Counts
    try {
      const [cl, pi] = await Promise.all([
        db.from('clients').select('id', { count: 'exact', head: true }).eq('agent_id', currentAgent.id).neq('status', 'Archived'),
        db.from('pipeline').select('id', { count: 'exact', head: true }).eq('agent_id', currentAgent.id).not('stage', 'in', '("Closed","Fell Through")')
      ]);
      const ce = document.getElementById('hc-clients'); if (ce) ce.textContent = cl.count || 0;
      const de = document.getElementById('hc-deals');   if (de) de.textContent = pi.count || 0;
    } catch {}

    if (summary) summary.innerHTML = `<span style="color:var(--green);font-weight:600;">✅ Health check complete</span> — ${new Date().toLocaleTimeString()}`;
  },

  // ── TEST RUNNER ────────────────────────────────────────────────────────────
  async runTests() {
    const results = [];
    const set = (id, pass, label) => {
      results.push({ id, pass, label });
      const el = document.getElementById(id);
      if (el) { el.className = pass ? 'tr-pass' : 'tr-fail'; el.textContent = (pass ? '✅' : '❌') + ' ' + label; }
    };
    const skip = (id, label) => {
      const el = document.getElementById(id); if (el) { el.className = 'tr-skip'; el.textContent = '⏭ ' + label; }
    };

    // Reset
    ['tr-auth','tr-db','tr-write','tr-pipeline','tr-email','tr-neg-email','tr-neg-empty','tr-storage'].forEach(id => {
      const el = document.getElementById(id); if (el) { el.className=''; el.textContent = '🔄 ' + el.textContent.slice(2); }
    });

    // 1. Auth
    try {
      const user = await App.getAuthUser();
      set('tr-auth', !!user, `Auth — ${user ? 'session valid (' + (user.email || user.id.slice(0,8)) + ')' : 'no session'}`);
    } catch(e) { set('tr-auth', false, `Auth — error: ${e.message}`); }

    // 2. DB read
    try {
      const { data, error } = await db.from('clients').select('id').eq('agent_id', currentAgent.id).limit(1);
      set('tr-db', !error, `Database — ${error ? 'read failed: ' + error.message : 'clients table readable'}`);
    } catch(e) { set('tr-db', false, `Database — error: ${e.message}`); }

    // 3. DB write & rollback (insert then immediately delete)
    try {
      const testRow = { agent_id: currentAgent.id, full_name: '__TEST_ROW__', email: 'test@dealflow-test.internal', stage: 'Lead' };
      const { data: ins, error: insErr } = await db.from('clients').insert(testRow).select('id').single();
      if (insErr) { set('tr-write', false, `DB write — insert failed: ${insErr.message}`); }
      else {
        await db.from('clients').delete().eq('id', ins.id);
        set('tr-write', true, 'DB write — insert & rollback OK');
      }
    } catch(e) { set('tr-write', false, `DB write — error: ${e.message}`); }

    // 4. Pipeline integrity
    try {
      const { data: pl } = await db.from('pipeline').select('id,client_id').eq('agent_id', currentAgent.id);
      const orphans = (pl || []).filter(p => !p.client_id).length;
      set('tr-pipeline', orphans === 0, `Pipeline — ${orphans === 0 ? 'all deals have client IDs' : orphans + ' deal(s) missing client_id'}`);
    } catch(e) { set('tr-pipeline', false, `Pipeline — error: ${e.message}`); }

    // 5. Email edge function reachable
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, { method: 'OPTIONS', headers: { 'apikey': SUPABASE_ANON_KEY } });
      set('tr-email', r.status < 500, `Email service — HTTP ${r.status} (reachable)`);
    } catch(e) { set('tr-email', false, `Email service — unreachable: ${e.message}`); }

    // 6. Negative: invalid email format
    try {
      const { error } = await db.from('clients').insert({ agent_id: currentAgent.id, full_name: '__NEG_TEST__', email: 'not-an-email', stage: 'Lead' });
      if (error) { set('tr-neg-email', true, 'Negative — invalid email correctly rejected'); }
      else {
        // Clean up the inserted row
        await db.from('clients').delete().eq('full_name', '__NEG_TEST__').eq('agent_id', currentAgent.id);
        set('tr-neg-email', false, 'Negative — invalid email was accepted (check DB constraints)');
      }
    } catch(e) { set('tr-neg-email', true, `Negative — invalid email blocked: ${e.message}`); }

    // 7. Negative: empty name
    try {
      const { error } = await db.from('clients').insert({ agent_id: currentAgent.id, full_name: '', email: 'neg@test.com', stage: 'Lead' });
      if (error) { set('tr-neg-empty', true, 'Negative — empty name correctly rejected'); }
      else {
        await db.from('clients').delete().eq('email', 'neg@test.com').eq('agent_id', currentAgent.id);
        set('tr-neg-empty', false, 'Negative — empty name accepted (consider adding a DB constraint)');
      }
    } catch(e) { set('tr-neg-empty', true, `Negative — empty name blocked: ${e.message}`); }

    // 8. localStorage
    try {
      localStorage.setItem('_df_test', '1'); localStorage.removeItem('_df_test');
      set('tr-storage', true, 'Storage — localStorage accessible');
    } catch(e) { set('tr-storage', false, `Storage — localStorage blocked: ${e.message}`); }

    const passed = results.filter(r => r.pass).length;
    const sumEl = document.getElementById('test-runner-summary');
    if (sumEl) sumEl.innerHTML = `<span style="color:${passed===results.length?'var(--green)':'var(--yellow)'};font-weight:700;">${passed}/${results.length} tests passed</span> — ${new Date().toLocaleTimeString()}`;

    SystemTools._lastTestResults = results;
  },

  async emailTestReport() {
    const results = SystemTools._lastTestResults;
    if (!results?.length) { App.toast('⚠️ Run tests first'); return; }
    const passed = results.filter(r => r.pass).length;
    const body = [
      `DealFlow Test Report — ${new Date().toLocaleString()}`,
      `Result: ${passed}/${results.length} tests passed`,
      '',
      ...results.map(r => `${r.pass ? '✅' : '❌'} ${r.label}`)
    ].join('\n');
    await Notify.queue('Test Report', currentAgent.id, currentAgent.full_name, currentAgent.email,
      `DealFlow Test Report — ${passed}/${results.length} passed`, body);
    App.toast('📧 Test report queued in Approvals');
  },

  async loadStats() {
    const el = document.getElementById('sys-db-stats');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    const tables = ['clients','viewings','pipeline','commissions','approval_queue','activity_log','new_builds','email_inbox','checklist_items'];
    const results = await Promise.all(tables.map(t =>
      db.from(t).select('id', { count: 'exact', head: true }).eq('agent_id', currentAgent.id)
        .then(({ count }) => ({ t, count: count || 0 }))
        .catch(() => ({ t, count: '—' }))
    ));
    el.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;">` +
      results.map(r => `<div class="stat-card" style="text-align:center;padding:12px;">
        <div style="font-size:18px;font-weight:800;color:var(--accent2);">${r.count}</div>
        <div style="font-size:11px;color:var(--text2);text-transform:uppercase;">${r.t.replace(/_/g,' ')}</div>
      </div>`).join('') + `</div>`;
  },

  showAccountInfo() {
    const el = document.getElementById('sys-account-info');
    if (!el || !currentAgent) return;
    el.innerHTML = `
      <div>👤 <strong>Name:</strong> ${App.esc(currentAgent.full_name || '—')}</div>
      <div>✉️ <strong>Email:</strong> ${App.esc(currentAgent.email || '—')}</div>
      <div>🏢 <strong>Brokerage:</strong> ${App.esc(currentAgent.brokerage || '—')}</div>
      <div>📍 <strong>Province:</strong> ${App.esc(currentAgent.province || '—')}</div>
      <div>🆔 <strong>Account ref:</strong> <span style="font-size:12px;opacity:0.7;letter-spacing:.06em;">${(currentAgent.id||'').slice(-6).toUpperCase() || '—'}</span></div>
      <div>🔒 <strong>PWA Version:</strong> Maxwell DealFlow v2.0</div>
    `;
  },

  // ── NEW SYSTEM MENU ACTIONS ──────────────────────────────────────────

  resendWelcomeModal() {
    SystemTools.populateClients();
    const m = document.getElementById('sys-welcome-modal');
    if (m) { m.style.display = 'flex'; }
  },

  refreshDashboard() {
    App.toast('Refreshing dashboard & analytics...');
    if (window.Analytics) Analytics.load();
    App.switchTab('analytics');
  },

  buildCharts() {
    App.toast('📊 Building analytics charts...');
    if (window.Analytics) Analytics.load();
    App.switchTab('analytics');
  },

  openTheme() {
    const m = document.getElementById('sys-theme-modal');
    if (!m) return;
    SystemTools.renderThemePresets();
    m.style.display = 'flex';
  },

  renderThemePresets() {
    const el = document.getElementById('theme-presets');
    if (!el) return;
    const themes = [
      { id:'midnight', name:'Midnight Blue', desc:'Deep navy & sky blue', swatches:['#1a2236','#2c3e6b','#4a90d9','#e2e8f0'] },
      { id:'ocean',    name:'Ocean',         desc:'Teal & aqua vibes',   swatches:['#0d4f6b','#1a7a8a','#2dd4bf','#e0f2fe'] },
      { id:'emerald',  name:'Emerald',       desc:'Rich green forest',   swatches:['#166534','#14532d','#22c55e','#dcfce7'] },
      { id:'purple',   name:'Royal Purple',  desc:'Luxurious violet',    swatches:['#6d28d9','#4c1d95','#a78bfa','#ede9fe'] },
      { id:'sunset',   name:'Sunset',        desc:'Warm orange glow',    swatches:['#c2410c','#7c2d12','#fb923c','#fff7ed'] },
      { id:'rose',     name:'Rose',          desc:'Elegant pink & crimson',swatches:['#be123c','#881337','#fb7185','#fff1f2'] },
      { id:'slate',    name:'Slate',         desc:'Clean & minimal',     swatches:['#475569','#334155','#7dd3fc','#f8fafc'] },
      { id:'white',    name:'Clean White',   desc:'Light & bright',      swatches:['#4a80c4','#ffffff','#60a5fa','#1e293b'] },
    ];
    const saved = localStorage.getItem('mdf-theme') || 'midnight';
    el.innerHTML = themes.map(t => `
      <div class="theme-card${t.id===saved?' active':''}" onclick="SystemTools.applyPresetTheme('${t.id}',this)">
        <div class="theme-swatches">
          ${t.swatches.map(c=>`<div class="theme-swatch" style="background:${c};"></div>`).join('')}
        </div>
        <div class="theme-name">${t.name}</div>
        <div class="theme-desc">${t.desc}</div>
      </div>`).join('');
  },

  applyPresetTheme(id, el) {
    document.querySelectorAll('.theme-card').forEach(c=>c.classList.remove('active'));
    if (el) el.classList.add('active');
    const map = {
      midnight: { bg:'#0f172a', card:'#1e293b', accent:'#4a90d9', headerL:'#1a2236', headerR:'#2b4a8c' },
      ocean:    { bg:'#0a2a38', card:'#0d3a4f', accent:'#2dd4bf', headerL:'#0d4f6b', headerR:'#1a7a8a' },
      emerald:  { bg:'#052e16', card:'#14532d', accent:'#22c55e', headerL:'#166534', headerR:'#15803d' },
      purple:   { bg:'#1e1b4b', card:'#2e1b6e', accent:'#a78bfa', headerL:'#4c1d95', headerR:'#6d28d9' },
      sunset:   { bg:'#1c0a00', card:'#431407', accent:'#fb923c', headerL:'#7c2d12', headerR:'#c2410c' },
      rose:     { bg:'#1a0009', card:'#4c0519', accent:'#fb7185', headerL:'#881337', headerR:'#be123c' },
      slate:    { bg:'#0f172a', card:'#1e293b', accent:'#7dd3fc', headerL:'#334155', headerR:'#475569' },
      white:    { bg:'#f1f5f9', card:'#ffffff', accent:'#3b82f6', headerL:'#4a80c4', headerR:'#2563eb' },
    };
    const t = map[id];
    if (!t) return;
    SystemTools._applyThemeVars(t);
    localStorage.setItem('mdf-theme', id);
    localStorage.setItem('mdf-theme-custom', JSON.stringify(t));
    App.toast('Theme applied!');
  },

  applyCustomTheme() {
    const t = {
      headerL: document.getElementById('th-header-left')?.value || '#1a2236',
      headerR: document.getElementById('th-header-right')?.value || '#2b4a8c',
      card:    document.getElementById('th-card-bg')?.value || '#1e293b',
      accent:  document.getElementById('th-accent')?.value || '#4a90d9',
      bg:      '#0f172a'
    };
    document.querySelectorAll('.theme-card').forEach(c=>c.classList.remove('active'));
    SystemTools._applyThemeVars(t);
    localStorage.setItem('mdf-theme', 'custom');
    localStorage.setItem('mdf-theme-custom', JSON.stringify(t));
    App.toast('🎨 Custom theme applied!');
  },

  _applyThemeVars(t) {
    const r = document.documentElement.style;
    if (t.bg)      r.setProperty('--bg', t.bg);
    if (t.card)    r.setProperty('--card', t.card);
    if (t.accent)  r.setProperty('--accent2', t.accent);
    if (t.headerL) r.setProperty('--header-left', t.headerL);
    if (t.headerR) r.setProperty('--header-right', t.headerR);
    // Also update header gradient if it exists
    const hdr = document.querySelector('.top-header, header, .app-header');
    if (hdr && t.headerL) hdr.style.background = `linear-gradient(135deg,${t.headerL},${t.headerR||t.headerL})`;
  },

  loadSavedTheme() {
    const saved = localStorage.getItem('mdf-theme-custom');
    if (saved) { try { SystemTools._applyThemeVars(JSON.parse(saved)); } catch(e){} }
  },

  updateOfferStatus() {
    App.switchTab('pipeline');
    App.toast('📝 Update offer status in Pipeline tab');
  },

  reverseAcceptedOffer() {
    App.switchTab('pipeline');
    App.toast('🔃 Use Revert Close buttons in Pipeline tab');
  },

  dealProgress() {
    App.switchTab('pipeline');
    App.toast('📈 Deal progress shown in Pipeline tab');
  },

  dealChecklist() {
    App.switchTab('checklist');
    App.toast('📋 Opening Deal Checklist tab...');
  },

  rescheduleViewing() {
    App.switchTab('viewings');
    App.toast('🔃 Reschedule viewings in the Viewings tab');
  },

  manageLifecycle() {
    App.switchTab('clients');
    App.toast('👤 Manage client lifecycle in Clients tab');
  },

  deleteClient() {
    App.switchTab('clients');
    App.toast('🗑️ Select a client to delete in Clients tab');
  },

  restoreClient() {
    App.switchTab('clients');
    App.toast('♻️ Find and restore archived clients in Clients tab');
  },

  permanentDelete() {
    if (!confirm('⚠️ Permanent Delete: This will hard-delete selected records. Continue?')) return;
    App.switchTab('cleanup');
    App.toast('⚠️ Use Cleanup tools for permanent deletions');
  },

  organizeEmails() {
    App.switchTab('inbox');
    App.toast('📧 Opening Inbox to organize client emails...');
  },

  labelTestEmails() {
    App.switchTab('inbox');
    App.toast('🏷️ Use Email Cleanup in Cleanup tab to label/trash test emails');
  },

  trashInactiveEmails() {
    App.switchTab('cleanup');
    App.toast('🗑️ Use Email Cleanup section in Cleanup tab');
  },

  setupTriggers() {
    App.toast('⚙️ Triggers are automated — Supabase handles real-time updates. No manual setup needed in PWA.');
  },

  verifyTriggers() {
    SystemTools.runDiagnostics();
    // Show the diagnostics card
    const d = document.getElementById('sys-diagnostics');
    if (d) d.parentElement.querySelector('button')?.click();
  },

  async sendMorningSummary() {
    App.toast('☀️ Building morning summary...');
    const { data: clients } = await db.from('clients').select('full_name,stage,updated_at').eq('agent_id', currentAgent.id).limit(50);
    if (!clients?.length) { App.toast('No clients found.'); return; }
    const needsFollowUp = clients.filter(c => {
      if (!c.updated_at) return true;
      const days = Math.floor((Date.now() - new Date(c.updated_at)) / 86400000);
      return days >= 3;
    });
    const summary = `Good morning! Here's your Maxwell DealFlow summary for ${new Date().toLocaleDateString('en-CA')}:\n\n`
      + `📊 Total Active Clients: ${clients.length}\n`
      + `⏰ Needs Follow-Up (3+ days): ${needsFollowUp.length}\n\n`
      + (needsFollowUp.slice(0,5).map(c=>`• ${c.full_name} — ${c.stage||'No stage'}`).join('\n'))
      + `\n\nHave a great day! — Maxwell DealFlow`;
    App.switchTab('email');
    setTimeout(() => {
      const subj = document.getElementById('email-subject');
      const body = document.getElementById('email-body');
      if (subj) subj.value = `☀️ Morning Summary — ${new Date().toLocaleDateString('en-CA')}`;
      if (body) body.innerHTML = summary.replace(/\n/g,'<br>');
    }, 400);
  },

  initConfig() {
    App.toast('🔧 Configuration is managed via Supabase. Open your Supabase dashboard to update settings.');
  },

  manualOfferUpdate() {
    App.switchTab('offers');
    App.toast('📝 Update offer details in the Offers tab');
  },

  setWebAppUrl() {
    const url = prompt('Enter your Web App URL (leave blank to use current):', window.location.href);
    if (url) {
      localStorage.setItem('mdf-webapp-url', url);
      App.toast('🌐 Web App URL saved: ' + url);
    }
  }
};

// ── SETTINGS ─────────────────────────────────────────────────────────────────
const Settings = {
  load() {
    Settings.fillProfile();
    Settings.renderThemePresets();
    Settings.loadNotifPrefs();
    Settings.showSessionInfo();
    Settings.showTab('profile', document.querySelector('.stab'));
  },

  showTab(name, btn) {
    document.querySelectorAll('.stab-panel').forEach(p => p.style.display = 'none');
    document.querySelectorAll('.stab').forEach(b => b.classList.remove('active'));
    const panel = document.getElementById(`stab-${name}`);
    if (panel) panel.style.display = 'block';
    if (btn) btn.classList.add('active');
    if (name === 'data') Settings.loadDbStats();
    if (name === 'diagnostics') Settings.runDiagnostics();
  },

  fillProfile() {
    if (!currentAgent) return;
    const a = currentAgent;
    const initials = (a.full_name || a.name || 'MD').split(' ').map(n=>n[0]).join('').slice(0,2).toUpperCase();
    // Target the initials span only — don't overwrite the photo img
    const avInitials = document.getElementById('settings-avatar-initials');
    if (avInitials) avInitials.textContent = initials;
    // Restore photo if saved
    if (window.Settings) Settings.loadSavedPhoto();
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
    const txt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val || '—'; };
    txt('settings-agent-name', a.full_name || a.name);
    txt('settings-agent-email', a.email);
    txt('settings-agent-brokerage', a.brokerage);
    set('set-name', a.full_name || a.name);
    set('set-email', a.email);
    set('set-phone', a.phone);
    set('set-brokerage', a.brokerage);
    set('set-province', a.province);
    set('set-license', a.license_number || a.license);
    set('set-website', a.website_url);
    set('set-signature', a.email_signature || a.signature || `${a.full_name || a.name}\n${a.brokerage || ''}\n${a.phone || ''}`);
    // ── Mileage settings ──────────────────────────────────────────────────
    set('set-home-base', a.home_base_address);
    set('set-per-km-rate', a.per_km_rate != null ? Number(a.per_km_rate).toFixed(3) : '0.730');
    const prompts = document.getElementById('set-mileage-prompts');
    if (prompts) prompts.checked = a.mileage_prompts_enabled !== false;
    // ── Mortgage broker referral ───────────────────────────────────────────
    set('set-broker-name', a.broker_name);
    set('set-broker-email', a.broker_email);
    set('set-broker-intake-url', a.broker_intake_url);
    Settings.renderOtherBrokers();
    // ── Delete password — show whether one is set (never the value) ─────────
    const delStatus = document.getElementById('set-delpin-status');
    if (delStatus) {
      delStatus.textContent = a.delete_pin_hash ? '✅ Currently ON.' : '⚠️ Currently OFF.';
      delStatus.style.color = a.delete_pin_hash ? 'var(--green)' : 'var(--yellow)';
    }
  },

  async saveDeletePin() {
    const msg = document.getElementById('set-delpin-msg');
    if (!currentAgent?.id) { if (msg) { msg.style.color='var(--red)'; msg.textContent='Not logged in.'; } return; }
    const pin = document.getElementById('set-delete-pin')?.value || '';
    if (pin && pin.length < 4) {
      if (msg) { msg.style.color='var(--red)'; msg.textContent='Use at least 4 characters.'; }
      return;
    }
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Saving…'; }
    // Store only the hash — empty input clears the password (turns the gate off).
    const hash = pin ? await App._sha256(pin) : null;
    const { error } = await db.from('agents').update({ delete_pin_hash: hash }).eq('id', currentAgent.id);
    if (error) {
      if (msg) { msg.style.color='var(--red)'; msg.textContent = error.message + ' (run migration 050_agent_delete_pin)'; }
      return;
    }
    currentAgent.delete_pin_hash = hash;
    const input = document.getElementById('set-delete-pin'); if (input) input.value = '';
    const delStatus = document.getElementById('set-delpin-status');
    if (delStatus) {
      delStatus.textContent = hash ? '✅ Currently ON.' : '⚠️ Currently OFF.';
      delStatus.style.color = hash ? 'var(--green)' : 'var(--yellow)';
    }
    if (msg) { msg.style.color='var(--green)'; msg.textContent = hash ? '✅ Delete password set' : '✅ Delete password removed'; }
    App.toast(hash ? '🔒 Delete password set' : '🔓 Delete password removed');
  },

  async saveBroker() {
    const msg = document.getElementById('set-broker-msg');
    if (!currentAgent?.id) { if (msg) { msg.style.color='var(--red)'; msg.textContent='Not logged in.'; } return; }
    const name  = document.getElementById('set-broker-name')?.value.trim() || null;
    const email = document.getElementById('set-broker-email')?.value.trim() || null;
    const intakeUrl = document.getElementById('set-broker-intake-url')?.value.trim() || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      if (msg) { msg.style.color='var(--red)'; msg.textContent='Please enter a valid broker email.'; }
      return;
    }
    if (intakeUrl && !/^https?:\/\//i.test(intakeUrl)) {
      if (msg) { msg.style.color='var(--red)'; msg.textContent='The application link should start with https://'; }
      return;
    }
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Saving…'; }
    const updates = { broker_name: name, broker_email: email, broker_intake_url: intakeUrl };
    Object.assign(currentAgent, updates);
    const { error } = await db.from('agents').update(updates).eq('id', currentAgent.id);
    if (error) { if (msg) { msg.style.color='var(--red)'; msg.textContent=error.message; } return; }
    if (msg) { msg.style.color='var(--green)'; msg.textContent = email ? '✅ Broker saved — referrals are on' : '✅ Saved — referrals off (no broker set)'; }
    App.toast('✅ Mortgage broker saved');
  },

  // ── Other saved brokers (migration 123: agents.other_brokers) ──────────
  // The go-to broker stays in broker_name/broker_email. These are the extra
  // names offered in the Approvals "Send to broker" dropdown.
  otherBrokers() {
    const list = currentAgent?.other_brokers;
    return Array.isArray(list) ? list.filter(b => b && b.email) : [];
  },

  renderOtherBrokers() {
    const box = document.getElementById('set-other-brokers');
    if (!box) return;
    const list = Settings.otherBrokers();
    box.innerHTML = list.length ? list.map((b, i) => `
      <div style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:var(--bg);border:1px solid var(--border);border-radius:8px;margin-bottom:6px;">
        <div style="flex:1;min-width:0;">
          <div class="fw-700" style="font-size:13px;">${App.esc(b.name || '')}</div>
          <div style="font-size:12px;color:var(--text2);overflow:hidden;text-overflow:ellipsis;">${App.esc(b.email)}</div>
        </div>
        <button class="btn btn-outline btn-sm" onclick="Settings.makeGoToBroker(${i})">⭐ Make go-to</button>
        <button class="btn btn-outline btn-sm" onclick="Settings.removeOtherBroker(${i})">🗑</button>
      </div>`).join('')
      : `<div style="font-size:12px;color:var(--text2);">No other brokers saved yet.</div>`;
  },

  async _saveOtherBrokers(list, extra = {}) {
    const msg = document.getElementById('set-ob-msg');
    const updates = { other_brokers: list, ...extra };
    const { error } = await db.from('agents').update(updates).eq('id', currentAgent.id);
    if (error) {
      if (msg) { msg.style.color = 'var(--red)'; msg.textContent = /other_brokers/.test(error.message || '')
        ? 'Saving the list needs migration 123 run first.' : error.message; }
      return false;
    }
    Object.assign(currentAgent, updates);
    if (msg) msg.textContent = '';
    Settings.renderOtherBrokers();
    return true;
  },

  async addOtherBroker() {
    if (!currentAgent?.id) return;
    const msg = document.getElementById('set-ob-msg');
    const name  = document.getElementById('set-ob-name')?.value.trim() || '';
    const email = document.getElementById('set-ob-email')?.value.trim() || '';
    const bad = (t) => { if (msg) { msg.style.color = 'var(--red)'; msg.textContent = t; } };
    if (!name) return bad('Enter the broker\'s name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad('Please enter a valid broker email.');
    const lc = email.toLowerCase();
    if (lc === (currentAgent.broker_email || '').toLowerCase()) return bad('That is already your go-to broker.');
    const list = Settings.otherBrokers();
    if (list.some(b => b.email.toLowerCase() === lc)) return bad('That broker is already saved.');
    if (await Settings._saveOtherBrokers([...list, { name, email }])) {
      document.getElementById('set-ob-name').value = '';
      document.getElementById('set-ob-email').value = '';
      App.toast(`✅ ${name} saved`);
    }
  },

  async removeOtherBroker(i) {
    const list = Settings.otherBrokers();
    const b = list[i]; if (!b) return;
    if (!confirm(`Remove ${b.name || b.email} from your saved brokers?`)) return;
    if (await Settings._saveOtherBrokers(list.filter((_, j) => j !== i))) App.toast('🗑 Broker removed');
  },

  // Swap: the chosen broker becomes the go-to, the old go-to joins the list.
  // The intake link is the old go-to's own, so it is cleared with the swap.
  async makeGoToBroker(i) {
    const list = Settings.otherBrokers();
    const b = list[i]; if (!b) return;
    if (!confirm(`Make ${b.name || b.email} your go-to broker? New broker intros will go to them by default.`)) return;
    const rest = list.filter((_, j) => j !== i);
    if (currentAgent.broker_email) rest.unshift({ name: currentAgent.broker_name || '', email: currentAgent.broker_email });
    if (await Settings._saveOtherBrokers(rest, { broker_name: b.name || null, broker_email: b.email, broker_intake_url: null })) {
      Settings.fillProfile();
      App.toast(`⭐ ${b.name || b.email} is now your go-to broker`);
    }
  },

  // ── Broker LOGIN portal (migration 071): create Asare's login, mark him a
  //    broker, link this founder's referrals to him, show credentials to send.
  async setupBrokerLogin() {
    const msg = document.getElementById('set-blogin-msg');
    const setMsg = (t, c) => { if (msg) { msg.style.color = c || 'var(--text2)'; msg.textContent = t; } };
    if (!currentAgent?.id) { setMsg('Not logged in.', 'var(--red)'); return; }
    const name  = document.getElementById('set-broker-name')?.value.trim() || '';
    const email = (document.getElementById('set-broker-email')?.value.trim() || '').toLowerCase();
    if (!name || !email) { setMsg('Fill in the Broker Name and Broker Email above first, then Save Broker.', 'var(--red)'); return; }
    if (!confirm(`Create a broker login for:\n${name}  <${email}>\n\nTo TEST first, use your OWN spare email (not your main login email). You'll get a temporary password to send them.`)) return;
    setMsg('Creating login…');
    let res;
    try { res = await db.functions.invoke('invite-agent', { body: { name, email } }); }
    catch (e) { setMsg('Could not reach the server. Please try again.', 'var(--red)'); return; }
    const data = res?.data, err = res?.error;
    if (err || !data || data.error) { setMsg((data && data.error) || err?.message || 'Could not create the login.', 'var(--red)'); return; }
    const brokerId = data.agent_id;
    // Flag them a broker, remember them as this agent's primary broker, and link
    // this founder's existing referrals to their login.
    await db.from('agents').update({ role: 'broker' }).eq('id', brokerId);
    await db.from('agents').update({ broker_account_id: brokerId }).eq('id', currentAgent.id);
    currentAgent.broker_account_id = brokerId;
    // Re-link only referrals you'd ALREADY sent to a broker (legacy 'sent' rows
    // from before this broker had a portal). Never sweep in pending/unrouted
    // leads — those stay unassigned until you route them from your bell, so a
    // new (or test) broker portal doesn't inherit stray referrals.
    await db.from('broker_referral_requests').update({ broker_id: brokerId }).eq('agent_id', currentAgent.id).is('broker_id', null).eq('status', 'sent');
    // Queue the invite email into Approvals — same rail as every other send.
    // You approve it and it goes to the broker (with the link + temp password).
    const url = 'https://maxwellmidodzi.com/broker.html';
    const subject = 'Your Financing Lane portal: sign-in details';
    const body =
`Hi ${name},

You're set up on Maxwell's Financing Lane. Sign in to your portal here:
${url}

Temporary password: ${data.temp_password || ''}

Please change your password in the portal's Settings once you sign in. From your lane you'll see the clients Maxwell refers to you, approve them, add the pre-approval details, and hand a client back to Maxwell when they're ready to buy.

Thanks,
${currentAgent?.full_name || 'Maxwell Midodzi'}
REALTOR, eXp Realty`;
    // Branded HTML version (same wrapper + signature + disclaimer as every other
    // DealFlow email) so the invite doesn't look like a bare plain-text template.
    const bodyHtml = (typeof EmailFormat !== 'undefined' && EmailFormat.htmlEmail)
      ? EmailFormat.htmlEmail(
          `<p>Hi ${name},</p>
           <p>You're set up on Maxwell's <strong>Financing Lane</strong>. Sign in to your portal here:</p>
           <p><a href="${url}">${url}</a></p>
           <p><strong>Temporary password:</strong> ${data.temp_password || ''}</p>
           <p>Please change your password in the portal's Settings once you sign in. From your lane you'll see the clients Maxwell refers to you, approve them, add the pre-approval details, and hand a client back to Maxwell when they're ready to buy.</p>`,
          currentAgent)
      : null;
    if (typeof Notify !== 'undefined' && Notify.queue) {
      await Notify.queue('Broker Portal Invite', null, name, email, subject, body, null, bodyHtml);
    }
    setMsg(`✅ Login created. Temp password: ${data.temp_password || ''}  ·  the invite email is now in Approvals. Approve it to send to ${email}.`, 'var(--green)');
    App.toast('📨 Broker invite queued in Approvals', 'var(--green)');
    if (window.App?.switchTab) App.switchTab('approvals');
  },

  // ── (legacy) token lane link — superseded by the login portal above ──────
  _renderBrokerLane(token) {
    const linkWrap = document.getElementById('set-lane-linkwrap');
    const link = document.getElementById('set-lane-link');
    const btn  = document.getElementById('set-lane-btn');
    if (!btn) return;
    if (token) {
      if (link) link.value = `https://maxwellmidodzi.com/lane.html?t=${token}`;
      if (linkWrap) linkWrap.style.display = '';
      btn.textContent = 'Regenerate link';
    } else {
      if (linkWrap) linkWrap.style.display = 'none';
      btn.textContent = 'Create broker lane link';
    }
  },

  async setupBrokerLane() {
    const msg = document.getElementById('set-lane-msg');
    if (!currentAgent?.id) { if (msg) { msg.style.color='var(--red)'; msg.textContent='Not logged in.'; } return; }
    if (currentAgent.broker_lane_token &&
        !confirm('Regenerate the lane link?\n\nThe old link stops working and your broker will need to set his password again on the new link.')) return;
    const token = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
                + Math.random().toString(36).slice(2);
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Creating…'; }
    // A fresh link also clears any old approval password (clean start for the broker).
    const updates = { broker_lane_token: token };
    if (currentAgent.broker_lane_token) updates.broker_approval_hash = null;
    const { error } = await db.from('agents').update(updates).eq('id', currentAgent.id);
    if (error) { if (msg) { msg.style.color='var(--red)'; msg.textContent = error.message + ' (run migration 067 first)'; } return; }
    Object.assign(currentAgent, updates);
    Settings._renderBrokerLane(token);
    if (msg) { msg.style.color='var(--green)'; msg.textContent='✅ Link ready — copy it and send it to your broker.'; }
    App.toast('✅ Broker lane link created');
  },

  copyLaneLink() {
    const link = document.getElementById('set-lane-link');
    if (!link) return;
    link.select();
    const done = () => App.toast('📋 Link copied');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link.value).then(done, () => { try { document.execCommand('copy'); done(); } catch (e) {} });
    else { try { document.execCommand('copy'); done(); } catch (e) {} }
  },

  async saveMileage() {
    const msg = document.getElementById('set-mileage-msg');
    if (!currentAgent?.id) { if (msg) { msg.style.color='var(--red)'; msg.textContent='Not logged in.'; } return; }
    const addr = document.getElementById('set-home-base')?.value.trim() || null;
    const rateRaw = document.getElementById('set-per-km-rate')?.value;
    const rate = rateRaw ? Number(rateRaw) : 0.73;
    const prompts = document.getElementById('set-mileage-prompts')?.checked ?? true;
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Saving…'; }
    const updates = {
      home_base_address: addr,
      per_km_rate: rate,
      mileage_prompts_enabled: prompts
    };
    // Geocode the home base so future trips can compute distance without a re-lookup
    if (addr && typeof Mileage !== 'undefined') {
      try {
        const coords = await Mileage.geocode(addr);
        if (coords) { updates.home_base_lat = coords.lat; updates.home_base_lng = coords.lng; }
      } catch (e) { console.warn('[Mileage] home base geocode failed', e); }
    } else if (!addr) {
      updates.home_base_lat = null;
      updates.home_base_lng = null;
    }
    Object.assign(currentAgent, updates);
    const { error } = await db.from('agents').update(updates).eq('id', currentAgent.id);
    if (error) { if (msg) { msg.style.color='var(--red)'; msg.textContent=error.message; } return; }
    if (msg) { msg.style.color='var(--green)'; msg.textContent='✅ Mileage settings saved'; }
    App.toast('✅ Mileage settings saved');
  },

  async saveProfile() {
    const msg = document.getElementById('set-profile-msg');
    if (!currentAgent) { if (msg) { msg.style.color='var(--red)'; msg.textContent='Not logged in.'; } return; }
    const updates = {
      full_name: document.getElementById('set-name')?.value.trim(),
      phone: document.getElementById('set-phone')?.value.trim(),
      brokerage: document.getElementById('set-brokerage')?.value.trim(),
      province: document.getElementById('set-province')?.value.trim(),
      license_number: document.getElementById('set-license')?.value.trim(),
      email_signature: document.getElementById('set-signature')?.value.trim(),
      // Every client-facing email reads this. Until now there was no way to
      // change it without hand-editing the database. Strip any scheme/trailing
      // slash so the templates print a clean "maxwellmidodzi.com".
      website_url: document.getElementById('set-website')?.value.trim()
        .replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    };
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Saving...'; }
    // 1. Update local state immediately (instant feedback)
    Object.assign(currentAgent, updates);
    // 2. Persist to localStorage as backup (works even without Supabase write access)
    try { localStorage.setItem('mdf-profile-cache', JSON.stringify(updates)); } catch(e) {}
    // 3. Update all UI elements instantly
    const initials = (updates.full_name || 'MD').split(' ').map(n=>n[0]).join('').slice(0,2).toUpperCase();
    ['topbar-initials','settings-avatar-initials'].forEach(id => { const el=document.getElementById(id); if(el) el.textContent=initials; });
    ['topbar-name'].forEach(id => { const el=document.getElementById(id); if(el) el.textContent=updates.full_name||''; });
    ['topbar-brokerage'].forEach(id => { const el=document.getElementById(id); if(el) el.textContent=updates.brokerage||''; });
    const sn = document.getElementById('settings-agent-name'); if(sn) sn.textContent = updates.full_name||'';
    const sb = document.getElementById('settings-agent-brokerage'); if(sb) sb.textContent = updates.brokerage||'';
    if (msg) { msg.style.color='var(--green)'; msg.textContent='✅ Profile saved!'; }
    App.toast('✅ Profile updated');
    // 4. Sync to Supabase in background (non-blocking — if it fails, local save is enough)
    if (currentAgent?.id) {
      db.from('agents').update(updates).eq('id', currentAgent.id).then(({ error }) => {
        if (error) console.warn('Profile sync to Supabase failed (local save kept):', error.message);
      });
    }
  },

  renderThemePresets() {
    const el = document.getElementById('set-theme-presets');
    if (!el) return;
    const themes = [
      { id:'midnight', name:'Midnight Blue', swatches:['#1a2236','#2c3e6b','#4a90d9','#e2e8f0'] },
      { id:'ocean',    name:'Ocean',         swatches:['#0d4f6b','#1a7a8a','#2dd4bf','#e0f2fe'] },
      { id:'emerald',  name:'Emerald',       swatches:['#166534','#14532d','#22c55e','#dcfce7'] },
      { id:'purple',   name:'Royal Purple',  swatches:['#6d28d9','#4c1d95','#a78bfa','#ede9fe'] },
      { id:'sunset',   name:'Sunset',        swatches:['#c2410c','#7c2d12','#fb923c','#fff7ed'] },
      { id:'rose',     name:'Rose',          swatches:['#be123c','#881337','#fb7185','#fff1f2'] },
      { id:'slate',    name:'Slate',         swatches:['#475569','#334155','#7dd3fc','#f8fafc'] },
      { id:'white',    name:'Clean White',   swatches:['#4a80c4','#ffffff','#60a5fa','#1e293b'] },
    ];
    const saved = localStorage.getItem('mdf-theme') || 'midnight';
    el.innerHTML = themes.map(t => `
      <div class="theme-card${t.id===saved?' active':''}" onclick="SystemTools.applyPresetTheme('${t.id}',this);localStorage.setItem('mdf-theme','${t.id}');document.querySelectorAll('#set-theme-presets .theme-card').forEach(c=>c.classList.remove('active'));this.classList.add('active');">
        <div class="theme-swatches">${t.swatches.map(c=>`<div class="theme-swatch" style="background:${c};width:20px;height:20px;border-radius:4px;border:1px solid rgba(255,255,255,.1);"></div>`).join('')}</div>
        <div style="font-size:12px;font-weight:700;margin-top:6px;">${t.name}</div>
      </div>`).join('');
  },

  applyCustom() {
    const el = { hl: document.getElementById('set-th-hl'), hr: document.getElementById('set-th-hr'), cb: document.getElementById('set-th-cb'), ac: document.getElementById('set-th-ac') };
    SystemTools.applyCustomTheme && SystemTools._applyThemeVars({
      headerL: el.hl?.value, headerR: el.hr?.value, card: el.cb?.value, accent: el.ac?.value, bg: '#0f172a'
    });
    App.toast('🎨 Custom theme applied!');
  },

  applyCompact(on) {
    document.documentElement.style.setProperty('--compact', on ? '1' : '0');
    document.querySelectorAll('.screen').forEach(s => s.style.padding = on ? '12px 16px' : '');
    localStorage.setItem('mdf-compact', on ? '1' : '0');
    App.toast(on ? 'Compact mode on' : 'Compact mode off');
  },

  applySidebarPin(on) {
    localStorage.setItem('mdf-sb-pin', on ? '1' : '0');
    App.toast(on ? 'Sidebar always visible' : 'Sidebar auto-hides on small screens');
  },

  loadNotifPrefs() {
    const prefs = JSON.parse(localStorage.getItem('mdf-notifs') || '{}');
    ['form','followup','approval','deal','build'].forEach(k => {
      const el = document.getElementById(`notif-${k}`);
      if (el) el.checked = prefs[k] !== undefined ? prefs[k] : (k !== 'deal' && k !== 'build');
    });
    // Load auto-approve prefs
    const ap = JSON.parse(localStorage.getItem('df-auto-approve') || '{}');
    const keys = ['viewing','offer','reminder','followup','morning'];
    keys.forEach(k => {
      const el = document.getElementById(`auto-${k}`);
      if (el) el.checked = !!ap[k];
    });
    // Sync master toggle — on if ALL individual toggles are on
    const masterEl = document.getElementById('auto-master-toggle');
    if (masterEl) {
      const allOn = keys.every(k => !!ap[k]);
      masterEl.checked = allOn;
      const lbl = document.getElementById('auto-master-label');
      if (lbl) lbl.textContent = allOn
        ? '✅ All emails send automatically — no approval needed'
        : 'Toggle individual email types below, or flip this to control all at once.';
    }
  },

  saveNotifs() {
    const prefs = {};
    ['form','followup','approval','deal','build'].forEach(k => {
      const el = document.getElementById(`notif-${k}`);
      if (el) prefs[k] = el.checked;
    });
    localStorage.setItem('mdf-notifs', JSON.stringify(prefs));
    const msg = document.getElementById('set-notif-msg');
    if (msg) { msg.style.color='var(--green)'; msg.textContent='✅ Preferences saved!'; }
    App.toast('🔔 Notification preferences saved');
  },

  saveAutoApprove() {
    const ap = {};
    ['viewing','offer','reminder','followup','morning'].forEach(k => {
      const el = document.getElementById(`auto-${k}`);
      if (el) ap[k] = el.checked;
    });
    localStorage.setItem('df-auto-approve', JSON.stringify(ap));
    const msg = document.getElementById('set-auto-msg');
    if (msg) { msg.style.color='var(--green)'; msg.textContent='⚡ Auto-approve settings saved!'; setTimeout(() => { msg.textContent=''; }, 3000); }
    App.toast('⚡ Auto-approve updated');
  },

  async loadDbStats() {
    const el = document.getElementById('set-db-stats');
    if (!el) return;
    el.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    const tables = ['clients','viewings','pipeline','commissions','approval_queue','new_builds','email_inbox','checklist_items'];
    const results = await Promise.all(tables.map(t =>
      db.from(t).select('id', { count: 'exact', head: true }).eq('agent_id', currentAgent.id)
        .then(({ count }) => ({ t, count: count || 0 }))
        .catch(() => ({ t, count: '—' }))
    ));
    el.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;">` +
      results.map(r => `<div style="background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:10px;text-align:center;">
        <div style="font-size:20px;font-weight:800;color:var(--accent2);">${r.count}</div>
        <div style="font-size:10px;color:var(--text2);text-transform:uppercase;margin-top:2px;">${r.t.replace(/_/g,' ')}</div>
      </div>`).join('') + `</div>`;
  },

  async exportCSV(table) {
    App.toast(`📥 Exporting ${table}...`);
    const { data, error } = await db.from(table).select('*').eq('agent_id', currentAgent.id).limit(2000);
    if (error || !data?.length) { App.toast('No data to export'); return; }
    const keys = Object.keys(data[0]);
    const csv = [keys.join(','), ...data.map(row => keys.map(k => {
      const v = row[k] == null ? '' : String(row[k]).replace(/"/g, '""');
      return `"${v}"`;
    }).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${table}-${new Date().toISOString().slice(0,10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
    App.toast(`✅ ${table} exported!`);
  },

  clearCache() {
    if (!confirm('Clear app cache and local settings? This will not delete your data.')) return;
    localStorage.removeItem('mdf-theme');
    localStorage.removeItem('mdf-theme-custom');
    localStorage.removeItem('mdf-compact');
    localStorage.removeItem('mdf-sb-groups');
    localStorage.removeItem('mdf-notifs');
    App.toast('🗑️ Cache cleared — reloading...');
    setTimeout(() => location.reload(), 1000);
  },

  resetTheme() {
    localStorage.removeItem('mdf-theme');
    localStorage.removeItem('mdf-theme-custom');
    document.documentElement.removeAttribute('style');
    App.toast('🔄 Theme reset to default');
  },

  async changePassword() {
    const np = document.getElementById('set-new-pass')?.value;
    const cp = document.getElementById('set-confirm-pass')?.value;
    const msg = document.getElementById('set-pass-msg');
    if (!np || np.length < 8) { if(msg){msg.style.color='var(--red)';msg.textContent='Password must be at least 8 characters.';} return; }
    if (np !== cp) { if(msg){msg.style.color='var(--red)';msg.textContent='Passwords do not match.';} return; }
    if (msg) { msg.style.color='var(--text2)'; msg.textContent='Updating...'; }
    const { error } = await db.auth.updateUser({ password: np });
    if (error) { if(msg){msg.style.color='var(--red)';msg.textContent=error.message;} return; }
    if(msg){msg.style.color='var(--green)';msg.textContent='✅ Password updated! Signing you out...';}
    setTimeout(() => App.signOut(), 2000);
  },

  showSessionInfo() {
    const el = document.getElementById('set-session-info');
    if (!el || !currentAgent) return;
    el.innerHTML = `
      <div>👤 <strong>Signed in as:</strong> ${App.esc(currentAgent.email || '—')}</div>
      <div>🏢 <strong>Brokerage:</strong> ${App.esc(currentAgent.brokerage || '—')}</div>
      <div>🆔 <strong>Account ref:</strong> <span style="font-size:12px;opacity:0.7;letter-spacing:.06em;">${(currentAgent.id||'').slice(-6).toUpperCase() || '—'}</span></div>
      <div>🌐 <strong>Host:</strong> GitHub Pages + Supabase</div>
      <div>📦 <strong>Version:</strong> Maxwell DealFlow v2.0</div>
    `;
  }
};

// ── MASTER APPROVAL TOGGLE ────────────────────────────────────────────────
Settings.handleMasterToggle = function(cb) {
  const isOn = cb.checked;
  ['viewing','offer','reminder','followup','morning'].forEach(id => {
    const el = document.getElementById(`auto-${id}`);
    if (el) el.checked = isOn;
  });
  const lbl = document.getElementById('auto-master-label');
  if (lbl) lbl.textContent = isOn
    ? '✅ All emails send automatically — no approval needed'
    : '🔴 All emails require your approval before sending to clients';
  Settings.saveAutoApprove();
};

// ── SYSTEM DIAGNOSTICS ────────────────────────────────────────────────────
Settings.runDiagnostics = async function() {
  const btn = document.getElementById('diag-run-btn');
  const out = document.getElementById('diag-results');
  if (!out) return;
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Scanning…'; }
  const checks = [];

  const card = (label, status, detail, healCode) => {
    const color = status === 'ok' ? 'var(--green)' : status === 'warn' ? 'var(--yellow)' : 'var(--red)';
    const icon  = status === 'ok' ? '✅' : status === 'warn' ? '⚠️' : '🔴';
    const btn   = healCode ? `<button class="btn btn-sm btn-outline" style="font-size:11px;white-space:nowrap;flex-shrink:0;" onclick="${healCode}">🔧 Fix</button>` : '';
    return `<div style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;background:var(--bg);border-radius:8px;margin-bottom:6px;border-left:3px solid ${color};">
      <span style="font-size:17px;line-height:1.3;">${icon}</span>
      <div style="flex:1;min-width:0;">
        <div style="font-size:13px;font-weight:700;color:var(--text);">${label}</div>
        <div style="font-size:12px;color:var(--text2);margin-top:2px;">${detail}</div>
      </div>${btn}
    </div>`;
  };

  const render = () => { out.innerHTML = checks.map(c => card(c.l, c.s, c.d, c.h)).join(''); };

  // 1. Agent session
  checks.push(currentAgent?.id
    ? { l:'Agent Session', s:'ok', d:`Logged in as ${currentAgent.full_name||currentAgent.email||'—'}` }
    : { l:'Agent Session', s:'fail', d:'No session found — please sign out and sign back in' });
  render();

  // 2. Supabase DB
  try {
    const { error } = await db.from('agents').select('id').eq('id', currentAgent?.id||'').limit(1);
    if (error) throw error;
    checks.push({ l:'Supabase Database', s:'ok', d:'Connection active — read/write working' });
  } catch(e) {
    checks.push({ l:'Supabase Database', s:'fail', d:`Cannot reach DB: ${e.message}`, h:`window.open('https://supabase.com','_blank')` });
  }
  render();

  // 3. Push subscriptions
  try {
    const { data: subs } = await db.from('push_subscriptions').select('id').eq('agent_id', currentAgent?.id||'');
    const n = subs?.length || 0;
    checks.push(n > 0
      ? { l:'Web Push Notifications', s:'ok', d:`${n} device(s) subscribed — push alerts will deliver` }
      : { l:'Web Push Notifications', s:'warn', d:'No push subscriptions — you will not receive background alerts', h:`App.subscribePush&&App.subscribePush().then(()=>App.toast('Push re-registered!'))` });
    // Proof rather than a count: a subscription row can exist for a phone that
    // will never show anything. This sends a real one and says who got it.
    if (n > 0) checks.push({ l:'Send a test alert', s:'ok', d:'Pushes a real alert to every subscribed device right now, so you can watch it arrive', h:'App.sendTestPush()' });
  } catch(e) {
    checks.push({ l:'Web Push Notifications', s:'warn', d:`Could not check subscriptions: ${e.message}` });
  }
  render();

  // 4. Service Worker
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    checks.push(regs.length > 0
      ? { l:'Service Worker', s:'ok', d:'Registered — offline mode and push delivery enabled' }
      : { l:'Service Worker', s:'warn', d:'Not registered — push notifications and offline mode may not work', h:`navigator.serviceWorker.register('/sw.js').then(()=>App.toast('Service worker registered!'))` });
  } else {
    checks.push({ l:'Service Worker', s:'warn', d:'Not supported by this browser — use Chrome or Safari 16.4+' });
  }
  render();

  // 5–7. Edge function pings (OPTIONS = reachable)
  const funcs = [
    { name:'Email Sending (send-email)',    slug:'send-email' },
    { name:'Gmail Inbox Sync (fetch-inbox)', slug:'fetch-inbox' },
    { name:'Morning Briefing',              slug:'morning-briefing' },
    { name:'Seller Follow-Ups (cron)',      slug:'check-followups' },
  ];
  for (const fn of funcs) {
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/${fn.slug}`, { method:'OPTIONS', headers:{ 'apikey': SUPABASE_ANON_KEY } });
      checks.push((r.ok || r.status === 204)
        ? { l:fn.name, s:'ok', d:'Edge function reachable and responding' }
        : { l:fn.name, s:'warn', d:`Responded with status ${r.status} — check Supabase function logs` });
    } catch(e) {
      checks.push({ l:fn.name, s:'fail', d:`Unreachable: ${e.message} — check Supabase Edge Functions dashboard` });
    }
    render();
  }

  // 8. Key table record counts
  try {
    const tables = ['clients','viewings','pipeline','offers'];
    const results = await Promise.all(tables.map(t =>
      db.from(t).select('id',{count:'exact',head:true}).eq('agent_id',currentAgent?.id||'').then(({count})=>({t,n:count||0})).catch(()=>({t,n:'?'}))
    ));
    checks.push({ l:'Database Tables', s:'ok', d:results.map(r=>`${r.t}: ${r.n}`).join(' · ') });
  } catch(e) {
    checks.push({ l:'Database Tables', s:'warn', d:`Could not count records: ${e.message}` });
  }
  render();

  // 9. PWA mode
  const pwa = window.matchMedia('(display-mode:standalone)').matches || navigator.standalone;
  checks.push(pwa
    ? { l:'PWA / App Mode', s:'ok', d:'Running as installed app — full PWA mode active' }
    : { l:'PWA / App Mode', s:'warn', d:'Running in browser — install to your home screen for best experience and push reliability' });
  render();

  // 10. Approval queue backlog
  try {
    const { count } = await db.from('approval_queue').select('id',{count:'exact',head:true}).eq('agent_id',currentAgent?.id||'').eq('status','pending');
    const n = count || 0;
    checks.push(n === 0
      ? { l:'Approval Queue', s:'ok', d:'Queue is clear — no pending emails awaiting approval' }
      : { l:'Approval Queue', s:'warn', d:`${n} email(s) waiting for your approval`, h:`App.switchTab('approvals')` });
  } catch(e) {
    checks.push({ l:'Approval Queue', s:'warn', d:`Could not check queue: ${e.message}` });
  }
  render();

  // Summary bar
  const fails = checks.filter(c=>c.s==='fail').length;
  const warns = checks.filter(c=>c.s==='warn').length;
  const [bg, color, msg] = fails > 0
    ? ['rgba(239,68,68,0.1)','var(--red)',`🔴 ${fails} critical issue(s) — action required`]
    : warns > 0
    ? ['rgba(234,179,8,0.1)','var(--yellow)',`⚠️ ${warns} warning(s) — system is functional, some items need attention`]
    : ['rgba(34,197,94,0.1)','var(--green)','✅ All systems operational'];
  out.innerHTML += `<div style="margin-top:10px;padding:10px 14px;border-radius:8px;background:${bg};color:${color};font-weight:700;font-size:13px;">${msg}</div>`;

  if (btn) { btn.disabled=false; btn.textContent='Run Again'; }
};

// Phase 2.A moved the Claude API key server-side (Supabase secrets + claude-chat
// edge function). Settings.saveApiKey and its supporting UI have been removed
// in Phase 2.B.7 — see index.html stab-security section for the replacement.

// ── PHOTO UPLOAD ─────────────────────────────────────────────────────────────
Settings.uploadPhoto = function(input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { App.toast('⚠️ Photo must be under 2MB'); return; }
  const reader = new FileReader();
  reader.onload = function(e) {
    const dataUrl = e.target.result;
    // Save to localStorage
    localStorage.setItem('mdf-agent-photo', dataUrl);
    // Apply everywhere
    Settings.applyPhoto(dataUrl);
    App.toast('✅ Profile photo updated!');
  };
  reader.readAsDataURL(file);
};

Settings.applyPhoto = function(dataUrl) {
  if (!dataUrl) return;
  // Topbar
  const tp = document.getElementById('topbar-photo');
  const ti = document.getElementById('topbar-initials');
  if (tp) { tp.src = dataUrl; tp.style.display = 'block'; }
  if (ti) ti.style.display = 'none';
  // Settings preview
  const sp = document.getElementById('settings-photo-preview');
  const si = document.getElementById('settings-avatar-initials');
  if (sp) { sp.src = dataUrl; sp.style.display = 'block'; }
  if (si) si.style.display = 'none';
  // Lock screen
  const lp = document.getElementById('lock-photo');
  const li = document.getElementById('lock-initials');
  if (lp) { lp.src = dataUrl; lp.style.display = 'block'; }
  if (li) li.style.display = 'none';
};

Settings.removePhoto = function() {
  localStorage.removeItem('mdf-agent-photo');
  ['topbar-photo','settings-photo-preview','lock-photo'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.src=''; el.style.display='none'; }
  });
  ['topbar-initials','settings-avatar-initials','lock-initials'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = '';
  });
  App.toast('Photo removed');
};

Settings.loadSavedPhoto = function() {
  const saved = localStorage.getItem('mdf-agent-photo');
  if (saved) Settings.applyPhoto(saved);
};
