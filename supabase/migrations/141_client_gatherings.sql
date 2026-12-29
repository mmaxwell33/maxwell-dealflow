-- 141_client_gatherings.sql
-- Step 9: client get-togethers (js/gatherings.js, rsvp.html).
--
--   client_events          one row per dinner or get-together
--   client_event_invites   one row per client household, with its own token
--   clients                "stop event invites" flag and the token for that link
--   expenses               new category and a link to the event
--
-- The public page never reads these tables. It goes through three functions
-- that each work on one token only. Opting out of event invites has no effect
-- on deal emails.
--
-- (140 is the shelved deal_extractions table on feat/ai-offer-drop.)
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

-- 1. Events
CREATE TABLE IF NOT EXISTS public.client_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT 'Holiday dinner',
  starts_at   timestamptz NOT NULL,
  place_name  text NOT NULL,
  address     text NOT NULL,
  note        text,
  plus_one    boolean NOT NULL DEFAULT false,
  rsvp_by     date,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_events_agent_idx ON public.client_events (agent_id, starts_at);

ALTER TABLE public.client_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS client_events_own ON public.client_events;
CREATE POLICY client_events_own ON public.client_events
  FOR ALL TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (agent_id = auth.uid());

-- 2. Invites. party_size is how many people are named on the invite (a couple
--    is 2), so the headcount is right for the reservation.
CREATE TABLE IF NOT EXISTS public.client_event_invites (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id             uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  event_id             uuid NOT NULL REFERENCES public.client_events(id) ON DELETE CASCADE,
  client_id            uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  token                uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  names                text NOT NULL DEFAULT '',
  party_size           int  NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 10),
  status               text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','yes','yes_plus_one','no')),
  responded_at         timestamptz,
  sent_at              timestamptz,
  day_before_queued_at timestamptz,
  thanks_queued_at     timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, client_id)
);
CREATE INDEX IF NOT EXISTS client_event_invites_event_idx  ON public.client_event_invites (event_id);
CREATE INDEX IF NOT EXISTS client_event_invites_client_idx ON public.client_event_invites (client_id);

ALTER TABLE public.client_event_invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS client_event_invites_own ON public.client_event_invites;
CREATE POLICY client_event_invites_own ON public.client_event_invites
  FOR ALL TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (
    agent_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.client_events e WHERE e.id = event_id AND e.agent_id = auth.uid())
    AND EXISTS (SELECT 1 FROM public.clients c WHERE c.id = client_id AND c.agent_id = auth.uid())
  );

-- 3. Opt-out. The token sits on the client, not the invite, so the link in an
--    old email keeps working even if the event is deleted.
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS event_invites_off    boolean NOT NULL DEFAULT false;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS event_invites_off_at timestamptz;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS event_stop_token     uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS clients_event_stop_token_idx ON public.clients (event_stop_token);

-- 4. Expenses: one new category, and which event a receipt belongs to
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES public.client_events(id) ON DELETE SET NULL;
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_category_check CHECK (category IN (
  'brokerage_fees','dues_licence','marketing','client_gifts','client_entertainment','meals',
  'vehicle','phone_internet','software','other'));

-- 5. What the reply page may see for one token
CREATE OR REPLACE FUNCTION public.event_invite_load(p_token uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'title', e.title, 'starts_at', e.starts_at, 'place_name', e.place_name,
    'address', e.address, 'note', e.note, 'plus_one', e.plus_one,
    'names', i.names, 'party_size', i.party_size, 'status', i.status,
    'closed', e.starts_at < now())
  FROM public.client_event_invites i
  JOIN public.client_events e ON e.id = i.event_id
  WHERE i.token = p_token;
$$;

