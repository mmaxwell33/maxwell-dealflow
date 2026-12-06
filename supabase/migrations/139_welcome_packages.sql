-- ─────────────────────────────────────────────────────────────────────────────
-- 139_welcome_packages.sql
-- The Welcome Home package: what Maxwell hands a buyer on closing day (printed)
-- and emails them (digital). One per deal.
--
--   info        → the details only Maxwell can fill in: shut-off locations,
--                 furnace filter size, mailbox number, garbage day, things to
--                 watch, alarm/garage codes, his personal note. Codes are
--                 printed for the client and never shown on any portal.
--   prep        → Maxwell's own "collect before closing day" ticks, keyed by
--                 item key: { "plan": true, "manuals": true, ... }.
--   doc_ids     → which deal_documents rows go into the package (house plan,
--                 MLS sheet, survey, warranties). Files themselves stay in
--                 deal_documents / the private deal-docs bucket.
--   printed_at / sent_at → when the hard copy was made and the digital copy
--                 queued in Approvals.
--
-- Agent-only: no token, no public function. Run in the Supabase SQL Editor.
-- Safe to re-run.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.welcome_packages (
  id           uuid primary key default gen_random_uuid(),
  agent_id     uuid not null references public.agents(id) on delete cascade,
  pipeline_id  uuid not null unique references public.pipeline(id) on delete cascade,
  client_id    uuid references public.clients(id) on delete set null,
  info         jsonb not null default '{}'::jsonb,
  prep         jsonb not null default '{}'::jsonb,
  doc_ids      uuid[] not null default '{}'::uuid[],
  printed_at   timestamptz,
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists welcome_packages_agent_idx on public.welcome_packages (agent_id);

alter table public.welcome_packages enable row level security;

drop policy if exists "Agents manage own welcome packages" on public.welcome_packages;
create policy "Agents manage own welcome packages"
  on public.welcome_packages for all
  using  (auth.uid() = agent_id)
  with check (auth.uid() = agent_id);

grant select, insert, update, delete on public.welcome_packages to authenticated;
