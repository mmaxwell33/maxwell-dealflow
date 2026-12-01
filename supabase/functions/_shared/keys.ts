// _shared/keys.ts
// Supabase API keys for edge functions, classic and new (migration to the new
// publishable / secret keys before the classic anon / service_role keys are
// retired, late 2026 / early 2027).
//
// The runtime gives functions both kinds:
//   classic: SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY   (JWTs, 'eyJ...')
//   new:     SUPABASE_SECRET_KEYS, SUPABASE_PUBLISHABLE_KEYS (JSON, keyed by
//            name, e.g. {"default":"sb_secret_..."})
//
// ACCEPTING: isServiceKey() accepts any of them, so callers can switch keys
// without breaking anything.
// SENDING: secretKey() / publicKey() return the key this function uses for its
// own calls. While PREFER_NEW is false they return the classic key (no change
// from before); flipping it to true is the one switch that moves outgoing
// calls to the new keys, done before the classic keys are turned off.

// Flipped Dec 2026 (step 3): outgoing calls use the new keys, falling back
// to the classic ones only if a new key is missing.
const PREFER_NEW = true;

function parseKeys(name: string): string[] {
  const raw = Deno.env.get(name);
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (typeof v === 'string') return [v];
    if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? x : x?.api_key || x?.key || '')).filter(Boolean);
    if (v && typeof v === 'object') {
      // 'default' first, then any others
      const vals = Object.entries(v).sort(([a], [b]) => (a === 'default' ? -1 : b === 'default' ? 1 : 0))
        .map(([, x]) => (typeof x === 'string' ? x : (x as { api_key?: string })?.api_key || ''));
      return vals.filter(Boolean);
    }
  } catch { return raw.startsWith('sb_') ? [raw] : []; }
  return [];
}

export function newSecretKeys(): string[] { return parseKeys('SUPABASE_SECRET_KEYS'); }
export function newPublishableKeys(): string[] { return parseKeys('SUPABASE_PUBLISHABLE_KEYS'); }

// Every key that means "this is our own server"
export function serviceKeys(): string[] {
  return [Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', ...newSecretKeys()].filter(Boolean);
}

// The secret key this function sends on its own calls
export function secretKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const fresh = newSecretKeys()[0] ?? '';
  return (PREFER_NEW ? (fresh || legacy) : (legacy || fresh));
}

// The public key this function uses to act as a signed-in user
export function publicKey(): string {
  const legacy = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const fresh = newPublishableKeys()[0] ?? '';
  return (PREFER_NEW ? (fresh || legacy) : (legacy || fresh));
}

function sameString(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// The key or token a caller sent: Authorization: Bearer ..., else apikey
export function callerToken(req: Request): string {
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  return bearer || (req.headers.get('apikey') || '').trim();
}

// True when the token is one of this project's service keys (classic or new)
export function isServiceKey(token: string): boolean {
  if (!token) return false;
  let ok = false;
  for (const k of serviceKeys()) ok = sameString(token, k) || ok;   // no early exit
  return ok;
}

// True when ANY header carries a service key (callers may use either header)
export function hasServiceKey(req: Request): boolean {
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const apikey = (req.headers.get('apikey') || '').trim();
  return isServiceKey(bearer) || isServiceKey(apikey);
}

// Headers for a call this function makes with a secret key. New keys are not
// JWTs, so they go in apikey only; a classic key goes in both, as before.
export function serviceHeaders(key = secretKey()): Record<string, string> {
  return key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}
