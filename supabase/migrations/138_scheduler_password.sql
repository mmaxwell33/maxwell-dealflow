-- 138_scheduler_password.sql
-- The scheduler proves itself with its own random password, created inside
-- the database, instead of a copy of a Supabase API key.
--
-- Why: copying Supabase keys by hand into Vault failed several times on
-- 2026-12-01 (the dashboard and CLI show new secret keys masked with dots),
-- leaving every scheduled job refused. With this, nobody copies a key:
--   1. a 64-character random password is generated here, straight into
--      Vault as 'dealflow_scheduler_secret'. No one sees it.
--   2. dealflow_call_function sends it in the header x-dealflow-scheduler.
--   3. each scheduled function reads it through dealflow_scheduler_secret(),
--      which only the service role may call (the functions use their own
--      built-in key, filled in by Supabase), and compares
--      (_shared/scheduler-only.ts).
-- It does not depend on Supabase's classic or new keys, so key changes and
-- rotations no longer touch the scheduler. The old 'dealflow_service_key'
-- Vault entry is no longer used by the schedules.
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run (keeps an existing
-- password). Schedules are not changed.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'dealflow_scheduler_secret') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'dealflow_scheduler_secret',
      'Scheduler password for DealFlow cron calls (migration 138)');
  END IF;
END $$;

-- Read by the scheduled functions with the service role only
CREATE OR REPLACE FUNCTION public.dealflow_scheduler_secret()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $fn$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dealflow_scheduler_secret';
$fn$;

REVOKE ALL ON FUNCTION public.dealflow_scheduler_secret() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dealflow_scheduler_secret() TO service_role;

-- The schedules send the password (no API key needed: these functions check
-- callers themselves and run with verify_jwt off, see supabase/config.toml)
CREATE OR REPLACE FUNCTION public.dealflow_call_function(p_name text, p_timeout_ms integer DEFAULT 5000)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, vault, pg_temp
AS $fn$
DECLARE
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'dealflow_scheduler_secret';
  IF v_secret IS NULL THEN
    RAISE EXCEPTION 'dealflow_scheduler_secret missing from Vault (run migration 138)';
  END IF;
  RETURN net.http_post(
    url := 'https://bxwmbrdndsetjwcexwpc.supabase.co/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dealflow-scheduler', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := p_timeout_ms
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.dealflow_call_function(text, integer) FROM PUBLIC, anon, authenticated;
