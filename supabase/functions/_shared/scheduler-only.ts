// _shared/scheduler-only.ts
// For edge functions that only the database scheduler (pg_cron) should run:
// daily-automation, morning-briefing, daily-briefing, backup-data,
// send-scheduled, check-completed-viewings, broker-reminders, check-followups.
//
// The schedules (migration 136) send the project's service key, read at run
// time from Supabase Vault ('dealflow_service_key'). The public anon key in
// config.js is NOT accepted: before this, anyone holding it could trigger
// these jobs (and daily-briefing returned the finance snapshot).
//
// How the key is checked: rather than comparing it with one copy of the
// service key (the project has both classic and new keys, and the copy given
// to functions need not be the one in Vault), the function asks Supabase Auth
// itself. Only a genuine service key may list users through the admin API,
// so a 200 there proves it; the anon key or anything else gets 401/403.
// The answer is remembered for the life of the function instance.
//
// Returns a 401 Response to send back, or null when the caller is allowed.
// A browser preflight (OPTIONS) is always allowed so System Health can ping.

import { callerToken, hasServiceKey, serviceHeaders } from './keys.ts';

const allowed = new Set<string>();

function roleOf(token: string): string {
  try {
    const part = token.split('.')[1] || '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    return JSON.parse(json).role || '';
  } catch { return ''; }
}

function refuse(): Response {
  return new Response(JSON.stringify({ error: 'Only the DealFlow scheduler can run this' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}

export async function requireScheduler(req: Request): Promise<Response | null> {
  if (req.method === 'OPTIONS') return null;
  // Classic keys arrive as Authorization: Bearer; new secret keys in apikey
  const token = callerToken(req);
  if (!token) return refuse();
  if (allowed.has(token) || hasServiceKey(req)) return null;
  // Quick no for anything that does not even claim to be a service key
  // (the anon key says role 'anon'). New-style sb_secret keys are not JWTs,
  // so they skip this and go straight to Auth.
  if (token.startsWith('eyJ') && roleOf(token) !== 'service_role') return refuse();
  try {
    const url = Deno.env.get('SUPABASE_URL') ?? '';
    const res = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1`, {
      headers: serviceHeaders(token),
    });
    await res.body?.cancel();
    if (res.ok) { allowed.add(token); return null; }
  } catch { /* fall through: refuse */ }
  return refuse();
}
