-- ─────────────────────────────────────────────────────────────────────────────
-- 140_deal_extractions.sql
-- AI offer drop (js/aiflow.js): one row per signed offer dropped on the Deals
-- screen. Keeps what the AI read, where it read it, and what Maxwell changed,
-- so any value can be checked later and accuracy can be measured.
--
--   fields  → [{ key, label, value, original, page, quote, check, reason }]
--             quote is at most 100 characters around the value. Clauses keep
--             a one-line summary and the page only, never their wording.
--   file_path → the signed offer in the private deal-docs bucket.
--   started_at / confirmed_at → minutes from drop to "Confirm deal".
--   edits   → how many values Maxwell changed on the confirm screen.
--
-- Agent-only (RLS on agent_id). Run in the Supabase SQL Editor. Safe to re-run.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.deal_extractions (
  id            uuid primary key default gen_random_uuid(),
  agent_id      uuid not null references public.agents(id) on delete cascade,
  offer_id      text,                                -- offers.id (that table predates migrations, so no FK)
  client_id     uuid references public.clients(id) on delete set null,
  file_path     text,
  file_name     text,
  model         text,
  fields        jsonb not null default '[]'::jsonb,
  edits         integer not null default 0,
  status        text not null default 'read',        -- read → confirmed (or abandoned)
  started_at    timestamptz not null default now(),
  confirmed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists deal_extractions_agent_idx on public.deal_extractions (agent_id, created_at desc);

alter table public.deal_extractions enable row level security;

drop policy if exists "Agents manage own deal extractions" on public.deal_extractions;
create policy "Agents manage own deal extractions"
  on public.deal_extractions for all
  using  (auth.uid() = agent_id)
  with check (auth.uid() = agent_id);

grant select, insert, update, delete on public.deal_extractions to authenticated;
