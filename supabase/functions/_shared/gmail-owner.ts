// _shared/gmail-owner.ts
// Who may use the connected Gmail account (fetch-inbox, scan-receipts).
//
// The Gmail refresh token in the function secrets belongs to ONE person: the
// founding DealFlow account (agents.role = 'agent' and agents.created_by IS
// NULL). Invited agents and mortgage broker logins are real signed-in users
// too, so "signed in" alone is not enough: without this check any of them,
// or anyone holding the public anon key from config.js, could read that
// mailbox. When DealFlow is shared, each agent will need their own Gmail
// connection; until then only the founder gets through.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export type OwnerCheck =
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string };

export async function requireGmailOwner(req: Request): Promise<OwnerCheck> {
  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return { ok: false, status: 401, error: 'Sign in to DealFlow first' };

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  // The anon key is a valid JWT but not a person: getUser() returns no user.
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return { ok: false, status: 401, error: 'Sign in to DealFlow first' };

  const admin = createClient(url, service);
  const { data: agent } = await admin.from('agents')
    .select('id, role, created_by').eq('id', user.id).maybeSingle();
  if (!agent || agent.role !== 'agent' || agent.created_by !== null) {
    return { ok: false, status: 403, error: 'Only the account that connected this Gmail can read it' };
  }
  return { ok: true, userId: user.id };
}
