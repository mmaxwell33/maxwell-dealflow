-- 132_offer_terms_and_date_defaults.sql
-- Smart Offer Builder, Step 2.
--
-- 1. offers.offer_terms: the check-off answers for one offer (deposit,
--    irrevocable, inspection / financing / sale of property with days,
--    survey or RPR, walk-through, appliances, exclusions, bins, new build,
--    closing date, chosen clauses). One set per offer, so it lives on the
--    offer as jsonb and is covered by the offers row level security already
--    in place. js/dealdates.js (DealDates.cleanTerms) keeps it to the known
--    fields with the right types. Written by the offer form from Step 3.
--
-- 2. agents.deal_date_defaults: the numbers behind the suggested dates
--    (js/dealdates.js). Empty means the built-in defaults: inspection 7 days,
--    financing 10 days, closing 21 days without inspection and 28 with.
--    Edited in Settings, "Deal date defaults". An agent already updates only
--    their own agents row, so no new policy is needed.
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

ALTER TABLE public.offers
  ADD COLUMN IF NOT EXISTS offer_terms jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS deal_date_defaults jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.offers.offer_terms IS
  'Offer check-off answers (jsonb). Shape enforced in js/dealdates.js DealDates.cleanTerms.';
COMMENT ON COLUMN public.agents.deal_date_defaults IS
  'Suggested-date numbers: inspection_days, financing_days, closing_days_no_inspection, closing_days_with_inspection. Empty = 7 / 10 / 21 / 28.';
