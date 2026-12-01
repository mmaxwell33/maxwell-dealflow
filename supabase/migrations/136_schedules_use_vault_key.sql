-- 136_schedules_use_vault_key.sql
-- The 8 scheduled edge-function calls send the project's service key, read
-- from Supabase Vault when each job runs, instead of a key written into the
-- job. Pairs with _shared/scheduler-only.ts, which makes those functions
-- refuse anyone else (before this, the public anon key from config.js could
-- run them, and daily-briefing returned the finance snapshot).
--
-- It also repairs three schedules that were not running at all: on
-- 2026-12-01 daily-automation (client reminders, financing push) and
-- morning-briefing returned 401 "Invalid JWT" because their stored key had
-- been masked with dots, and daily-money-briefing used an old key.
--
-- BEFORE running this, add the key to Vault yourself (it never goes in git):
--   select vault.create_secret('<service_role key>', 'dealflow_service_key');
-- This migration stops with an error if that entry is missing, so the
-- schedules are never left pointing at nothing.
--
-- AFTER running it, deploy the 8 functions. Same names and times as before.
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'dealflow_service_key') THEN
    RAISE EXCEPTION 'Add the service key to Vault first: select vault.create_secret(''<service_role key>'', ''dealflow_service_key'');';
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- One helper so every job builds the same headers. SECURITY DEFINER with a
-- fixed search_path, callable only by postgres (the cron owner).
CREATE OR REPLACE FUNCTION public.dealflow_call_function(p_name text, p_timeout_ms integer DEFAULT 5000)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, vault, pg_temp
AS $fn$
DECLARE
  v_key text;
BEGIN
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'dealflow_service_key';
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'dealflow_service_key missing from Vault';
  END IF;
  RETURN net.http_post(
    url := 'https://bxwmbrdndsetjwcexwpc.supabase.co/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := '{}'::jsonb,
    timeout_milliseconds := p_timeout_ms
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.dealflow_call_function(text, integer) FROM PUBLIC, anon, authenticated;

-- Re-create each schedule with the same name and time
DO $$
DECLARE
  j record;
BEGIN
  FOR j IN SELECT * FROM (VALUES
    ('maxwell-daily-automation',         '30 11 * * *',  'daily-automation',         5000),
    ('maxwell-morning-briefing',         '30 10 * * *',  'morning-briefing',         5000),
    ('daily-money-briefing',             '0 9 * * *',    'daily-briefing',           90000),
    ('weekly-backup',                    '0 2 * * 0',    'backup-data',              60000),
    ('maxwell-send-scheduled',           '*/5 * * * *',  'send-scheduled',           5000),
    ('maxwell-check-completed-viewings', '*/5 * * * *',  'check-completed-viewings', 5000),
    ('broker-deadline-reminders',        '0 11 * * *',   'broker-reminders',         5000),
    ('seller-followup-check',            '*/30 * * * *', 'check-followups',          5000)
  ) AS t(jobname, sched, fn, timeout_ms)
  LOOP
    PERFORM cron.unschedule(j.jobname) WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = j.jobname);
    PERFORM cron.schedule(j.jobname, j.sched,
      format('SELECT public.dealflow_call_function(%L, %s);', j.fn, j.timeout_ms));
  END LOOP;
END $$;

-- Check: every command should read SELECT public.dealflow_call_function(...)
--   SELECT jobname, schedule, command FROM cron.job ORDER BY jobname;
