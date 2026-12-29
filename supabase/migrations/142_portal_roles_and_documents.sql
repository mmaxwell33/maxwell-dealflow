-- 142_portal_roles_and_documents.sql
-- Step 10, Part 1: simpler views on the private deal links (stakeholder.html).
--
--   stakeholder_resolve         each role gets only its own details. Until now
--                               every role, an inspector included, was sent the
--                               offer price. A step is complete when it was
--                               really confirmed, not when its date went by.
--   stakeholder_build_progress  client, lender and lawyer only
--   deal_documents.share_on_link   OFF for every document until Maxwell turns
--                               it on. Only a name is sent to the page; the file
--                               opens through the portal-docs function.
--   pipeline.access_notes       access details for the inspector
--   lender_uploads              files a lender sends in. A table of its own, so
--                               no email that attaches "the deal documents" can
--                               ever pick one up.
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

ALTER TABLE public.deal_documents ADD COLUMN IF NOT EXISTS share_on_link boolean NOT NULL DEFAULT false;
ALTER TABLE public.pipeline       ADD COLUMN IF NOT EXISTS access_notes  text;

CREATE TABLE IF NOT EXISTS public.lender_uploads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        uuid NOT NULL,
  pipeline_id     uuid NOT NULL REFERENCES public.pipeline(id) ON DELETE CASCADE,
  stakeholder_id  uuid REFERENCES public.deal_stakeholders(id) ON DELETE SET NULL,
  file_path       text NOT NULL,
  file_name       text NOT NULL,
  file_size_bytes bigint,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lender_uploads_pipeline_idx ON public.lender_uploads (pipeline_id);

-- Own rows, read and delete only. New rows come from the portal-docs function.
ALTER TABLE public.lender_uploads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lender_uploads_read ON public.lender_uploads;
CREATE POLICY lender_uploads_read ON public.lender_uploads
  FOR SELECT TO authenticated USING (agent_id = auth.uid());
DROP POLICY IF EXISTS lender_uploads_delete ON public.lender_uploads;
CREATE POLICY lender_uploads_delete ON public.lender_uploads
  FOR DELETE TO authenticated USING (agent_id = auth.uid());

