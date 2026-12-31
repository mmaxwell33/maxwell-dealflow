// js/inviteguests.js
// "Someone new" on the get-together form (js/gatherings.js): invite a person who
// is not on the client list by typing a name and an email.
//
// They are saved as a guest, the same way a viewing guest is, and only when the
// invites are queued. email_consent stays 'none', so a Broadcast never reaches
// them. This event is allowed because Maxwell ticks that they are happy to get
// it. Anyone who stopped event invites stays blocked, whatever is typed.
//
// Tested in tests/unit/inviteguests.test.js.

const InviteGuests = {
  SOURCE: 'said yes to an event invite',

  // f: { name, email, ok }. rows: the picker's rows. clients: every client.
  // Returns { error }, { row, say } for someone already on the list, or { row }.
  check(f, rows, clients) {
    const G = Gatherings, name = String(f.name || '').trim().replace(/\s+/g, ' '), email = String(f.email || '').trim();
    if (!name) return { error: 'Type their name.' };
    if (!G.hasEmail(email)) return { error: 'Type their email address.' };
    const same = (clients || []).filter(c => G.norm(c.email) === G.norm(email)).map(c => c.id);
    const row = rows.find(r => G.norm(r.h.email) === G.norm(email) || r.h.clientIds.some(id => same.includes(id)));
    if (row) {
      const who = row.h.members[0].name || email;
      if (row.h.off) return { error: `${who} asked not to get event invites.` };
      if (row.d.label === 'Already invited') return { error: `${who} is already invited.` };
      if (row.d.noEmail) return { error: `That email is on your list with ${who}, who has no email address saved. Add it to ${who} first.` };
      // Two new people sharing one address go on the same invite, both named
      if (row.h.client._new && !row.h.members.some(m => G.norm(m.name) === G.norm(name))) return { row, join: name, say: `${who} has the same email, so ${name} is added to the same invite.` };
      if (!row.d.ok && !f.ok) return { error: 'Tick the box to confirm they are happy to get this invite.' };
      return { row, unlock: !row.d.ok, say: `That email is on your list as ${who}, so ${who} is added.` };
    }
    if (!f.ok) return { error: 'Tick the box to confirm they are happy to get this invite.' };
    return { row: InviteGuests.row(name, email) };
  },

  row(name, email) {
    const id = 'new:' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    return { h: { id, client: { id, _new: true, full_name: name, email, is_guest: true, status: 'Active' }, email, clientIds: [id], off: false, members: [{ key: id, name }] },
      f: { past: false, activeDeal: false, lastClosed: null, buyer: false, seller: false, dead: false }, d: { ok: true, tick: true, label: 'New' } };
  },

  // What is saved for a new person
  record(client, agentId, now) {
    return { agent_id: agentId, full_name: client.full_name, email: client.email, stage: 'Searching', status: 'Active', is_guest: true, guest_since: now,
      email_consent: 'none', consent_source: InviteGuests.SOURCE, notes: 'Guest. Added from a get-together invite.' };
  },

  html() {
    return `<div id="gt-new" style="display:none;">
        <input class="form-input" id="gt-new-name" maxlength="120" autocomplete="off" aria-label="Their full name" placeholder="Their full name" style="margin-bottom:8px;">
        <input class="form-input" id="gt-new-email" type="email" maxlength="200" autocomplete="off" autocapitalize="none" aria-label="Their email address" placeholder="Their email address">
        <label class="gth-tick"><input type="checkbox" id="gt-new-ok"> They're happy to get this invite by email</label>
        <div id="gt-new-msg" class="gth-msg" role="status" style="margin:0 0 8px;"></div>
        <button type="button" class="btn btn-outline btn-sm" onclick="InviteGuests.add()">＋ Add to the list</button>
      </div>`;
  },

  show(on) {
    document.getElementById('gt-new').style.display = on ? '' : 'none';
    document.getElementById('gt-mine').style.display = on ? 'none' : '';
    document.getElementById('gt-who-new').setAttribute('aria-pressed', String(on));
    document.getElementById('gt-who-mine').setAttribute('aria-pressed', String(!on));
    if (on) document.getElementById('gt-new-name').focus();
  },

  add() {
    Gatherings.savePartner();
    const w = Gatherings._w, g = id => document.getElementById(id);
    const r = InviteGuests.check({ name: g('gt-new-name').value, email: g('gt-new-email').value, ok: g('gt-new-ok').checked }, w.rows, w.clients);
    const say = (t, col) => { g('gt-new-msg').style.color = col; g('gt-new-msg').textContent = t; };
    if (r.error) { say(r.error, 'var(--red)'); return r.error; }
    if (r.join) Gatherings.addPartner(r.row.h, r.join);
    if (!w.rows.includes(r.row)) w.rows.unshift(r.row);
    if (r.unlock) r.row.d = { ok: true, tick: true, label: 'You confirmed' };
    w.sel.add(r.row.h.id);
    Gatherings.renderRows();
    ['gt-new-name', 'gt-new-email'].forEach(id => { g(id).value = ''; }); g('gt-new-ok').checked = false;
    say(r.say || `${r.row.h.members[0].name} is added.`, 'var(--green)');
  },

  // Someone typed in but not added yet is added when Maxwell moves on, so they
  // are never left out without a word. False means something is missing.
  flush() {
    const g = id => document.getElementById(id);
    if (!g('gt-new') || !(g('gt-new-name').value.trim() || g('gt-new-email').value.trim())) return true;
    const who = g('gt-new-name').value.trim() || 'The new person', error = InviteGuests.add();
    if (!error) return true;
    InviteGuests.show(true);
    Gatherings._msg(`${who} is not added yet. ${error}`);
    return false;
  },

  // Saves a new person just before their invite is queued. A second try after a
  // failure finds them already saved.
  async save(client) {
    if (!client._new) return true;
    const { data, error } = await db.from('clients').insert(InviteGuests.record(client, currentAgent.id, new Date().toISOString())).select('*').single();
    if (error || !data) return false;
    Object.assign(client, data, { _new: false });
    if (typeof Clients !== 'undefined' && Array.isArray(Clients.all)) Clients.all.push({ ...data, _derivedStage: 'Searching' });
    return true;
  },
};

if (typeof window !== 'undefined') window.InviteGuests = InviteGuests;
