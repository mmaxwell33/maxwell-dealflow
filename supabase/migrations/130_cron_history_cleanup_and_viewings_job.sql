-- 130_cron_history_cleanup_and_viewings_job.sql
-- Ease the load on the small (Nano) database after the 2026-11-30 outage,
-- when the project ran out of its Disk IO budget and every request timed out.
--
-- 1. The scheduler's run history (cron.job_run_details) was never cleaned:
--    about 90,000 rows since April. pg_cron scans the whole table on every
--    start. TRUNCATE empties it in one cheap step (a row-by-row DELETE of that
--    many rows would itself spend disk budget). The history is diagnostic only.
--
-- 2. A nightly job keeps that history to the last 7 days from now on.
--
-- 3. maxwell-check-completed-viewings (migration 047) has run every 5 minutes
--    since May against a placeholder address and failed every time, so it
--    never did its job. Re-pointed at the real project, but left PAUSED:
--    the check-completed-viewings function itself still fails (it reads
--    viewings.agent_id and client_name, which do not exist, and parses times
--    wrongly). Turn it on with the line at the bottom once the fixed function
--    is deployed. What it does: marks finished viewings Completed and sends a
--    "How was the viewing?" push to Maxwell's phone, even when the app is
--    closed. No emails.
--    The key below is the public anon key already in config.js, not a secret.
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 1. Empty the old run history
TRUNCATE cron.job_run_details;

-- 2. Keep only the last 7 days, every night at 03:25 UTC
SELECT cron.unschedule('cron-history-cleanup')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cron-history-cleanup');

SELECT cron.schedule(
  'cron-history-cleanup',
  '25 3 * * *',
  $$ DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days' $$
);

-- 3. Fix the viewing completion job (same schedule, real address)
SELECT cron.unschedule('maxwell-check-completed-viewings')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'maxwell-check-completed-viewings');

SELECT cron.schedule(
  'maxwell-check-completed-viewings',
  '*/5 * * * *',
  $$
  SELECT net.http_post(
    url     := 'https://bxwmbrdndsetjwcexwpc.supabase.co/functions/v1/check-completed-viewings',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ4d21icmRuZHNldGp3Y2V4d3BjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ5OTgzOTgsImV4cCI6MjA5MDU3NDM5OH0.zHSYjhbbZqG4Bx76Jyrjpak2mwPrkQKk42ZOBkhYkzc'
    ),
    body    := '{}'::jsonb
  );
  $$
);

-- Paused until the fixed function is deployed
SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'maxwell-check-completed-viewings'),
  active := false
);

-- Check afterwards:
--   SELECT jobname, schedule, active FROM cron.job ORDER BY jobname;
--
-- LATER, once the fixed check-completed-viewings function is deployed:
--   SELECT cron.alter_job(
--     (SELECT jobid FROM cron.job WHERE jobname = 'maxwell-check-completed-viewings'),
--     active := true);