CREATE OR REPLACE FUNCTION public.stakeholder_resolve(p_token text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  s deal_stakeholders;
  p pipeline;
  o offers;
  v_agent_name text; v_agent_phone text; v_agent_email text;
  v_today  date := (now() AT TIME ZONE 'America/St_Johns')::date;
  v_steps  jsonb := '[]'::jsonb;
  v_docs   jsonb;
  v_people jsonb := '[]'::jsonb;
  -- what this role may see
  is_client boolean; is_lender boolean; is_lawyer boolean; is_inspector boolean;
  sees_price boolean; is_sell boolean; closed boolean;
  fin_done boolean; ins_done boolean; sale_done boolean; dep_done boolean; walk_done boolean;
BEGIN
  SELECT * INTO s FROM deal_stakeholders
   WHERE token = p_token AND revoked_at IS NULL AND token_expires > now();
  IF NOT FOUND THEN RETURN jsonb_build_object('error','invalid_or_expired'); END IF;

  UPDATE deal_stakeholders SET token_expires = now() + interval '90 days', last_accessed = now() WHERE id = s.id;

  SELECT * INTO p FROM pipeline WHERE id = s.pipeline_id;
  SELECT name, phone, email INTO v_agent_name, v_agent_phone, v_agent_email FROM agents WHERE id = s.agent_id;
  IF p.offer_id IS NOT NULL THEN SELECT * INTO o FROM offers WHERE id = p.offer_id; END IF;

  is_client    := s.role = 'client';
  is_lender    := s.role = 'mortgage_broker';
  is_lawyer    := s.role = 'lawyer';
  is_inspector := s.role = 'inspector';
  sees_price   := is_client OR is_lender OR is_lawyer;
  is_sell      := coalesce(p.deal_side, 'buy') = 'sell';
  closed       := coalesce(p.stage, '') IN ('Closed','Done');

  fin_done  := closed OR coalesce(p.financing_status, '')  = 'cleared';
  ins_done  := closed OR coalesce(p.inspection_skipped, false) OR coalesce(p.inspection_status, '') = 'cleared';
  sale_done := closed OR coalesce(p.sale_status, '')       = 'cleared';
  dep_done  := closed OR coalesce(p.deposit_status, '')    = 'cleared'
               OR coalesce(p.deposit_sent, false) OR coalesce(p.deposit_paid, false);
  walk_done := closed OR coalesce(p.walkthrough_skipped, false) OR coalesce(p.walkthrough_date < v_today, false);

  -- Timeline: only the steps that concern this role
  IF sees_price AND o.sent_skyslope_at IS NOT NULL THEN
    v_steps := v_steps || jsonb_build_object('key','sent','label','📨 Offer sent for signature','due_date',o.sent_skyslope_at,'completed',true);
  END IF;
  IF sees_price AND o.signed_at IS NOT NULL THEN
    v_steps := v_steps || jsonb_build_object('key','signed','label','✍️ Offer signed','due_date',o.signed_at,'completed',true);
  END IF;
  IF sees_price AND p.acceptance_date IS NOT NULL THEN
    v_steps := v_steps || jsonb_build_object('key','acceptance','label','✅ Offer accepted','due_date',p.acceptance_date,'completed',p.acceptance_date <= v_today);
  END IF;
  IF (is_client OR is_lawyer OR is_inspector) AND (p.inspection_date IS NOT NULL OR coalesce(p.inspection_skipped,false)) THEN
    v_steps := v_steps || jsonb_build_object('key','inspection',
      'label', CASE WHEN coalesce(p.inspection_skipped,false) THEN '🔍 Inspection (not needed)' ELSE '🔍 Inspection' END,
      'due_date',p.inspection_date,'completed',ins_done);
  END IF;
  IF sees_price AND p.financing_date IS NOT NULL THEN
    v_steps := v_steps || jsonb_build_object('key','financing','label','🏦 Financing','due_date',p.financing_date,'completed',fin_done);
  END IF;
  IF (is_client OR is_lawyer) AND p.sale_condition_date IS NOT NULL THEN
    v_steps := v_steps || jsonb_build_object('key','sale',
      'label', CASE WHEN is_client AND NOT is_sell THEN '🏡 Sale of your home' ELSE '🏡 Sale of the buyer''s home' END,
      'due_date',p.sale_condition_date,'completed',sale_done);
  END IF;
  IF is_client AND (p.walkthrough_date IS NOT NULL OR coalesce(p.walkthrough_skipped,false)) THEN
    v_steps := v_steps || jsonb_build_object('key','walkthrough',
      'label', CASE WHEN coalesce(p.walkthrough_skipped,false) THEN '🚶 Final walkthrough (not needed)' ELSE '🚶 Final walkthrough' END,
      'due_date',p.walkthrough_date,'completed',walk_done);
  END IF;
  IF NOT is_inspector AND p.closing_date IS NOT NULL THEN
    v_steps := v_steps || jsonb_build_object('key','closing','label','🔑 Closing','due_date',p.closing_date,'completed',closed);
  END IF;

  -- Documents: both switches must be on. The name only, never a link.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'doc_type',d.doc_type,'file_name',d.file_name) ORDER BY d.created_at DESC), '[]'::jsonb)
    INTO v_docs FROM deal_documents d
   WHERE d.pipeline_id = p.id AND d.share_on_link AND s.role = ANY(d.visible_to_roles);

  -- Who else a buyer can call
  IF is_client AND NOT is_sell THEN
    IF coalesce(trim(p.lawyer_name),'') <> '' THEN
      v_people := v_people || jsonb_build_object('role','Your lawyer','name',p.lawyer_name,'contact',p.lawyer_contact);
    END IF;
    IF coalesce(trim(p.mortgage_broker_name),'') <> '' THEN
      v_people := v_people || jsonb_build_object('role','Your mortgage broker','name',p.mortgage_broker_name,'contact',coalesce(p.mortgage_broker_phone, p.mortgage_broker_email));
    END IF;
  END IF;

  RETURN jsonb_build_object(
      'ok', true,
      'v', 2,
      'role', s.role,
      'name', s.name,
      'stakeholder_name', s.name,
      'stakeholder_completed_at', s.completed_at,
      'property', p.property_address,
      'mls_number', p.mls_number,
      'side', CASE WHEN is_sell THEN 'sell' ELSE 'buy' END,
      'stage', CASE WHEN sees_price OR closed OR p.stage = 'Fell Through' THEN p.stage ELSE 'Active' END,
      'agent_name',  coalesce(v_agent_name,  'Maxwell Delali Midodzi'),
      'agent_phone', coalesce(v_agent_phone, '(709) 325-0545'),
      'agent_email', v_agent_email,
      'expires_at',  (now() + interval '90 days'),
      'checklist',   v_steps,
      'documents',   v_docs,
      'people',      v_people)
    || CASE WHEN sees_price THEN jsonb_build_object(
         'offer_amount', p.offer_amount,
         'offer_sent_at', o.sent_skyslope_at,
         'offer_signed_at', o.signed_at,
         'acceptance_date', p.acceptance_date,
         'financing_deadline', p.financing_date,
         'financing_done', fin_done) ELSE '{}'::jsonb END
    || CASE WHEN is_client OR is_lawyer OR is_inspector THEN jsonb_build_object(
         'inspection_deadline', p.inspection_date,
         'inspection_skipped', coalesce(p.inspection_skipped, false),
         'inspection_done', ins_done) ELSE '{}'::jsonb END
    || CASE WHEN is_client OR is_lawyer THEN jsonb_build_object(
         'sale_deadline', p.sale_condition_date,
         'sale_done', sale_done) ELSE '{}'::jsonb END
    || CASE WHEN is_client THEN jsonb_build_object(
         'deposit_due', p.deposit_due_date,
         'deposit_done', dep_done,
         'walkthrough_date', p.walkthrough_date,
         'walkthrough_skipped', coalesce(p.walkthrough_skipped, false),
         'walkthrough_done', walk_done) ELSE '{}'::jsonb END
    || CASE WHEN is_inspector THEN jsonb_build_object('access_notes', p.access_notes) ELSE '{}'::jsonb END
    || CASE WHEN NOT is_inspector THEN jsonb_build_object('closing_date', p.closing_date) ELSE '{}'::jsonb END;
