-- 133_offer_clauses.sql
-- Smart Offer Builder, Step 3: Maxwell's own clause wording.
--
-- These are notes for his WEBForms entry, nothing more. DealFlow never writes
-- or fills the offer form and never collects signatures (WEBForms and
-- SkySlope do that). A clause is shown on the offer form only once its status
-- is 'approved', so no wording is used until Maxwell has approved it.
--
--   key         short stable name, unique per agent (e.g. 'appliances')
--   body        the wording, with [placeholders] such as [appliance_list]
--   applies_to  buy | sell | new_build | all
--   trigger     the offer check-off that ticks it: appliances, walkthrough,
--               survey_rpr, garbage_bins_stay, always, or manual
--   default_on  ticked by default when its trigger has nothing to say
--   status      draft | approved | retired (retire instead of delete)
--
-- Seeds Maxwell's four clauses as DRAFTS for his account only.
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.offer_clauses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  key         text NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  applies_to  text NOT NULL DEFAULT 'buy'    CHECK (applies_to IN ('buy','sell','new_build','all')),
  trigger     text NOT NULL DEFAULT 'manual' CHECK (trigger IN ('appliances','walkthrough','survey_rpr','garbage_bins_stay','always','manual')),
  default_on  boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'draft'  CHECK (status IN ('draft','approved','retired')),
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, key)
);

ALTER TABLE public.offer_clauses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS offer_clauses_own ON public.offer_clauses;
CREATE POLICY offer_clauses_own ON public.offer_clauses
  FOR ALL TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (agent_id = auth.uid());

CREATE INDEX IF NOT EXISTS offer_clauses_agent_idx ON public.offer_clauses (agent_id, sort_order);

-- Maxwell's clauses, as drafts, only if his agents row exists (fe551eb0...).
INSERT INTO public.offer_clauses (agent_id, key, title, body, applies_to, trigger, default_on, status, sort_order)
SELECT a.id, v.key, v.title, v.body, 'buy', v.trigger, true, 'draft', v.sort_order
FROM public.agents a
CROSS JOIN (VALUES
  ('appliances',  'Appliances included',
   'Vendor agrees to include the following appliances as viewed: [appliance_list].',
   'appliances', 1),
  ('walkthrough', 'Final walk-through',
   'Purchasers shall be allowed a final walk through of the property on the day of closing.',
   'walkthrough', 2),
  ('survey_rpr',  'Survey and real property report',
   'Vendor shall provide a survey and real property report. Should any new documents be required, the cost shall be split 50/50 between Vendor and Purchasers.',
   'survey_rpr', 3),
  ('garbage_bins','Garbage bins stay',
   'Municipal garbage bins shall remain with the property.',
   'garbage_bins_stay', 4)
) AS v(key, title, body, trigger, sort_order)
WHERE a.id::text LIKE 'fe551eb0%'
ON CONFLICT (agent_id, key) DO NOTHING;

-- Check:
--   SELECT key, status, sort_order FROM public.offer_clauses ORDER BY sort_order;
