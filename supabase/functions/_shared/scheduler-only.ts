// _shared/scheduler-only.ts
// For edge functions that only the database scheduler (pg_cron) should run:
// daily-automation, morning-briefing, daily-briefing, backup-data,
// send-scheduled, check-completed-viewings, broker-reminders, check-followups.
//
// The schedules send the scheduler password (migration 138): a random value
// created inside the database in Vault ('dealflow_scheduler_secret'), in the
// header x-dealflow-scheduler. This function reads the same value through
// dealflow_scheduler_secret(), which only the service role may call, using its
// own built-in key, and compares. Nobody copies a key. The public key in
// config.js is NOT accepted: before this, anyone holding it could trigger
// these jobs (and daily-briefing returned the finance snapshot).
//
// Fallback (callers that send a service key instead): rather than comparing it with one copy of the
// service key (the project has both classic and new keys, and the copy given
// to functions need not be the one in Vault), the function asks Supabase Auth
// itself. Only a genuine service key may list users through the admin API,
// so a 200 there proves it; the anon key or anything else gets 401/403.
// The answer is remembered for the life of the function instance.
//
// Returns a 401 Response to send back, or null when the caller is allowed.
// A browser preflight (OPTIONS) is always allowed so System Health can ping.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callerToken, hasServiceKey, secretKey, serviceHeaders } from './keys.ts';

const allowed = new Set<string>();

// The scheduler password, read once per instance (refreshed every 10 minutes)
let password: { value: string; at: number } | null = null;
async function schedulerPassword(): Promise<string> {
  if (password && Date.now() - password.at < 600_000) return password.value;
  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', secretKey());
  const { data, error } = await admin.rpc('dealflow_scheduler_secret');
  const value = !error && typeof data === 'string' ? data : '';
  if (value) password = { value, at: Date.now() };
  return value;
}

function samePassword(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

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
  // 1. The scheduler password (migration 138)
  const sent = (req.headers.get('x-dealflow-scheduler') || '').trim();
  if (sent) {
    try {
      const real = await schedulerPassword();
      if (real && samePassword(sent, real)) return null;
    } catch { /* fall through */ }
    return refuse();
  }
  // 2. Fallback: a service key in Authorization or apikey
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
