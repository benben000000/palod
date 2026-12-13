-- Public read-only catalog
ALTER TABLE public.promo_catalog ENABLE ROW LEVEL SECURITY;
CREATE POLICY "promo_catalog_read_all" ON public.promo_catalog
  FOR SELECT TO authenticated, anon USING (is_active = TRUE);

-- Server-only webhook log (zero client access)
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

-- Strict tenant-owned tables (user_id = auth.uid())
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'business_profiles','payment_intents','user_promos','workspace_sessions',
    'agent_jobs','credit_ledger','uploaded_artifacts','receipt_rows',
    'bank_transactions','socmed_outputs','dtr_rows','payroll_runs','payroll_run_items'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (auth.uid() = user_id);',
      tbl || '_select_own', tbl
    );
  END LOOP;
END $$;

-- User write policies ONLY on 0-credit profile & inline-editable data tables
-- (Never allow direct client INSERT/UPDATE on user_promos, credit_ledger, agent_jobs, payment_intents!)
CREATE POLICY "business_profiles_upsert_own" ON public.business_profiles
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "workspace_sessions_write_own" ON public.workspace_sessions
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "receipt_rows_update_own" ON public.receipt_rows
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "bank_transactions_update_own" ON public.bank_transactions
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "socmed_outputs_update_own" ON public.socmed_outputs
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "dtr_rows_update_own" ON public.dtr_rows
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Private Storage Bucket: `tingi-uploads` (path: `{user_id}/{workspace_id}/{filename}`)
INSERT INTO storage.buckets (id, name, public) VALUES ('tingi-uploads', 'tingi-uploads', FALSE)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "tingi_uploads_insert_own" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'tingi-uploads' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "tingi_uploads_select_own" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'tingi-uploads' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "tingi_uploads_delete_own" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'tingi-uploads' AND (storage.foldername(name))[1] = auth.uid()::text);