-- 6. Record a reply. The same answer twice changes and logs nothing. A changed
--    mind is saved as the new answer until the event starts.
CREATE OR REPLACE FUNCTION public.event_invite_reply(p_token uuid, p_answer text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  i public.client_event_invites;
  e public.client_events;
  c_name text; c_email text;
BEGIN
  IF p_answer IS NULL OR p_answer NOT IN ('yes','yes_plus_one','no') THEN
    RAISE EXCEPTION 'invalid answer';
  END IF;
  SELECT * INTO i FROM public.client_event_invites WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid link'; END IF;
  SELECT * INTO e FROM public.client_events WHERE id = i.event_id;
  IF e.starts_at < now() THEN RAISE EXCEPTION 'event has passed'; END IF;
  IF p_answer = 'yes_plus_one' AND NOT e.plus_one THEN RAISE EXCEPTION 'guests are not included'; END IF;

  IF i.status IS DISTINCT FROM p_answer THEN
    UPDATE public.client_event_invites
       SET status = p_answer, responded_at = now() WHERE id = i.id;
    SELECT full_name, email INTO c_name, c_email FROM public.clients WHERE id = i.client_id;
    INSERT INTO public.activity_log (agent_id, client_id, activity_type, description, client_name, client_email)
    VALUES (i.agent_id, i.client_id, 'EVENT_REPLY',
      CASE p_answer WHEN 'yes' THEN 'Coming to ' WHEN 'yes_plus_one' THEN 'Coming with a guest to ' ELSE 'Can''t make it to ' END || e.title,
      c_name, c_email);
    -- A follow-up still waiting for approval no longer applies
    UPDATE public.approval_queue SET status = 'Skipped', updated_at = now()
     WHERE agent_id = i.agent_id AND related_id = i.id::text AND status IN ('Pending','Scheduled','Failed')
       AND (approval_type = 'Event Follow-Up' OR (p_answer = 'no' AND approval_type = 'Event Reminder'));
  END IF;
  RETURN public.event_invite_load(p_token);
END;
$$;

-- 7. Stop (or, from the undo link, restart) event invites for one address.
--    Only touches event emails. Deal emails never look at this flag.
CREATE OR REPLACE FUNCTION public.event_invites_stop(p_token uuid, p_off boolean DEFAULT true)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  c public.clients;
  v_off boolean := coalesce(p_off, true);
BEGIN
  SELECT * INTO c FROM public.clients WHERE event_stop_token = p_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid link'; END IF;
  IF c.event_invites_off IS DISTINCT FROM v_off THEN
    UPDATE public.clients
       SET event_invites_off = v_off, event_invites_off_at = CASE WHEN v_off THEN now() END
     WHERE id = c.id
        OR (agent_id = c.agent_id AND coalesce(trim(c.email), '') <> ''
            AND lower(trim(email)) = lower(trim(c.email)));
    INSERT INTO public.activity_log (agent_id, client_id, activity_type, description, client_name, client_email)
    VALUES (c.agent_id, c.id, CASE WHEN v_off THEN 'EVENT_INVITES_OFF' ELSE 'EVENT_INVITES_ON' END,
      CASE WHEN v_off THEN 'Asked to stop event invites' ELSE 'Turned event invites back on' END, c.full_name, c.email);
  END IF;
  IF v_off THEN
    UPDATE public.approval_queue SET status = 'Skipped', updated_at = now()
     WHERE agent_id = c.agent_id AND approval_type LIKE 'Event %'
       AND status IN ('Pending','Scheduled','Failed')
       AND lower(trim(client_email)) = lower(trim(c.email));
  END IF;
  RETURN v_off;
END;
$$;

REVOKE ALL ON FUNCTION public.event_invite_load(uuid)            FROM PUBLIC;
REVOKE ALL ON FUNCTION public.event_invite_reply(uuid, text)     FROM PUBLIC;
REVOKE ALL ON FUNCTION public.event_invites_stop(uuid, boolean)  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.event_invite_load(uuid)           TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_invite_reply(uuid, text)    TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_invites_stop(uuid, boolean) TO anon, authenticated;

-- 8. When an event email actually goes out (approved now or sent on schedule):
--    mark the invite sent, log it to the client, and for a thank-you update
--    last_contact. Never allowed to get in the way of the send itself.
CREATE OR REPLACE FUNCTION public.event_email_sent()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  i public.client_event_invites;
  t text;
BEGIN
  BEGIN
    SELECT * INTO i FROM public.client_event_invites
     WHERE id::text = NEW.related_id AND agent_id = NEW.agent_id;
    IF FOUND THEN
      SELECT title INTO t FROM public.client_events WHERE id = i.event_id;
      IF NEW.approval_type = 'Event Invite' THEN
        UPDATE public.client_event_invites SET sent_at = coalesce(sent_at, now()) WHERE id = i.id;
      ELSIF NEW.approval_type = 'Event Thank You' THEN
        UPDATE public.clients SET last_contact = now() WHERE id = i.client_id;
      END IF;
      INSERT INTO public.activity_log (agent_id, client_id, activity_type, description, client_name, client_email)
      VALUES (i.agent_id, i.client_id,
        CASE NEW.approval_type WHEN 'Event Invite' THEN 'EVENT_INVITED' WHEN 'Event Thank You' THEN 'EVENT_THANKED' ELSE 'EVENT_REMINDED' END,
        CASE NEW.approval_type WHEN 'Event Invite' THEN 'Invited to ' WHEN 'Event Thank You' THEN 'Thanked for coming to ' ELSE 'Reminded about ' END || t,
        NEW.client_name, NEW.client_email);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'event_email_sent: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.event_email_sent() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS event_email_sent ON public.approval_queue;
CREATE TRIGGER event_email_sent
  AFTER UPDATE OF status ON public.approval_queue
  FOR EACH ROW
  WHEN (NEW.status = 'Approved' AND OLD.status IS DISTINCT FROM 'Approved' AND NEW.approval_type LIKE 'Event %')
  EXECUTE FUNCTION public.event_email_sent();

-- Check:
--   SELECT to_regclass('public.client_events'), to_regclass('public.client_event_invites');
--   SELECT count(*) FROM public.clients WHERE event_stop_token IS NULL;   -- 0
