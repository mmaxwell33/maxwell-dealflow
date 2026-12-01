// _shared/scheduler-only.ts
// For edge functions that only the database scheduler (pg_cron) should run:
// daily-automation, morning-briefing, daily-briefing, backup-data,
// send-scheduled, check-completed-viewings, broker-reminders, check-followups.
//
// The schedules (migration 136) send the project's service key, read at run
// time from Supabase Vault ('dealflow_service_key'). The public anon key in
// config.js is NOT accepted any more: before this, anyone holding it could
// trigger these jobs (and daily-briefing returned the finance snapshot).
//
// Returns a 401 Response to send back, or null when the caller is allowed.
// A browser preflight (OPTIONS) is always allowed so System Health can ping.

function sameString(a: string, b: string): boolean {
  // Compares every character, so the time taken does not hint at the key
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export function requireScheduler(req: Request): Response | null {
  if (req.method === 'OPTIONS') return null;
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const want = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (want && got && sameString(got, want)) return null;
  return new Response(JSON.stringify({ error: 'Only the DealFlow scheduler can run this' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
