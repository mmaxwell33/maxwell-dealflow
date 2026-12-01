// Maxwell DealFlow CRM — Supabase Configuration
const SUPABASE_URL = 'https://bxwmbrdndsetjwcexwpc.supabase.co';
// Supabase's new PUBLISHABLE key (public by design; RLS decides what it can
// read). It replaced the classic anon key in Dec 2026, before Supabase retires
// classic keys. The name SUPABASE_ANON_KEY is kept so no other file changes.
const SUPABASE_ANON_KEY ='sb_publishable_hzuCtTfp-IFPNbsIpX0DqQ_LlAWzn3U';

// Claude API proxy endpoint (Supabase Edge Function — added after deploy)
const CLAUDE_PROXY_URL = `${SUPABASE_URL}/functions/v1/claude-chat`;

// Web Push (VAPID) — public key for push subscription
// Private key lives ONLY in Supabase secrets (never in client code)
const VAPID_PUBLIC_KEY = 'BH3dmIs9gHMMlzYgzzzQ5nDjpHpJmo7mNmM3UBY5hUbAQyiWItJDsJuXqUVQzJCEWITyHpf289ayNt-q5-xV0-I';
const PUSH_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/send-push`;
