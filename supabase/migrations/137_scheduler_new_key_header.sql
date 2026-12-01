-- 137_scheduler_new_key_header.sql
-- Step 3 of moving off Supabase's classic API keys.
--
-- dealflow_call_function (migration 136) sent the Vault key as
-- "Authorization: Bearer <key>". Supabase's new secret keys (sb_secret_...)
-- are not JWTs and belong in the "apikey" header. This version sends:
--   apikey: <key>                 always
--   Authorization: Bearer <key>   only when the key is a classic JWT (eyJ...)
-- so it works with whichever key is in Vault ('dealflow_service_key'), and
-- the swap to the new secret key can happen without touching the schedules.
-- The 8 scheduled functions accept a service key in either header
-- (_shared/scheduler-only.ts + _shared/keys.ts).
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run. Same name,
-- arguments and permissions as before; the schedules are not changed.

CREATE OR REPLACE FUNCTION public.dealflow_call_function(p_name text, p_timeout_ms integer DEFAULT 5000)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, vault, pg_temp
AS $fn$
DECLARE
  v_key text;
  v_headers jsonb;
BEGIN
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'dealflow_service_key';
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'dealflow_service_key missing from Vault';
  END IF;
  v_headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', v_key);
  IF v_key LIKE 'eyJ%' THEN
    v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_key);
  END IF;
  RETURN net.http_post(
    url := 'https://bxwmbrdndsetjwcexwpc.supabase.co/functions/v1/' || p_name,
    headers := v_headers,
    body := '{}'::jsonb,
    timeout_milliseconds := p_timeout_ms
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.dealflow_call_function(text, integer) FROM PUBLIC, anon, authenticated;
