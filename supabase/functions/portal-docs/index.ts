// Maxwell DealFlow CRM: portal-docs edge function (Step 10, Part 1)
//
// Two jobs for the private deal links (stakeholder.html). No sign-in: the
// link's own token is checked on every call.
//
//   { token, doc_id }        opens one document. Only when the link is live, the
//                            document is on the SAME deal, its role is allowed,
//                            and Maxwell turned it on (share_on_link). Returns an
//                            address that stops working after two minutes.
//   form: token, file        a lender sends Maxwell one PDF. Stored privately in
//                            lender_uploads; no one else on the deal sees it.
//
// Needs migration 142. Deployed with --no-verify-jwt (see config.toml).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { secretKey } from '../_shared/keys.ts';
import { mayOpen, mayUpload, isPdf, safeName, MAX_BYTES, MAX_FILES } from './portaldocrules.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const BAD_LINK = 'This link is not working. Please call Maxwell at (709) 325-0545.';

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!, svc = secretKey();
    const db = createClient(url, svc, { auth: { persistSession: false } });

    const isForm = (req.headers.get('content-type') || '').includes('multipart/form-data');
    if (isForm && Number(req.headers.get('content-length') || 0) > MAX_BYTES + 100_000) return json({ error: 'That file is over 10 MB. Please send a smaller PDF.' }, 413);
    let token = '', docId = '', file: File | null = null;
    if (isForm) {
      const form = await req.formData();
      token = String(form.get('token') || '');
      const f = form.get('file');
      file = f instanceof File ? f : null;
    } else {
      const b = await req.json().catch(() => ({}));
      token = String(b.token || ''); docId = String(b.doc_id || '');
    }
    if (!token || token.length > 200) return json({ error: BAD_LINK }, 403);

    const { data: s } = await db.from('deal_stakeholders').select('*').eq('token', token).maybeSingle();
    if (!s || s.revoked_at || !(new Date(s.token_expires) > new Date())) return json({ error: BAD_LINK }, 403);

    if (!isForm) {
      if (!/^[0-9a-f-]{36}$/i.test(docId)) return json({ error: 'That document is not available.' }, 404);
      const { data: d } = await db.from('deal_documents').select('pipeline_id, visible_to_roles, share_on_link, file_path').eq('id', docId).maybeSingle();
      if (!mayOpen(s, d)) return json({ error: 'That document is not available.' }, 404);
      const { data: signed } = await db.storage.from('deal-docs').createSignedUrl(d!.file_path, 120);
      return signed?.signedUrl ? json({ url: signed.signedUrl }) : json({ error: 'That document is not available.' }, 404);
    }

    const { data: p } = await db.from('pipeline').select('stage, client_name').eq('id', s.pipeline_id).maybeSingle();
    if (!mayUpload(s, p)) return json({ error: 'This link cannot send documents.' }, 403);
    if (!file) return json({ error: 'Please choose a PDF.' }, 400);
    if (file.size > MAX_BYTES) return json({ error: 'That file is over 10 MB. Please send a smaller PDF.' }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isPdf(bytes)) return json({ error: 'Please choose a PDF.' }, 415);
    const { count, error: cErr } = await db.from('lender_uploads').select('id', { count: 'exact', head: true }).eq('pipeline_id', s.pipeline_id);
    if (cErr) throw cErr;
    if ((count || 0) >= MAX_FILES) return json({ error: 'The limit for this deal has been reached. Please email Maxwell instead.' }, 429);

    const name = safeName(file.name);
    const path = `${s.agent_id}/${s.pipeline_id}/lender-${crypto.randomUUID()}.pdf`;
    const { error: upErr } = await db.storage.from('deal-docs').upload(path, bytes, { contentType: 'application/pdf' });
    if (upErr) throw upErr;
    const { error: insErr } = await db.from('lender_uploads').insert({
      agent_id: s.agent_id, pipeline_id: s.pipeline_id, stakeholder_id: s.id, file_path: path, file_name: name, file_size_bytes: bytes.length,
    });
    if (insErr) { await db.storage.from('deal-docs').remove([path]); throw insErr; }

    // Tell Maxwell. The file is saved either way.
    try {
      const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('agent_id', s.agent_id);
      if (subs?.length) {
        await fetch(`${url}/functions/v1/send-push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${svc}`, apikey: svc },
          body: JSON.stringify({
            title: 'A lender sent you a document', body: `${p?.client_name || 'A deal'}: ${name}. It is under Docs on the deal.`.slice(0, 180), tab: 'pipeline',
            subscriptions: subs.map((x: { endpoint: string; p256dh: string; auth: string }) => ({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } })),
          }),
        });
      }
    } catch (_) { /* saved already */ }
    return json({ ok: true });
  } catch (e) {
    console.error('[portal-docs]', (e as Error)?.message || e);
    return json({ error: 'That did not go through. Please try again.' }, 500);
  }
});
