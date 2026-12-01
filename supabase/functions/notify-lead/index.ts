// ─────────────────────────────────────────────────────────────────────────
// notify-lead — instant email ping when someone submits the website
// Contact form. Anon-invokable (deploy with --no-verify-jwt) so the static
// marketing site can call it, but the Gmail secret NEVER touches the browser:
// this function runs server-side and calls the existing send-email function
// with the service-role key (send-email treats a Bearer <service_role> token
// as a trusted "system call").
//
// The website Contact form calls this AFTER it has already inserted the lead
// via submit_intake(), as a fire-and-forget notification — so if this ever
// fails or isn't deployed yet, the lead is still safely in DealFlow.
//
// Deploy:  supabase functions deploy notify-lead --no-verify-jwt
// (SUPABASE_SERVICE_ROLE_KEY is already present in the project's function env;
//  the Gmail secrets are the same ones send-email already uses.)
// ─────────────────────────────────────────────────────────────────────────

import { secretKey } from '../_shared/keys.ts';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  let payload: Record<string, string> = {};
  try { payload = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

  // Deliberately strict: this value can become a Reply-To header, so anything
  // exotic is rejected rather than sanitised. No spaces, no angle brackets, no
  // control characters can survive it.
  const EMAIL_RE = /^[^\s@<>",;:\\]{1,64}@[^\s@<>",;:\\]{1,255}\.[A-Za-z]{2,24}$/;

  const name    = (payload.name    || '').toString().trim().slice(0, 120);
  const email   = (payload.email   || '').toString().trim().slice(0, 160);
  const phone   = (payload.phone   || '').toString().trim().slice(0, 40);
  const message = (payload.message || '').toString().trim().slice(0, 4000);
  const hp      = (payload.company || '').toString().trim(); // honeypot

  // Optional label for WHERE this came from. Six separate forms call this
  // function and every one of them produced an email headed "website Contact
  // form", so a full buyer intake was indistinguishable in the inbox from a
  // one-line contact note. Callers that send nothing keep today's wording
  // exactly, so the site forms are unaffected.
  // Deliberately narrow: this lands in a Subject header, so anything that
  // could carry a newline or a header injection is stripped rather than
  // escaped.
  const source  = (payload.source || '').toString().trim().slice(0, 40)
                    .replace(/[^A-Za-z0-9 &/-]/g, '');

  // Silently accept bots / empties without emailing (no error leaked).
  if (hp) return json({ ok: true });
  if (!name || !email || !message) return json({ ok: true });

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_KEY  = secretKey();
  const NOTIFY_TO    = Deno.env.get('AGENT_NOTIFY_EMAIL')
                    || Deno.env.get('GMAIL_USER')
                    || 'Maxwell.Midodzi@exprealty.com';

  // ── Rate limit: cap emails per IP so the form can't be scripted to flood
  //    Maxwell's Gmail. Backed by the lead_rate_limit table (service-role only,
  //    migration 060). Fail-open: if the limiter errors we still send, so a
  //    real lead is never blocked by an infra hiccup.
  // Raised from 5 to 20 (boardroom session 11). LIMIT was sized when exactly one
  // public contact form called this. There are now SIX call sites — two on the
  // homepage, two on the contact page, and one each on the buyer and seller
  // intake forms — so the old ceiling was below the number of ways a single
  // person can legitimately reach out. One household on one connection could
  // exhaust it: lender opt-in, contact form, then the intake link Maxwell texts
  // them. Over the limit this returns ok:true and drops the alert SILENTLY,
  // which is the exact failure shape as the incident this alert exists to
  // prevent. Twenty still stops a script; five was stopping clients.
  const LIMIT = 20, WINDOW_MIN = 60;
  const ip = ((req.headers.get('x-forwarded-for') || '').split(',')[0].trim())
          || req.headers.get('cf-connecting-ip') || 'unknown';
  try {
    const since = new Date(Date.now() - WINDOW_MIN * 60000).toISOString();
    const q = `${SUPABASE_URL}/rest/v1/lead_rate_limit?ip=eq.${encodeURIComponent(ip)}`
            + `&created_at=gte.${encodeURIComponent(since)}&select=id`;
    const cr = await fetch(q, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'count=exact' },
    });
    const total = parseInt(((cr.headers.get('content-range') || '').split('/')[1] || '0'), 10) || 0;
    if (total >= LIMIT) return json({ ok: true }); // silently drop; lead is already saved by submit_intake
    // record this attempt (fire-and-forget)
    fetch(`${SUPABASE_URL}/rest/v1/lead_rate_limit`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip }),
    }).catch(() => {});
  } catch { /* fail open — never block a genuine lead */ }

  // Intake forms (buyer and seller) get a button straight to Form Responses,
  // where the submission is accepted. The app reads ?tab= on open
  // (App.handleDeepLink), so one tap from the email lands on the right screen.
  const isIntake = /intake/i.test(source);
  const APP_URL  = (Deno.env.get('APP_URL') || 'https://maxwell-dealflow.vercel.app').replace(/\/+$/, '');
  const openLink = `${APP_URL}/?tab=formresponses`;

  const html = `
    <p><strong>${source ? `New ${esc(source)}.` : 'New message from your website Contact form.'}</strong></p>
    <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">
      <tr><td style="padding:4px 12px 4px 0;color:#666">Name</td><td style="padding:4px 0"><strong>${esc(name)}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666">Email</td><td style="padding:4px 0"><a href="mailto:${esc(email)}">${esc(email)}</a></td></tr>
      ${phone ? `<tr><td style="padding:4px 12px 4px 0;color:#666">Phone</td><td style="padding:4px 0"><a href="tel:${esc(phone)}">${esc(phone)}</a></td></tr>` : ''}
    </table>
    <p style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap;border-left:3px solid #CC785C;padding-left:14px;color:#333">${esc(message).replace(/\r?\n/g, '<br>')}</p>
    ${isIntake ? `<p style="margin:18px 0"><a href="${openLink}" style="display:inline-block;background:#5b5bd6;color:#ffffff;text-decoration:none;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;padding:10px 18px;border-radius:8px">Open Form Responses to accept</a></p>` : ''}
    <p style="font-family:Arial,sans-serif;font-size:12px;color:#999">Also saved to DealFlow as a new lead. Reply to this person at ${esc(email)}.</p>`;

  const text = `${source ? 'New ' + source : 'New website Contact message'}\n\nName: ${name}\nEmail: ${email}\n${phone ? 'Phone: ' + phone + '\n' : ''}\nMessage:\n${message}\n\n${isIntake ? 'Accept it in DealFlow: ' + openLink + '\n\n' : ''}(Also saved to DealFlow.)`;

  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${SERVICE_KEY}`, // system call → send-email trusts it
      },
      body: JSON.stringify({
        to: NOTIFY_TO,
        subject: source ? `New ${source} from ${name}` : `New website message from ${name}`,
        body: text,
        html,
        from_name: source ? 'DealFlow Forms' : 'Website Contact Form',
        // So hitting Reply answers the LEAD, not us. Only sent when the address
        // actually looks like an address — this field comes straight off a public
        // form, and send-email strips CR/LF as a second layer. If it fails the
        // check we simply omit it, which is exactly today's behaviour.
        reply_to: EMAIL_RE.test(email) ? email : undefined,
      }),
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return json({ ok: false, error: 'send-email failed', status: r.status, detail }, 502);
    }
    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});