END
$function$;

CREATE OR REPLACE FUNCTION public.stakeholder_build_progress(p_token text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_stake deal_stakeholders;
  v_pipe  pipeline;
  v_build new_builds;
BEGIN
  SELECT * INTO v_stake FROM deal_stakeholders
   WHERE token = p_token AND revoked_at IS NULL AND token_expires > now();
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_or_expired');
  END IF;

  SELECT * INTO v_pipe FROM pipeline WHERE id = v_stake.pipeline_id;

  -- Migration 142: the build steps include financing, so an inspector or
  -- anyone outside the deal's own circle does not get them.
  IF v_pipe.deal_type IS DISTINCT FROM 'new_build'
     OR v_stake.role NOT IN ('client','mortgage_broker','lawyer') THEN
    RETURN jsonb_build_object('ok', true, 'is_new_build', false);
  END IF;

  -- Matches how the pipeline links builds to deals: by client (most recent).
  SELECT * INTO v_build FROM new_builds
   WHERE client_id = v_stake.client_id
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_build.id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'is_new_build', true,
                              'current_stage', NULL, 'stage_history', '[]'::jsonb,
                              'pipeline_milestones', '{}'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'is_new_build', true,
    'current_stage',  v_build.current_stage,
    'stage_history',  COALESCE(v_build.stage_history, '[]'::jsonb),
    'pipeline_milestones', COALESCE(v_build.pipeline_milestones, '{}'::jsonb),
    'est_close_date', v_build.est_close_date,
    'lot_address',    v_build.lot_address
  );
END
$function$;

-- Check: SELECT count(*) FROM public.deal_documents WHERE share_on_link;   -- 0
