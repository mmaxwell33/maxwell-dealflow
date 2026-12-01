// js/today.js
// The Today screen (Step 6): the home screen, filled by itself, nothing to
// type. Sections hide when empty.
//   1. Waiting on you: Approvals waiting (and held), and emails from clients
//      and their contacts in the last 14 days not yet answered in the thread.
//   2. Today: today's viewings, listing showings and appointments, by time.
//   3. This week: deal deadlines and offer response times, next 7 days.
//   4. Home anniversaries this week: a reminder for Maxwell only. Nothing is
//      sent or drafted.
// Overview and Briefing stay where they are until Maxwell approves removing
// them. All dates are local 'YYYY-MM-DD' strings, never UTC.
// The pure rules (top half) are unit tested in tests/unit/today.test.js.

const Today = {
  WINDOW_DAYS: 7,
  REPLY_DAYS: 14,
  DEAD_STAGES: ['Closed', 'Fell Through', 'Withdrawn'],

  // ── Pure rules ────────────────────────────────────────────────────────────
  ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; },

  addDays(s, n) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n)).toISOString().slice(0, 10);
  },

  day(v) { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || '')); return m ? m[1] : null; },

  inWindow(s, today, days = Today.WINDOW_DAYS) {
    const d = Today.day(s);
    return !!d && d >= today && d <= Today.addDays(today, days - 1);
  },

  // 'Today', 'Tomorrow', or 'Thu 3 Dec'
  dayLabel(s, today) {
    const d = Today.day(s);
    if (!d) return '';
    if (d === today) return 'Today';
    if (d === Today.addDays(today, 1)) return 'Tomorrow';
    const dt = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)));
    return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()]} ${dt.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dt.getUTCMonth()]}`;
  },

  // '17:00:00' -> '5:00 PM'
  time12(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (!m) return '';
    const h = +m[1];
    return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
  },

  // Deal deadlines in the next 7 days, sorted. Cleared conditions and skipped
  // steps are left out; a 'blocked' condition still shows (it needs action).
  dealDeadlines(deals, today) {
    const out = [];
    for (const d of deals || []) {
      if (!d || d.archived_at || Today.DEAD_STAGES.includes(d.stage)) continue;
      const add = (date, label, skip) => {
        if (skip || !Today.inWindow(date, today)) return;
        out.push({ date: Today.day(date), label, dealId: d.id, who: d.client_name || '', address: d.property_address || '' });
      };
      add(d.financing_date || d.financing_deadline, 'Financing condition', d.financing_status === 'cleared');
      add(d.inspection_date || d.inspection_deadline, 'Inspection condition', d.inspection_skipped || d.inspection_status === 'cleared');
      add(d.sale_condition_date, 'Sale of their home', d.sale_status === 'cleared');
      add(d.deposit_due_date, 'Deposit due', d.deposit_paid || d.deposit_status === 'cleared');
      add(d.walkthrough_date, 'Walk-through', d.walkthrough_skipped);
      add(d.closing_date, 'Closing', false);
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
  },

  // Offer response times in the next 7 days: the seller's response due, and
  // the irrevocable date from the offer terms. offers still open only.
  offerTimes(offers, today) {
    const open = ['Submitted', 'Countered', 'Conditions'];
    const out = [];
    for (const o of offers || []) {
      if (!o || !open.includes(o.status)) continue;
      const base = { offerId: o.id, who: o.client_name || '', address: o.property_address || '' };
      if (o.seller_response_due) {
        const dt = new Date(o.seller_response_due);
        if (!isNaN(dt)) {
          const date = Today.ymd(dt);
          if (Today.inWindow(date, today)) out.push({ ...base, date, label: 'Seller response due', time: Today.time12(`${dt.getHours()}:${String(dt.getMinutes()).padStart(2, '0')}`) });
        }
      }
      const t = o.offer_terms || {};
      if (t.irrevocable_date && Today.inWindow(t.irrevocable_date, today)) {
        out.push({ ...base, date: Today.day(t.irrevocable_date), label: 'Offer irrevocable until', time: Today.time12(t.irrevocable_time) });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  },

  // Closing anniversaries in the next 7 days, 1 year or more. A 29 February
  // closing is remembered on 28 February in other years.
  anniversaries(closedDeals, today) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < Today.WINDOW_DAYS; i++) {
      const day = Today.addDays(today, i);
      const y = +day.slice(0, 4), md = day.slice(5);
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      for (const d of closedDeals || []) {
        const c = Today.day(d && d.closing_date);
        if (!c || seen.has(d.id)) continue;
        const cmd = c.slice(5) === '02-29' && !leap ? '02-28' : c.slice(5);
        const years = y - +c.slice(0, 4);
        if (cmd === md && years >= 1) {
          seen.add(d.id);
          out.push({ date: day, years, dealId: d.id, who: d.client_name || '', address: d.property_address || '' });
        }
      }
    }
    return out;
  },

  // Emails from known people (clients and their contacts) that have no reply
  // from Maxwell later in the same thread. One line per thread, newest first.
  needsReply(received, sent, knownEmails) {
    const known = new Set((knownEmails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean));
    const lastSent = {};
    for (const s of sent || []) {
      const t = s.gmail_thread_id; if (!t) continue;
      const when = String(s.gmail_internal_date || s.created_at || '');
      if (!lastSent[t] || when > lastSent[t]) lastSent[t] = when;
    }
    const byThread = {};
    for (const r of received || []) {
      const from = String(r.sender_email || '').trim().toLowerCase();
      if (!known.has(from)) continue;
      const t = r.gmail_thread_id || `msg:${r.id}`;
      const when = String(r.gmail_internal_date || r.created_at || '');
      if (lastSent[t] && lastSent[t] > when) continue;              // answered after it
      if (!byThread[t] || when > byThread[t].when) byThread[t] = { when, id: r.id, from: r.sender_name || r.sender_email, subject: r.subject || '(no subject)' };
    }
    return Object.values(byThread).sort((a, b) => b.when.localeCompare(a.when));
  },

  // Today's viewings, listing showings and appointments, by time
  agenda(viewings, showings, meetings) {
    const items = [];
    for (const v of viewings || []) {
      if (v.viewing_status === 'Cancelled') continue;
      items.push({ time: String(v.viewing_time || ''), kind: 'Viewing', what: v.property_address || '', who: v.clients?.full_name || '', tab: 'viewings' });
    }
    for (const s of showings || []) {
      if (/cancel/i.test(s.status || '')) continue;
      items.push({ time: String(s.showing_time || ''), kind: 'Showing on your listing', what: s.showing_agent ? `${s.showing_agent}${s.brokerage ? ', ' + s.brokerage : ''}` : '', who: '', tab: 'listings' });
    }
    for (const m of meetings || []) {
      items.push({ time: String(m.meeting_time || ''), kind: m.kind === 'builder' ? 'Builder meeting' : m.kind === 'prep_visit' ? 'Prep visit' : 'Appointment', what: m.location || m.purpose || '', who: m.client_name || m.builder_name || '', tab: 'calendar' });
    }
    // No time sorts last
    return items.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  },

  // ── UI ────────────────────────────────────────────────────────────────────
  esc(s) { return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); },

  async load() {
    const el = document.getElementById('today-body');
    if (!el || !currentAgent?.id) return;
    const agentId = currentAgent.id;
    const today = Today.ymd(new Date());
    const since = new Date(Date.now() - Today.REPLY_DAYS * 86400000).toISOString();
    const safe = async (p) => { try { const { data } = await p; return data || []; } catch (_) { return []; } };

    const [approvals, deals, offers, closed, clients, contacts, received, sent, showings, meetings] = await Promise.all([
      safe(db.from('approval_queue').select('id, status').eq('agent_id', agentId).in('status', ['Pending', 'Held'])),
      safe(db.from('pipeline').select('id, client_name, property_address, stage, archived_at, financing_date, financing_deadline, financing_status, inspection_date, inspection_deadline, inspection_skipped, inspection_status, sale_condition_date, sale_status, deposit_due_date, deposit_paid, deposit_status, walkthrough_date, walkthrough_skipped, closing_date')
        .eq('agent_id', agentId).is('archived_at', null)),
      safe(db.from('offers').select('id, client_name, property_address, status, seller_response_due, offer_terms').eq('agent_id', agentId).in('status', ['Submitted', 'Countered', 'Conditions'])),
      safe(db.from('pipeline').select('id, client_name, property_address, closing_date').eq('agent_id', agentId).eq('stage', 'Closed').not('closing_date', 'is', null)),
      safe(db.from('clients').select('id, email').eq('agent_id', agentId)),
      safe(db.from('client_contacts').select('email').eq('agent_id', agentId)),
      safe(db.from('email_inbox').select('id, sender_name, sender_email, subject, gmail_thread_id, gmail_internal_date, created_at').eq('agent_id', agentId).eq('direction', 'received').gte('created_at', since).order('created_at', { ascending: false }).limit(300)),
      safe(db.from('email_inbox').select('gmail_thread_id, gmail_internal_date, created_at').eq('agent_id', agentId).eq('direction', 'sent').gte('created_at', since).limit(300)),
      safe(db.from('listing_showings').select('showing_time, showing_agent, brokerage, status').eq('agent_id', agentId).eq('showing_date', today)),
      safe(db.from('meetings').select('meeting_time, kind, location, purpose, client_name, builder_name').eq('agent_id', agentId).eq('meeting_date', today)),
    ]);
    // viewings has no agent_id: scoped through this agent's clients
    const clientIds = clients.map(c => c.id);
    const viewings = clientIds.length
      ? await safe(db.from('viewings').select('viewing_time, property_address, viewing_status, clients(full_name)').in('client_id', clientIds).eq('viewing_date', today))
      : [];

    const pending = approvals.filter(a => a.status === 'Pending').length;
    const held = approvals.filter(a => a.status === 'Held').length;
    const replies = Today.needsReply(received, sent, [...clients.map(c => c.email), ...contacts.map(c => c.email)]);
    const agenda = Today.agenda(viewings, showings, meetings);
    const week = [...Today.dealDeadlines(deals, today), ...Today.offerTimes(offers, today)]
      .sort((a, b) => a.date.localeCompare(b.date));
    const homes = Today.anniversaries(closed, today);
    Today.render({ today, pending, held, replies, agenda, week, homes });
  },

  render(s) {
    const el = document.getElementById('today-body');
    if (!el) return;
    const e = Today.esc;
    const parts = [];
    const now = new Date();
    const hello = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';
    const first = String(currentAgent?.name || '').split(' ')[0];

    if (s.pending || s.held || s.replies.length) {
      parts.push(`<div class="card td-card"><div class="td-h">Waiting on you</div>
        ${s.pending || s.held ? `<button class="td-row" onclick="App.switchTab('approvals')">
          <span class="td-l">📨 ${s.pending ? `${s.pending} email${s.pending === 1 ? '' : 's'} to approve` : ''}${s.pending && s.held ? ', ' : ''}${s.held ? `${s.held} held` : ''}</span><span class="td-go">Approvals ›</span></button>` : ''}
        ${s.replies.slice(0, 5).map(r => `<button class="td-row" onclick="App.switchTab('inbox')">
          <span class="td-l">✉️ <strong>${e(r.from)}</strong> · ${e(r.subject)}</span><span class="td-go">Reply ›</span></button>`).join('')}
        ${s.replies.length > 5 ? `<div class="op-sub">and ${s.replies.length - 5} more in Inbox</div>` : ''}
      </div>`);
    }
    if (s.agenda.length) {
      parts.push(`<div class="card td-card"><div class="td-h">Today</div>
        ${s.agenda.map(a => `<button class="td-row" onclick="App.switchTab('${a.tab}')">
          <span class="td-time">${e(Today.time12(a.time) || 'Any time')}</span>
          <span class="td-l"><strong>${e(a.kind)}</strong>${a.what ? ` · ${e(a.what)}` : ''}${a.who ? ` · ${e(a.who)}` : ''}</span></button>`).join('')}
      </div>`);
    }
    if (s.week.length) {
      parts.push(`<div class="card td-card"><div class="td-h">This week</div>
        ${s.week.map(w => `<button class="td-row" onclick="App.switchTab('${w.offerId ? 'offers' : 'pipeline'}')">
          <span class="td-time">${e(Today.dayLabel(w.date, s.today))}</span>
          <span class="td-l"><strong>${e(w.label)}</strong>${w.time ? ` ${e(w.time)}` : ''} · ${e(w.who)}${w.address ? ` · ${e(w.address)}` : ''}</span></button>`).join('')}
      </div>`);
    }
    if (s.homes.length) {
      parts.push(`<div class="card td-card"><div class="td-h">Home anniversaries this week</div>
        ${s.homes.map(h => `<div class="td-row" style="cursor:default;">
          <span class="td-time">${e(Today.dayLabel(h.date, s.today))}</span>
          <span class="td-l">🏡 <strong>${e(h.who)}</strong>, ${h.years} year${h.years === 1 ? '' : 's'} in their home${h.address ? ` · ${e(h.address)}` : ''}</span></div>`).join('')}
        <div class="op-sub">A reminder for you. Nothing is sent.</div>
      </div>`);
    }
    el.innerHTML = `
      <div class="td-hello">${e(hello)}${first ? ', ' + e(first) : ''}</div>
      <div class="op-sub" style="margin-bottom:12px;">${e(Today.dayLabel(s.today, '0000-00-00'))}${parts.length ? '' : '. Nothing needs you today.'}</div>
      ${parts.join('')}`;
  },
};

if (typeof window !== 'undefined') window.Today = Today;
