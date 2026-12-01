// scan-receipts: suggest business expenses from receipt emails (Step 5).
//
// Runs only when Maxwell taps "Check Gmail" on the Expenses tab, and only for
// the signed-in owner of the connected Gmail (_shared/gmail-owner.ts).
//
// READ ONLY. It calls three Gmail endpoints, all GET: list messages, get a
// message, get an attachment. It never sends, deletes, labels, archives or
// marks anything as read.
//
// For each receipt-looking message from the last 60 days (25 at most) that it
// has not seen before, the text and any PDF attachment go to Claude, which
// returns vendor, date, total, HST and a suggested category. A receipt becomes
// a 'suggested' expenses row (nothing counts until Maxwell taps Log); anything
// else is stored as 'dismissed' so it is never read twice. A PDF receipt is
// copied into the PRIVATE receipts bucket under his own folder.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { secretKey } from '../_shared/keys.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireGmailOwner } from '../_shared/gmail-owner.ts';
import { searchQuery, toExpenseRow, READ_SCHEMA, MAX_MESSAGES } from './receiptrules.js';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const MODEL = 'claude-haiku-5-5';
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function b64urlToB64(s: string) { return s.replace(/-/g, '+').replace(/_/g, '/'); }
function decodeText(data: string) {
  try {
    const bin = atob(b64urlToB64(data));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  } catch { return ''; }
}
function stripHtml(html: string) {
  return html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#36;/g, '$').replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n').trim();
}
// deno-lint-ignore no-explicit-any
function walk(part: any, out: { text: string; html: string; pdf: { id: string; name: string; size: number } | null }) {
  if (!part) return;
  const mime = part.mimeType || '';
  if (part.body?.data && mime === 'text/plain' && !out.text) out.text = decodeText(part.body.data);
  if (part.body?.data && mime === 'text/html' && !out.html) out.html = decodeText(part.body.data);
  if (!out.pdf && part.body?.attachmentId && (mime === 'application/pdf' || /\.pdf$/i.test(part.filename || ''))) {
    out.pdf = { id: part.body.attachmentId, name: part.filename || 'receipt.pdf', size: part.body.size || 0 };
  }
  for (const p of part.parts || []) walk(p, out);
}
// deno-lint-ignore no-explicit-any
const header = (msg: any, name: string) =>
  (msg.payload?.headers || []).find((h: { name: string }) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const owner = await requireGmailOwner(req);
  if (!owner.ok) return json({ error: owner.error }, owner.status);
  const agentId = owner.userId;

  const CLIENT_ID = Deno.env.get('GMAIL_CLIENT_ID');
  const CLIENT_SECRET = Deno.env.get('GMAIL_CLIENT_SECRET');
  const REFRESH_TOKEN = Deno.env.get('GMAIL_REFRESH_TOKEN');
  const ANTHROPIC = Deno.env.get('ANTHROPIC_API_KEY');
  if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) return json({ error: 'Gmail is not connected on the server' }, 500);
  if (!ANTHROPIC) return json({ error: 'The receipt reader is not set up on the server' }, 500);

  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', secretKey() ?? '');

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: REFRESH_TOKEN, grant_type: 'refresh_token' }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) return json({ error: 'Could not sign in to Gmail' }, 502);
    const auth = { Authorization: `Bearer ${tokenData.access_token}` };

    // 1. Search (GET)
    const listUrl = new URL(`${GMAIL}/messages`);
    listUrl.searchParams.set('q', searchQuery());
    listUrl.searchParams.set('maxResults', String(MAX_MESSAGES));
    const listRes = await fetch(listUrl, { headers: auth });
    if (!listRes.ok) {
      const scope = listRes.status === 403;
      return json({ error: scope ? 'Gmail read permission is missing' : `Gmail search failed (${listRes.status})` }, 502);
    }
    const ids: string[] = ((await listRes.json()).messages || []).map((m: { id: string }) => m.id);
    if (!ids.length) return json({ ok: true, checked: 0, found: 0, already_seen: 0 });

    // 2. Skip messages already looked at (any status)
    const { data: seen } = await admin.from('expenses').select('gmail_message_id')
      .eq('agent_id', agentId).in('gmail_message_id', ids);
    const seenIds = new Set((seen || []).map((r: { gmail_message_id: string }) => r.gmail_message_id));
    const fresh = ids.filter(id => !seenIds.has(id));

    let found = 0, checked = 0;
    const errors: string[] = [];

    // 3. Read each new message, a few at a time
    const readOne = async (id: string) => {
      const msgRes = await fetch(`${GMAIL}/messages/${id}?format=full`, { headers: auth }); // GET
      if (!msgRes.ok) { errors.push(`message ${msgRes.status}`); return; }
      const msg = await msgRes.json();
      const parts = { text: '', html: '', pdf: null as { id: string; name: string; size: number } | null };
      walk(msg.payload, parts);
      const body = (parts.text || stripHtml(parts.html) || msg.snippet || '').slice(0, 8000);
      const from = header(msg, 'From');
      const subject = header(msg, 'Subject');
      const emailDate = msg.internalDate ? new Date(Number(msg.internalDate)).toISOString().slice(0, 10) : null;

      let pdfB64: string | null = null;
      if (parts.pdf && parts.pdf.size <= MAX_PDF_BYTES) {
        const aRes = await fetch(`${GMAIL}/messages/${id}/attachments/${parts.pdf.id}`, { headers: auth }); // GET
        if (aRes.ok) pdfB64 = b64urlToB64((await aRes.json()).data || '');
      }

      const content: unknown[] = [];
      if (pdfB64) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfB64 } });
      content.push({ type: 'text', text: `From: ${from}\nSubject: ${subject}\nDate: ${emailDate || ''}\n\n${body}` });

      const aiRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': ANTHROPIC, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 600,
          system: 'You read emails for a real estate agent in Newfoundland, Canada, and decide whether each one is a receipt or invoice for a business purchase. Read only what the email or attachment says. Never guess an amount. Amounts are in Canadian dollars unless stated.',
          output_config: { format: { type: 'json_schema', schema: READ_SCHEMA } },
          messages: [{ role: 'user', content }],
        }),
      });
      checked += 1;
      if (!aiRes.ok) { errors.push(`reader ${aiRes.status}`); return; }  // not stored: tried again next time
      const ai = await aiRes.json();
      const text = (ai.content || []).find((b: { type: string }) => b.type === 'text')?.text || '{}';
      let read = {};
      try { read = JSON.parse(text); } catch { errors.push('reader returned no JSON'); return; }

      const fromName = from.replace(/<[^>]*>/g, '').replace(/"/g, '').trim();
      const { row, isReceipt } = toExpenseRow(read, { messageId: id, emailDate, fromName });
      const insert: Record<string, unknown> = { ...row, agent_id: agentId };

      if (isReceipt && pdfB64) {
        const path = `${agentId}/gmail/${id}.pdf`;
        const bytes = Uint8Array.from(atob(pdfB64), c => c.charCodeAt(0));
        const { error: upErr } = await admin.storage.from('receipts')
          .upload(path, new Blob([bytes], { type: 'application/pdf' }), { upsert: true });
        if (!upErr) { insert.receipt_path = path; insert.receipt_name = parts.pdf?.name || 'receipt.pdf'; }
      }
      const { error: insErr } = await admin.from('expenses').insert(insert);
      if (insErr && !/duplicate key/.test(insErr.message)) errors.push(`save: ${insErr.message}`);
      else if (!insErr && isReceipt) found += 1;
    };

    for (let i = 0; i < fresh.length; i += 4) {
      await Promise.all(fresh.slice(i, i + 4).map(id => readOne(id).catch(e => { errors.push(String(e?.message || e)); })));
    }

    return json({ ok: true, checked, found, already_seen: seenIds.size, errors: errors.length ? errors.slice(0, 5) : undefined });
  } catch (e) {
    return json({ error: (e as Error).message || 'Unexpected error' }, 500);
  }
});
