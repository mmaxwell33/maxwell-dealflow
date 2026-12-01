-- 135_expenses.sql
-- Step 5: business expenses from receipts, on the Commissions screen
-- (Expenses tab, js/expenses.js).
--
-- A row starts as 'suggested' (read from a Gmail receipt by the scan-receipts
-- function, or from a photo / PDF of a paper receipt) and is only counted once
-- Maxwell taps Log ('logged'). Dismiss keeps the row as 'dismissed' so the
-- same email is never suggested twice. Cash expenses are typed in ('manual').
--
-- Receipt files live in the PRIVATE 'receipts' bucket under the agent's own
-- folder (<auth.uid()>/...). The Gmail reader only ever reads mail; it never
-- sends, deletes, labels or marks anything.
--
-- Run by hand in the Supabase SQL Editor. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.expenses (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id         uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  expense_date     date,
  vendor           text,
  amount           numeric(12,2),
  hst_paid         numeric(12,2) NOT NULL DEFAULT 0,
  category         text NOT NULL DEFAULT 'other' CHECK (category IN (
                     'brokerage_fees','dues_licence','marketing','client_gifts','meals',
                     'vehicle','phone_internet','software','other')),
  receipt_path     text,
  receipt_name     text,
  source           text NOT NULL DEFAULT 'manual' CHECK (source IN ('gmail','upload','manual')),
  gmail_message_id text,
  status           text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','logged','dismissed')),
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, gmail_message_id)
);

CREATE INDEX IF NOT EXISTS expenses_agent_status_idx ON public.expenses (agent_id, status, expense_date);

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expenses_own ON public.expenses;
CREATE POLICY expenses_own ON public.expenses
  FOR ALL TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (agent_id = auth.uid());

-- Private receipts bucket, own folder only
INSERT INTO storage.buckets (id, name, public)
VALUES ('receipts', 'receipts', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Agents read their own receipts" ON storage.objects;
CREATE POLICY "Agents read their own receipts" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Agents add their own receipts" ON storage.objects;
CREATE POLICY "Agents add their own receipts" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Agents remove their own receipts" ON storage.objects;
CREATE POLICY "Agents remove their own receipts" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text);

-- Check:
--   SELECT id, public FROM storage.buckets WHERE id = 'receipts';
