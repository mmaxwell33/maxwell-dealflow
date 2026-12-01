// ─────────────────────────────────────────────────────────────────────────────
// check-completed-viewings: Maxwell DealFlow CRM
//
// Runs every 5 minutes via pg_cron (migration 130; 047 had a placeholder
// address). The job that the browser-side `Notify.checkCompletedViewings()`
// does while the app is open also happens server-side, so the push fires to
// the agent's phone EVEN WHEN THE APP IS CLOSED.
//
// What it does:
//   1. Pulls Scheduled / Confirmed viewings whose end time has passed, in
//      Newfoundland time (5-minute buffer, or none if an offer deadline is
//      within 6 hours). The rules live in viewingtime.js and are unit tested.
//      The agent and client name come from the linked client: viewings has
//      no agent_id or client_name column.
//   2. Flips each one to viewing_status='Completed'.
//   3. For each, calls the existing /functions/v1/send-push edge function
//      with the agent's push subscriptions, firing a "How was the viewing?"
//      notification.
//
// Idempotency: a viewing only matches the query once (status flips to
// Completed on first run), so the same notification can't fire twice.
//
// Auth: uses SUPABASE_SERVICE_ROLE_KEY for both the database query and the
// send-push call. send-push recognises the service-role token as a system
// caller and accepts the request without a Bearer session token.
// ─────────────────────────────────────────────────────────────────────────────

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { secretKey } from '../_shared/keys.ts';
import { requireScheduler } from '../_shared/scheduler-only.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { completionState, fmtTime12, nlToday } from './viewingtime.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// viewings has NO agent_id or client_name column: both come from the linked
// client row (the same way the app's Notify.checkCompletedViewings scopes it).
interface ViewingRow {
  id: string;
  client_id: string | null;
  property_address: string | null;
  viewing_date: string;          // YYYY-MM-DD, Newfoundland date
  viewing_time: string | null;   // HH:MM:SS, Newfoundland time
  viewing_duration: number | null;
  offer_due_date: string | null;
  offer_due_time: string | null;
  clients: { full_name: string | null; agent_id: string | null } | null;
}

interface PushSub {
  endpoint: string;
  p256dh: string;
  auth: string;
}

serve(async (req) => {
  // Only the database scheduler may run this (migration 136, _shared/scheduler-only.ts)
  const denied = await requireScheduler(req);
  if (denied) return denied;
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_ROLE = secretKey();

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);
  const now = new Date();
  const summary = { scanned: 0, completed: 0, pushSent: 0, pushFailed: 0, errors: [] as string[] };

  // ── 1. Pull Scheduled / Confirmed viewings dated today (Newfoundland) or
  // earlier. Whether each has actually finished is worked out below with the
  // same rules as the app (viewingtime.js, unit tested).
  const { data: viewings, error: vErr } = await supabase
    .from('viewings')
    .select('id, client_id, property_address, viewing_date, viewing_time, viewing_duration, offer_due_date, offer_due_time, clients(full_name, agent_id)')
    .in('viewing_status', ['Scheduled', 'Confirmed'])
    .lte('viewing_date', nlToday(now));

  if (vErr) {
    return json({ error: vErr.message, summary }, 500);
  }
  summary.scanned = viewings?.length || 0;

  for (const v of (viewings as ViewingRow[]) || []) {
    try {
      // ── 2-3. Finished yet? End = start + viewing_duration (30 min default),
      // plus a 5 min buffer unless offers are due within 6 hours. NL time.
      const { due, urgent: hasUrgentDeadline } = completionState(v, now);
      if (!due) continue; // Not yet time

      const agentId = v.clients?.agent_id;
      if (!agentId) continue; // No owning agent: leave it for the app

      // ── 4. Flip status to Completed
      const { error: uErr } = await supabase
        .from('viewings')
        .update({ viewing_status: 'Completed', updated_at: now.toISOString() })
        .eq('id', v.id)
        .in('viewing_status', ['Scheduled', 'Confirmed']); // Guard against double-flips
      if (uErr) {
        summary.errors.push(`update ${v.id}: ${uErr.message}`);
        continue;
      }
      summary.completed += 1;

      // ── 5. Build the push payload
      const address = v.property_address || 'the property';
      const clientName = v.clients?.full_name || 'your client';
      let title = 'How was the viewing?';
      let body = `${address} with ${clientName}. Tap to record feedback.`;
      if (hasUrgentDeadline) {
        const fmt = fmtTime12(v.offer_due_time) || 'tonight';
        title = 'Viewing done: offers due soon';
        body = `Offers due ${fmt}. ${address} with ${clientName}. Record feedback now.`;
      }

      // ── 6. Pull the agent's push subscriptions
      const { data: subs, error: sErr } = await supabase
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .eq('agent_id', agentId);
      if (sErr) {
        summary.errors.push(`subs ${v.id}: ${sErr.message}`);
        continue;
      }
      if (!subs || subs.length === 0) continue; // Agent has no subscribed devices

      // ── 7. Call send-push with the service-role token (recognised as a
      // system caller; bypasses the user-session Bearer check).
      const pushRes = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${SERVICE_ROLE}`,
          'apikey': SERVICE_ROLE,
        },
        body: JSON.stringify({
          title,
          body,
          tab: 'viewings',
          subscriptions: (subs as PushSub[]).map(s => ({
            endpoint: s.endpoint,
            keys: { p256dh: s.p256dh, auth: s.auth },
          })),
        }),
      });
      if (pushRes.ok) {
        summary.pushSent += 1;
      } else {
        summary.pushFailed += 1;
        const txt = await pushRes.text().catch(() => '');
        summary.errors.push(`push ${v.id}: ${pushRes.status} ${txt.slice(0, 120)}`);
      }
    } catch (e) {
      summary.errors.push(`loop ${v.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return json({ ok: true, ...summary });
});

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}
