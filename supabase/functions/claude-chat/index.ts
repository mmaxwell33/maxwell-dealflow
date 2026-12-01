// Maxwell DealFlow CRM — Claude Chat edge function
//
// Purpose: keep the Anthropic API key on the server.
// Before this function existed, ai.js called api.anthropic.com directly
// from the browser using a key stored in localStorage. That key could
// leak from any device and hit usage caps. This function forwards the
// request, adds the API key from Supabase secrets, and returns the reply.
//
// Required Supabase secret:
//   ANTHROPIC_API_KEY   — your Claude API key (starts with sk-ant-)
//
// Called by: js/ai.js → AI.callClaude()
//
// Request body:
//   { system: string, messages: Array<{role: "user"|"assistant", content: string}>, model?: string, max_tokens?: number }
// Response body:
//   { text: string }   on success
//   { error: string }  on failure

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { publicKey, secretKey } from '../_shared/keys.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // ── Auth: require a real signed-in Supabase user ──────────────────────
    const authHeader = req.headers.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return json({ error: 'Missing bearer token' }, 401);
    }
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey    = publicKey();
    const serviceKey = secretKey();
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'Not signed in' }, 401);

    // ── Rate limit (PR #5b): 60 messages per agent per hour ─────────────
    // Mirrors the email_rate_limit pattern from migration 017. The
    // increment_claude_rate_limit() RPC atomically bumps the per-hour
    // counter and returns the new count. Anything above the cap → 429.
    const RATE_LIMIT_MAX = 60;
    const windowStart = new Date();
    windowStart.setMinutes(0, 0, 0);
    const adminDb = createClient(supabaseUrl, serviceKey);
    const { data: rateCount, error: rateErr } = await adminDb.rpc(
      'increment_claude_rate_limit',
      {
        p_agent_id: user.id,
        p_window_start: windowStart.toISOString(),
      },
    );
    if (rateErr) {
      // Fail open with a console warning — don't punish the user for an
      // infra blip in the rate-limit layer. Matches email-rate-limit policy.
      console.warn('claude-chat rate-limit RPC failed, allowing through:', rateErr.message);
    } else if (typeof rateCount === 'number' && rateCount > RATE_LIMIT_MAX) {
      return json(
        {
          error: `AI chat rate limit exceeded (${rateCount}/${RATE_LIMIT_MAX} messages this hour). Try again after the top of the next hour.`,
        },
        429,
      );
    }

    // ── Validate body ────────────────────────────────────────────────────
    const body = await req.json().catch(() => ({}));
    const system     = typeof body.system === 'string' ? body.system : '';
    const messages   = Array.isArray(body.messages) ? body.messages : [];
    const model      = typeof body.model === 'string' ? body.model : 'claude-haiku-4-5';
    const maxTokens  = Number.isFinite(body.max_tokens) ? body.max_tokens : 1500;
    // Structured outputs: callers that need guaranteed-parseable JSON (the offer
    // PDF reader) pass output_config.format with a json_schema. Forwarded as-is
    // when present; omitted entirely otherwise so ordinary chat is unchanged.
    const outputConfig = (body.output_config && typeof body.output_config === 'object')
      ? body.output_config : null;

    if (!messages.length) return json({ error: 'No messages provided' }, 400);

    // ── Get API key from Supabase secrets (never exposed to browser) ─────
    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) return json({ error: 'ANTHROPIC_API_KEY not configured on server' }, 500);

    // ── Call Anthropic ───────────────────────────────────────────────────
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        messages,
        ...(outputConfig ? { output_config: outputConfig } : {}),
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return json({ error: err?.error?.message || `Claude API error ${res.status}` }, 502);
    }

    const data = await res.json();
    // Take the first TEXT block, not content[0]. On models where thinking is on
    // by default the first block is a thinking block whose text is empty, so
    // indexing [0] returned '' and the caller saw a silent empty answer.
    const text = (Array.isArray(data.content)
      ? data.content.find((b: { type?: string }) => b?.type === 'text')?.text
      : '') || '';
    return json({ text, stop_reason: data.stop_reason ?? null }, 200);
  } catch (err) {
    return json({ error: (err as Error).message || 'Unexpected error' }, 500);
  }
});

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
