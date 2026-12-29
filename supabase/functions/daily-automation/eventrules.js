// eventrules.js: the day-before reminder and the morning-after thank-you for
// client get-togethers (Step 9). Plain JavaScript shared by daily-automation
// (index.ts) and the vitest tests, so there is no second copy.
//
// Both only queue emails. Maxwell approves each one in Approvals.

const TZ = 'America/St_Johns';
const OFFICE = "eXp Realty, 33 Pippy PL, Suite 101, St. John's, NL A1B 3X2";
const PAGE = 'https://maxwellmidodzi.com/rsvp.html';

// Newfoundland calendar date of an instant, YYYY-MM-DD
export function nlDate(v) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(v)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const dayNumber = ymd => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86400000;

// Days from today to the event, by Newfoundland dates. 1 = tomorrow.
export function daysTo(startsAt, now) { return dayNumber(nlDate(startsAt)) - dayNumber(nlDate(now)); }

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const clean = s => String(s ?? '').replace(/\s*[—–]\s*/g, ', ');

// Which email an invite is due today: 'Event Reminder', 'Event Thank You' or
// null. Only people who said yes, whose invite went out, who still accept
// event emails. A thank-you can catch up for two days if a morning is missed.
export function dueToday(event, invite, client, now) {
  if (!['yes', 'yes_plus_one'].includes(invite.status)) return null;
  if (!client || !String(client.email || '').trim() || client.event_invites_off) return null;
  const d = daysTo(event.starts_at, now);
  if (d === 1 && !invite.day_before_queued_at) return 'Event Reminder';
  if (d <= -1 && d >= -3 && !invite.thanks_queued_at) return 'Event Thank You';
  return null;
}

export function eventEmail(type, event, invite, client, agent) {
  const names = String(invite.names || client.full_name || '').split(/, | and /).map(n => n.trim().split(/\s+/)[0]).filter(Boolean);
  const hi = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] || 'there');
  const t = new Date(event.starts_at);
  const date = t.toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' });
  const time = t.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const map = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([event.place_name, event.address].filter(Boolean).join(', ')).replace(/'/g, '%27');
  const stop = `${PAGE}?stop=${client.event_stop_token}`;
  const change = `${PAGE}?t=${invite.token}`;
  const name = agent.name || 'Maxwell Delali Midodzi', phone = agent.phone || '(709) 325-0545';
  const title = clean(event.title), note = clean(event.note);
  let subject, lines;
  if (type === 'Event Reminder') {
    subject = `See you soon: ${title}`;
    lines = [`I'm looking forward to seeing you on ${date} at ${time} for ${title}.`, { place: true }];
    if (note) lines.push(`Good to know: ${note}`);
    lines.push({ change: true });
  } else {
    subject = `Thank you for coming`;
    lines = [`Thank you for joining me for ${title}. It was lovely to spend time with you, and I'm glad you could make it.`, 'Take care, and I hope to see you again soon.'];
  }
  const place = [clean(event.place_name), clean(event.address)].filter(Boolean).join(', ');
  const plain = lines.map(l => l.place ? `Place: ${place}\nMap: ${map}` : l.change ? `If your plans have changed, you can let me know here: ${change}` : l);
  const html = lines.map(l => l.place ? `<p><strong>${esc(place)}</strong><br><a href="${map}">Open map</a></p>`
    : l.change ? `<p>If your plans have changed, you can <a href="${esc(change)}">let me know here</a>.</p>` : `<p>${esc(l)}</p>`);
  return {
    subject,
    body: `Hi ${hi},\n\n${plain.join('\n\n')}\n\nBest regards,\n\n${name}\neXp Realty\n${phone}\n${OFFICE}\n\nStop event invites: ${stop}`,
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222222;line-height:1.6;">
<p>Hi ${esc(hi)},</p>
${html.join('\n')}
<p>Best regards,</p>
<p><strong>${esc(name)}</strong><br>eXp Realty<br>${esc(phone)}</p>
<p style="font-size:12px;color:#6b7280;">${esc(OFFICE)}<br><a href="${esc(stop)}" style="color:#6b7280;">Stop event invites</a></p>
</body></html>`,
  };
}

const b64 = s => { let r = ''; for (const b of new TextEncoder().encode(s)) r += String.fromCharCode(b); return btoa(r); };

// Queue whatever is due. Runs once a day from daily-automation. The invite is
// claimed (its *_queued_at stamp set) before the email is added, so two runs
// can never queue the same email twice.
export async function queueEventEmails(db, agents, now = new Date()) {
  const out = { reminders: 0, thanks: 0, errors: [] };
  const from = new Date(now.getTime() - 5 * 86400000).toISOString(), to = new Date(now.getTime() + 3 * 86400000).toISOString();
  const { data: events, error } = await db.from('client_events').select('*').gte('starts_at', from).lte('starts_at', to);
  if (error) { out.errors.push(`events: ${error.message}`); return out; }
  for (const ev of events || []) {
    const { data: invites, error: iErr } = await db.from('client_event_invites')
      .select('*, clients(id, full_name, email, event_invites_off, event_stop_token)').eq('event_id', ev.id).in('status', ['yes', 'yes_plus_one']);
    if (iErr) { out.errors.push(`event ${ev.id}: ${iErr.message}`); continue; }
    for (const inv of invites || []) {
      const type = dueToday(ev, inv, inv.clients, now);
      if (!type) continue;
      const col = type === 'Event Reminder' ? 'day_before_queued_at' : 'thanks_queued_at';
      const { data: claimed } = await db.from('client_event_invites').update({ [col]: now.toISOString() }).eq('id', inv.id).is(col, null).select('id');
      if (!claimed?.length) continue;
      const m = eventEmail(type, ev, inv, inv.clients, agents.get(ev.agent_id) || {});
      const { error: qErr } = await db.from('approval_queue').insert({
        agent_id: ev.agent_id, client_name: inv.names || inv.clients.full_name, client_email: inv.clients.email.trim(),
        approval_type: type, email_subject: m.subject, email_body: m.body, related_id: inv.id, status: 'Pending',
        batch_id: `event-${ev.id}-${col}`, context_data: { html: b64(m.html), client_id: inv.clients.id },
      });
      if (qErr) {
        out.errors.push(`invite ${inv.id}: ${qErr.message}`);
        await db.from('client_event_invites').update({ [col]: null }).eq('id', inv.id);
      } else if (type === 'Event Reminder') out.reminders += 1;
      else out.thanks += 1;
    }
  }
  return out;
}
