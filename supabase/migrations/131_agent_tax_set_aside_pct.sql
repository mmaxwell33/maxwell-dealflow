-- 131_agent_tax_set_aside_pct.sql
-- The income tax rate used for "Set aside so far this year" on Commissions
-- (js/taxsetaside.js). Default 30%: a common rule of thumb for self-employed
-- agents in NL (income tax plus both halves of CPP). Each agent can change it
-- on the Commissions screen to the figure their accountant gives them.
--
-- agents already has row level security and an agent can already update their
-- own row (the eXp cap on the same screen is saved that way), so no new policy
-- is needed.
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS tax_set_aside_pct numeric(5,2) NOT NULL DEFAULT 30;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agents_tax_set_aside_pct_range') THEN
    ALTER TABLE public.agents
      ADD CONSTRAINT agents_tax_set_aside_pct_range CHECK (tax_set_aside_pct >= 0 AND tax_set_aside_pct <= 60);
  END IF;
END $$;

COMMENT ON COLUMN public.agents.tax_set_aside_pct IS
  'Income tax set-aside rate (%) applied to commission minus brokerage fees on the Commissions screen. Estimate only.';
