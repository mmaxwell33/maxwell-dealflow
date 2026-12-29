-- 143_share_posts.sql
-- Step 10, Part 2: make a post from a deal (js/share.js).
--
--   share_settings   name, phone, email, brokerage, headshot, logo, caption
--                    rules. One row per agent.
--   share_posts      one row per post: the caption, what was typed and the
--                    finished checklist. DealFlow never posts anything itself.
--   pipeline         the client's yes to sharing (date and how), and the
--                    listing brokerage's name and phone
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

ALTER TABLE public.pipeline ADD COLUMN IF NOT EXISTS share_yes_date          date;
ALTER TABLE public.pipeline ADD COLUMN IF NOT EXISTS share_yes_how           text;
ALTER TABLE public.pipeline ADD COLUMN IF NOT EXISTS listing_brokerage       text;
ALTER TABLE public.pipeline ADD COLUMN IF NOT EXISTS listing_brokerage_phone text;

CREATE TABLE IF NOT EXISTS public.share_settings (
  agent_id       uuid PRIMARY KEY DEFAULT auth.uid(),
  name           text,
  phone          text,
  email          text,
  brokerage      text,
  headshot_path  text,
  logo_path      text,
  caption_rules  text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.share_posts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id     uuid NOT NULL DEFAULT auth.uid(),
  pipeline_id  uuid REFERENCES public.pipeline(id) ON DELETE SET NULL,
  listing_id   uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  post_type    text NOT NULL CHECK (post_type IN ('accepted','closed','listed','thanks')),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','saved','hidden')),
  fields       jsonb NOT NULL DEFAULT '{}'::jsonb,
  caption      text,
  checklist    jsonb NOT NULL DEFAULT '[]'::jsonb,
  saved_at     timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS share_posts_agent_idx    ON public.share_posts (agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS share_posts_pipeline_idx ON public.share_posts (pipeline_id);

ALTER TABLE public.share_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.share_posts    ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS share_settings_own ON public.share_settings;
CREATE POLICY share_settings_own ON public.share_settings FOR ALL TO authenticated
  USING (agent_id = auth.uid()) WITH CHECK (agent_id = auth.uid());
DROP POLICY IF EXISTS share_posts_own ON public.share_posts;
CREATE POLICY share_posts_own ON public.share_posts FOR ALL TO authenticated
  USING (agent_id = auth.uid()) WITH CHECK (agent_id = auth.uid());
