# Data Model, RLS & Atomic RPCs (`docs/DATA_MODEL.md`)

All monetary values across PostgreSQL use **integer centavos (`BIGINT`)** (`₱50.00 = 5000`), and all event timestamps use **`TIMESTAMPTZ` (UTC)** while business dates (`transaction_date`, `work_date`, `scheduled_date`) use **`DATE`** interpreted in **`Asia/Manila`**.

---

## 1. Entity Relationship Overview

- `auth.users` (Supabase Auth) `1:1` -> `business_profiles` (extended with 12 cumulative bookkeeping rollforward columns and `last_bookkeeping_run_id` -> `bookkeeping_runs`)
- `promo_catalog` `1:N` -> `payment_intents` `1:1` -> `user_promos` (each ₱50 purchase = 1 stackable bucket)
- `user_promos` + `agent_jobs` <-> `credit_ledger` (immutable append-only audit trail)
- `workspace_sessions` `1:N` -> `agent_jobs`, `uploaded_artifacts`, `bookkeeping_runs`, `bookkeeping_entries`, `receipt_rows` *(legacy)*, `bank_transactions`, `socmed_outputs`, `dtr_rows`, `payroll_runs`
- `payroll_runs` `1:N` -> `payroll_run_items`

---

## 2. Complete PostgreSQL DDL (`0001_core_tables.sql`)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Business Profiles (1-Minute Free Onboarding)
CREATE TABLE public.business_profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL CHECK (char_length(trim(business_name)) BETWEEN 1 AND 120),
  tin TEXT CHECK (tin IS NULL OR tin ~ '^[0-9]{3}-[0-9]{3}-[0-9]{3}(-[0-9]{3,5})?$'),
  industry TEXT NOT NULL DEFAULT 'other',
  tax_regime TEXT NOT NULL CHECK (tax_regime IN ('VAT_12', 'NON_VAT_8', 'NON_VAT_PERCENTAGE')),
  pay_frequency TEXT NOT NULL DEFAULT 'SEMI_MONTHLY' CHECK (pay_frequency IN ('SEMI_MONTHLY', 'WEEKLY', 'MONTHLY')),
  statutory_split_mode TEXT NOT NULL DEFAULT 'HALF_ON_15TH_30TH' CHECK (statutory_split_mode IN ('HALF_ON_15TH_30TH', 'FULL_ON_30TH')),
  brand_voice TEXT NOT NULL DEFAULT 'TAGLISH_FRIENDLY' CHECK (brand_voice IN ('TAGLISH_FRIENDLY', 'ENGLISH_PROFESSIONAL', 'TAGALOG_WARM')),
  target_audience TEXT NOT NULL DEFAULT 'Filipino value-conscious shoppers',
  primary_platform TEXT NOT NULL DEFAULT 'FACEBOOK' CHECK (primary_platform IN ('FACEBOOK', 'TIKTOK', 'INSTAGRAM')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Manila' CHECK (timezone = 'Asia/Manila'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Authoritative Server-Side Promo Catalog (Never trust client prices)
CREATE TABLE public.promo_catalog (
  promo_code TEXT PRIMARY KEY,
  agent_code TEXT NOT NULL CHECK (agent_code IN ('accountant', 'socmed', 'payroll')),
  display_name TEXT NOT NULL,
  price_centavos BIGINT NOT NULL CHECK (price_centavos > 0),
  credits_granted INTEGER NOT NULL CHECK (credits_granted > 0),
  validity_hours INTEGER NOT NULL CHECK (validity_hours > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Payment Intents (Tracks PayMongo Checkout Sessions)
CREATE TABLE public.payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  promo_code TEXT NOT NULL REFERENCES public.promo_catalog(promo_code),
  provider TEXT NOT NULL DEFAULT 'paymongo' CHECK (provider IN ('paymongo')),
  provider_session_id TEXT UNIQUE,
  amount_centavos BIGINT NOT NULL CHECK (amount_centavos > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'EXPIRED')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payment_intents_user ON public.payment_intents(user_id, created_at DESC);

-- 4. PayMongo Webhook Idempotency Log
CREATE TABLE public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. User Promos ("Sachet" Credit Buckets — Stackable, Deducted FIFO)
CREATE TABLE public.user_promos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agent_code TEXT NOT NULL CHECK (agent_code IN ('accountant', 'socmed', 'payroll')),
  promo_code TEXT NOT NULL REFERENCES public.promo_catalog(promo_code),
  payment_intent_id UUID NOT NULL UNIQUE REFERENCES public.payment_intents(id),
  credits_total INTEGER NOT NULL CHECK (credits_total > 0),
  credits_remaining INTEGER NOT NULL CHECK (credits_remaining >= 0 AND credits_remaining <= credits_total),
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_user_promos_fifo ON public.user_promos(user_id, agent_code, expires_at ASC)
  WHERE credits_remaining > 0;

-- 6. Workspace Sessions (Cross-Card Chaining Container)
CREATE TABLE public.workspace_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agent_code TEXT NOT NULL CHECK (agent_code IN ('accountant', 'socmed', 'payroll')),
  title TEXT NOT NULL DEFAULT 'Untitled Workspace',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_workspaces_user ON public.workspace_sessions(user_id, agent_code, updated_at DESC);

-- 7. Agent Jobs (Two-Phase Credit State Machine + Idempotency)
CREATE TABLE public.agent_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  agent_code TEXT NOT NULL CHECK (agent_code IN ('accountant', 'socmed', 'payroll')),
  action_card TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  reserved_credits INTEGER NOT NULL CHECK (reserved_credits > 0),
  committed_credits INTEGER NOT NULL DEFAULT 0 CHECK (committed_credits >= 0),
  refunded_credits INTEGER NOT NULL DEFAULT 0 CHECK (refunded_credits >= 0),
  bucket_allocations JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ "user_promo_id": "...", "credits": 5 }]
  status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED', 'COMPLETED', 'PARTIAL', 'FAILED', 'EXPIRED_SWEPT')),
  failure_reason TEXT,
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX idx_agent_jobs_orphans ON public.agent_jobs(status, reserved_at) WHERE status = 'RESERVED';

-- 8. Immutable Credit Ledger
CREATE TABLE public.credit_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agent_code TEXT NOT NULL CHECK (agent_code IN ('accountant', 'socmed', 'payroll')),
  user_promo_id UUID REFERENCES public.user_promos(id),
  job_id UUID REFERENCES public.agent_jobs(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('CREDIT_GRANT', 'RESERVE', 'COMMIT', 'REFUND_PARTIAL', 'REFUND_FAILED', 'REFUND_ORPHAN')),
  delta_credits INTEGER NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_credit_ledger_user ON public.credit_ledger(user_id, created_at DESC);

-- 9. Uploaded Artifacts (Signed Storage Tracking)
CREATE TABLE public.uploaded_artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  storage_path TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  page_count INTEGER NOT NULL DEFAULT 1 CHECK (page_count >= 1),
  sha256_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_artifacts_sha ON public.uploaded_artifacts(user_id, sha256_hash);

-- 10. AiAccountant50: Scanned Receipts (0-Credit Editable)
CREATE TABLE public.receipt_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  artifact_id UUID REFERENCES public.uploaded_artifacts(id) ON DELETE SET NULL,
  merchant_name TEXT NOT NULL,
  tin TEXT,
  or_si_number TEXT,
  transaction_date DATE NOT NULL,
  bir_category TEXT NOT NULL,
  vat_classification TEXT NOT NULL CHECK (vat_classification IN ('VATABLE', 'VAT_EXEMPT', 'ZERO_RATED', 'NON_VAT_RECEIPT')),
  gross_centavos BIGINT NOT NULL CHECK (gross_centavos >= 0),
  vatable_sales_centavos BIGINT NOT NULL DEFAULT 0 CHECK (vatable_sales_centavos >= 0),
  vat_amount_centavos BIGINT NOT NULL DEFAULT 0 CHECK (vat_amount_centavos >= 0),
  vat_exempt_centavos BIGINT NOT NULL DEFAULT 0 CHECK (vat_exempt_centavos >= 0),
  zero_rated_centavos BIGINT NOT NULL DEFAULT 0 CHECK (zero_rated_centavos >= 0),
  confidence_score NUMERIC(3,2) NOT NULL DEFAULT 1.00,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  math_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  duplicate_suspect BOOLEAN NOT NULL DEFAULT FALSE,
  include_in_pnl BOOLEAN NOT NULL DEFAULT TRUE,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_receipt_dedup ON public.receipt_rows(user_id, tin, or_si_number, transaction_date, gross_centavos);

-- 11. AiAccountant50: Bank / GCash Reconciliation Lines
CREATE TABLE public.bank_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  transaction_date DATE NOT NULL,
  description TEXT NOT NULL,
  reference_no TEXT,
  debit_centavos BIGINT NOT NULL DEFAULT 0 CHECK (debit_centavos >= 0),
  credit_centavos BIGINT NOT NULL DEFAULT 0 CHECK (credit_centavos >= 0),
  running_balance_centavos BIGINT,
  match_status TEXT NOT NULL DEFAULT 'UNMATCHED_EXPENSE' CHECK (match_status IN ('MATCHED_RECEIPT', 'UNMATCHED_EXPENSE', 'UNMATCHED_DEPOSIT')),
  matched_receipt_id UUID REFERENCES public.receipt_rows(id) ON DELETE SET NULL,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. AiSocMed50: Posts, Ad Hooks & 30-Day PH Payday Calendar
CREATE TABLE public.socmed_outputs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  card_type TEXT NOT NULL CHECK (card_type IN ('product-7day-posts', 'promo-ad-hooks', 'campaign-30day-calendar')),
  day_index INTEGER NOT NULL,
  scheduled_date DATE,
  platform TEXT NOT NULL,
  content_angle TEXT NOT NULL,
  headline_or_hook TEXT NOT NULL,
  taglish_caption TEXT NOT NULL,
  english_caption TEXT NOT NULL,
  hashtags TEXT[] NOT NULL DEFAULT '{}',
  cta_text TEXT NOT NULL,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. AiPayroll50: Scanned DTR Rows
CREATE TABLE public.dtr_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  employee_name_raw TEXT NOT NULL,
  work_date DATE NOT NULL,
  time_in TIME,
  time_out TIME,
  break_minutes INTEGER NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 240),
  day_type TEXT NOT NULL DEFAULT 'REGULAR' CHECK (day_type IN ('REGULAR', 'REST_DAY', 'SPECIAL_HOLIDAY', 'REGULAR_HOLIDAY')),
  worked_minutes INTEGER NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  night_diff_minutes INTEGER NOT NULL DEFAULT 0 CHECK (night_diff_minutes >= 0),
  overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  confidence_score NUMERIC(3,2) NOT NULL DEFAULT 1.00,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  review_reason TEXT,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. AiPayroll50: Finalized Payroll Runs & Itemized Employee Lines
CREATE TABLE public.payroll_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  cutoff_label TEXT NOT NULL,
  total_gross_centavos BIGINT NOT NULL DEFAULT 0,
  total_deductions_centavos BIGINT NOT NULL DEFAULT 0,
  total_net_centavos BIGINT NOT NULL DEFAULT 0,
  payslips_generated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.payroll_run_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  payout_account TEXT,
  daily_rate_centavos BIGINT NOT NULL CHECK (daily_rate_centavos > 0),
  is_minimum_wage_earner BOOLEAN NOT NULL DEFAULT FALSE,
  regular_pay_centavos BIGINT NOT NULL DEFAULT 0,
  overtime_pay_centavos BIGINT NOT NULL DEFAULT 0,
  night_diff_centavos BIGINT NOT NULL DEFAULT 0,
  holiday_pay_centavos BIGINT NOT NULL DEFAULT 0,
  late_deduction_centavos BIGINT NOT NULL DEFAULT 0,
  gross_pay_centavos BIGINT NOT NULL DEFAULT 0,
  sss_ee_centavos BIGINT NOT NULL DEFAULT 0,
  sss_er_centavos BIGINT NOT NULL DEFAULT 0,
  philhealth_ee_centavos BIGINT NOT NULL DEFAULT 0,
  philhealth_er_centavos BIGINT NOT NULL DEFAULT 0,
  pagibig_ee_centavos BIGINT NOT NULL DEFAULT 0,
  pagibig_er_centavos BIGINT NOT NULL DEFAULT 0,
  withholding_tax_centavos BIGINT NOT NULL DEFAULT 0,
  net_pay_centavos BIGINT NOT NULL DEFAULT 0,
  taglish_summary TEXT NOT NULL DEFAULT ''
);
```

---

## 3. Row-Level Security (RLS) & Storage Policies (`0002_rls_and_storage.sql`)

```sql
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
```

---

## 4. Atomic PL/pgSQL RPCs (`0003_atomic_rpcs.sql`)

All 6 functions use `SECURITY DEFINER SET search_path = public, pg_temp` and **must** have `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated`—callable **only** by `service_role` from the Backend Bouncer.

### 4.1 `reserve_credits` (FIFO `FOR UPDATE` + Idempotency + Lazy Sweeper)
```sql
CREATE OR REPLACE FUNCTION public.reserve_credits(
  p_user_id UUID,
  p_workspace_id UUID,
  p_agent_code TEXT,
  p_action_card TEXT,
  p_required_credits INTEGER,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_existing public.agent_jobs%ROWTYPE;
  v_available INTEGER := 0;
  v_has_any_bucket BOOLEAN := FALSE;
  v_remaining_to_take INTEGER := p_required_credits;
  v_take INTEGER;
  v_allocations JSONB := '[]'::jsonb;
  v_job_id UUID;
  v_bucket RECORD;
BEGIN
  IF p_required_credits <= 0 THEN
    RAISE EXCEPTION 'INVALID_CREDIT_AMOUNT';
  END IF;

  -- 1. Idempotency check
  SELECT * INTO v_existing FROM public.agent_jobs
  WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', TRUE, 'idempotent_replay', TRUE,
      'job_id', v_existing.id, 'status', v_existing.status
    );
  END IF;

  -- 2. Lazy sweep orphaned >180s reservations for this user first
  PERFORM public.sweep_expired_reservations(p_user_id, 180);

  -- 3. Lock active FIFO buckets for this agent
  SELECT EXISTS(
    SELECT 1 FROM public.user_promos WHERE user_id = p_user_id AND agent_code = p_agent_code
  ) INTO v_has_any_bucket;

  FOR v_bucket IN
    SELECT id, credits_remaining
    FROM public.user_promos
    WHERE user_id = p_user_id
      AND agent_code = p_agent_code
      AND credits_remaining > 0
      AND expires_at > NOW()
    ORDER BY expires_at ASC
    FOR UPDATE
  LOOP
    v_available := v_available + v_bucket.credits_remaining;
  END LOOP;

  IF v_available = 0 AND v_has_any_bucket THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'PROMO_EXPIRED', 'available', 0, 'required', p_required_credits);
  ELSIF v_available < p_required_credits THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'INSUFFICIENT_CREDITS', 'available', v_available, 'required', p_required_credits);
  END IF;

  -- 4. Deduct FIFO and record exact bucket allocations
  FOR v_bucket IN
    SELECT id, credits_remaining
    FROM public.user_promos
    WHERE user_id = p_user_id AND agent_code = p_agent_code
      AND credits_remaining > 0 AND expires_at > NOW()
    ORDER BY expires_at ASC
  LOOP
    EXIT WHEN v_remaining_to_take <= 0;
    v_take := LEAST(v_bucket.credits_remaining, v_remaining_to_take);
    UPDATE public.user_promos SET credits_remaining = credits_remaining - v_take WHERE id = v_bucket.id;
    v_allocations := v_allocations || jsonb_build_array(jsonb_build_object('user_promo_id', v_bucket.id, 'credits', v_take));
    v_remaining_to_take := v_remaining_to_take - v_take;
  END LOOP;

  INSERT INTO public.agent_jobs (
    user_id, workspace_id, agent_code, action_card, idempotency_key,
    reserved_credits, bucket_allocations, status
  ) VALUES (
    p_user_id, p_workspace_id, p_agent_code, p_action_card, p_idempotency_key,
    p_required_credits, v_allocations, 'RESERVED'
  ) RETURNING id INTO v_job_id;

  -- Ledger RESERVE entries per bucket
  INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, job_id, entry_type, delta_credits, note)
  SELECT p_user_id, p_agent_code, (a->>'user_promo_id')::UUID, v_job_id, 'RESERVE', -((a->>'credits')::INTEGER), p_action_card
  FROM jsonb_array_elements(v_allocations) AS a;

  RETURN jsonb_build_object('ok', TRUE, 'idempotent_replay', FALSE, 'job_id', v_job_id, 'reserved_credits', p_required_credits);
END;
$$;
```

### 4.2 `commit_job`, `complete_partial_job`, `refund_job` & `sweep_expired_reservations`
- **`commit_job(p_job_id UUID)`:** Locks `agent_jobs WHERE id = p_job_id FOR UPDATE`; if `status = 'RESERVED'`, updates `status = 'COMPLETED'`, `committed_credits = reserved_credits`, `resolved_at = NOW()`, and appends `COMMIT` (`delta_credits = 0`) to `credit_ledger`.
- **`complete_partial_job(p_job_id UUID, p_refund_credits INTEGER, p_reason TEXT)`:** Locks `agent_jobs FOR UPDATE` (`status = 'RESERVED'`); walks `bucket_allocations` in reverse order (LIFO refund so longest-lived credits stay available, or FIFO-exact restoration), restores `p_refund_credits` to `user_promos.credits_remaining`, sets `expires_at = GREATEST(expires_at, NOW() + INTERVAL '15 minutes')` if the bucket expired mid-flight, updates `agent_jobs` (`status = 'PARTIAL'`, `committed_credits = reserved_credits - p_refund_credits`, `refunded_credits = p_refund_credits`), and inserts `REFUND_PARTIAL` (`+delta`) into `credit_ledger`.
- **`refund_job(p_job_id UUID, p_reason TEXT)`:** Restores `100%` of `bucket_allocations` back to originating `user_promos` rows (applying `+15 minutes` expiry grace if `expires_at <= NOW()`), sets `agent_jobs.status = 'FAILED'`, `refunded_credits = reserved_credits`, and logs `REFUND_FAILED`.
- **`sweep_expired_reservations(p_user_id UUID DEFAULT NULL, p_threshold_seconds INTEGER DEFAULT 180)`:** Selects `agent_jobs WHERE status = 'RESERVED' AND reserved_at < NOW() - make_interval(secs => p_threshold_seconds) AND (p_user_id IS NULL OR user_id = p_user_id) FOR UPDATE SKIP LOCKED`, restores `100%` of `bucket_allocations` (+15m grace if needed), marks `status = 'EXPIRED_SWEPT'`, and logs `REFUND_ORPHAN`.

### 4.3 `activate_sachet_from_payment`
```sql
CREATE OR REPLACE FUNCTION public.activate_sachet_from_payment(
  p_provider_event_id TEXT,
  p_provider_session_id TEXT,
  p_paid_centavos BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_intent public.payment_intents%ROWTYPE;
  v_promo public.promo_catalog%ROWTYPE;
  v_user_promo_id UUID;
BEGIN
  -- 1. Deduplicate webhook event
  INSERT INTO public.payment_events (provider_event_id, event_type, payload_hash)
  VALUES (p_provider_event_id, 'checkout_session.payment.paid', encode(digest(p_provider_session_id, 'sha256'), 'hex'))
  ON CONFLICT (provider_event_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', TRUE, 'duplicate_event', TRUE);
  END IF;

  -- 2. Lock intent & verify amount
  SELECT * INTO v_intent FROM public.payment_intents
  WHERE provider_session_id = p_provider_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_INTENT_NOT_FOUND'; END IF;
  IF v_intent.status = 'PAID' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already_paid', TRUE);
  END IF;
  IF p_paid_centavos < v_intent.amount_centavos THEN
    RAISE EXCEPTION 'UNDERPAID_AMOUNT';
  END IF;

  SELECT * INTO v_promo FROM public.promo_catalog WHERE promo_code = v_intent.promo_code;

  UPDATE public.payment_intents SET status = 'PAID', paid_at = NOW() WHERE id = v_intent.id;

  INSERT INTO public.user_promos (
    user_id, agent_code, promo_code, payment_intent_id,
    credits_total, credits_remaining, expires_at
  ) VALUES (
    v_intent.user_id, v_promo.agent_code, v_promo.promo_code, v_intent.id,
    v_promo.credits_granted, v_promo.credits_granted,
    NOW() + make_interval(hours => v_promo.validity_hours)
  ) RETURNING id INTO v_user_promo_id;

  INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, entry_type, delta_credits, note)
  VALUES (v_intent.user_id, v_promo.agent_code, v_user_promo_id, 'CREDIT_GRANT', v_promo.credits_granted, v_promo.promo_code);

  RETURN jsonb_build_object('ok', TRUE, 'user_promo_id', v_user_promo_id, 'credits_granted', v_promo.credits_granted);
END;
$$;

-- Lock down all 6 SECURITY DEFINER RPCs strictly to service_role
REVOKE ALL ON FUNCTION public.reserve_credits(UUID, UUID, TEXT, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commit_job(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_partial_job(UUID, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_job(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sweep_expired_reservations(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activate_sachet_from_payment(TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_credits(UUID, UUID, TEXT, TEXT, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.commit_job(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_partial_job(UUID, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_job(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sweep_expired_reservations(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.activate_sachet_from_payment(TEXT, TEXT, BIGINT) TO service_role;
```

---

## 5. Bookkeeping Agent Schema, Rollforward Columns & Atomic RPCs (`0005_bookkeeping_agent.sql`)

```sql
-- 1. Bookkeeping Runs (Created first so business_profiles.last_bookkeeping_run_id can reference it)
CREATE TABLE IF NOT EXISTS public.bookkeeping_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  period_label TEXT NOT NULL,
  tax_regime TEXT NOT NULL CHECK (tax_regime IN ('VAT_12', 'NON_VAT_8', 'NON_VAT_PERCENTAGE')),
  checked_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  opening_balances JSONB NOT NULL DEFAULT '{}'::jsonb,
  deliverables JSONB NOT NULL DEFAULT '{}'::jsonb,
  profile_delta JSONB NOT NULL DEFAULT '{}'::jsonb,
  applied_to_profile BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookkeeping_runs_user_ws
  ON public.bookkeeping_runs(user_id, workspace_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookkeeping_runs_job_unique
  ON public.bookkeeping_runs(job_id)
  WHERE job_id IS NOT NULL;

-- 2. Extend business_profiles with 12 cumulative bookkeeping rollforward fields
ALTER TABLE public.business_profiles
  ADD COLUMN IF NOT EXISTS ytd_gross_sales_centavos BIGINT NOT NULL DEFAULT 0 CHECK (ytd_gross_sales_centavos >= 0),
  ADD COLUMN IF NOT EXISTS ytd_expenses_centavos BIGINT NOT NULL DEFAULT 0 CHECK (ytd_expenses_centavos >= 0),
  ADD COLUMN IF NOT EXISTS ytd_net_income_centavos BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cash_on_hand_centavos BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bank_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ewallet_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ar_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ap_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_closed_period TEXT,
  ADD COLUMN IF NOT EXISTS carried_forward_balances JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS vat_threshold_alert BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_bookkeeping_run_id UUID REFERENCES public.bookkeeping_runs(id) ON DELETE SET NULL;

-- 3. Bookkeeping Entries (0-Credit inline editable extracted document ledger rows)
CREATE TABLE IF NOT EXISTS public.bookkeeping_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  entry_index INTEGER NOT NULL DEFAULT 0,
  source_artifact_id UUID REFERENCES public.uploaded_artifacts(id) ON DELETE SET NULL,
  document_category TEXT NOT NULL CHECK (
    document_category IN (
      'SALES_SERVICE_INVOICE',
      'OFFICIAL_COLLECTION_RECEIPT',
      'POS_Z_READING',
      'MARKETPLACE_PAYOUT',
      'SUPPLIER_BILL_INVOICE',
      'EXPENSE_RECEIPT',
      'UTILITY_RENT_TELECOM',
      'PAYROLL_STATUTORY_PROOF',
      'BANK_EWALLET_STATEMENT',
      'INVENTORY_FIXED_ASSET',
      'PRIOR_TAX_OPENING_BALANCE'
    )
  ),
  flow_direction TEXT NOT NULL CHECK (flow_direction IN ('INCOMING', 'OUTGOING', 'TREASURY', 'PRIOR', 'PRIOR_BALANCE')),
  ra11976_doc_class TEXT NOT NULL DEFAULT 'SUPPLEMENTARY_RECEIPT',
  merchant_or_counterparty TEXT NOT NULL,
  tin TEXT,
  document_number TEXT,
  transaction_date DATE NOT NULL,
  coa_code TEXT NOT NULL CHECK (
    coa_code IN (
      '1010', '1020', '1030', '1100', '1200', '1300', '1400', '1500', '1510',
      '2010', '2100', '2200', '2300', '2310',
      '3010', '3020',
      '4010', '4020', '4090',
      '5010',
      '6010', '6020', '6030', '6040', '6050', '6060', '6070', '6080', '6090',
      '7010'
    )
  ),
  payment_channel TEXT NOT NULL DEFAULT 'CASH' CHECK (
    payment_channel IN (
      'CASH',
      'BANK',
      'EWALLET',
      'AR',
      'AP',
      'ACCOUNTS_RECEABLE',
      'ACCOUNTS_PAYABLE',
      'CREDIT_AP_AR',
      'NON_CASH',
      'OTHER'
    )
  ),
  gross_centavos BIGINT NOT NULL CHECK (gross_centavos >= 0),
  vatable_sales_centavos BIGINT NOT NULL DEFAULT 0 CHECK (vatable_sales_centavos >= 0),
  vat_amount_centavos BIGINT NOT NULL DEFAULT 0 CHECK (vat_amount_centavos >= 0),
  vat_exempt_centavos BIGINT NOT NULL DEFAULT 0 CHECK (vat_exempt_centavos >= 0),
  zero_rated_centavos BIGINT NOT NULL DEFAULT 0 CHECK (zero_rated_centavos >= 0),
  withholding_tax_centavos BIGINT NOT NULL DEFAULT 0 CHECK (withholding_tax_centavos >= 0),
  confidence_score NUMERIC(3,2) NOT NULL DEFAULT 1.00,
  math_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  duplicate_suspect BOOLEAN NOT NULL DEFAULT FALSE,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  include_in_books BOOLEAN NOT NULL DEFAULT TRUE,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookkeeping_entries_ws
  ON public.bookkeeping_entries(user_id, workspace_id, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_bookkeeping_entries_dedup
  ON public.bookkeeping_entries(user_id, tin, document_number, transaction_date, gross_centavos);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookkeeping_entries_job_idx
  ON public.bookkeeping_entries(job_id, entry_index)
  WHERE job_id IS NOT NULL;

-- 4. Row-Level Security & Grants
ALTER TABLE public.bookkeeping_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookkeeping_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "bookkeeping_runs_select_own" ON public.bookkeeping_runs
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE POLICY "bookkeeping_entries_select_own" ON public.bookkeeping_entries
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE POLICY "bookkeeping_entries_update_own" ON public.bookkeeping_entries
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

GRANT SELECT ON public.bookkeeping_runs TO authenticated;
GRANT SELECT, UPDATE ON public.bookkeeping_entries TO authenticated;
GRANT ALL ON public.bookkeeping_runs, public.bookkeeping_entries TO service_role;
```

### 5.1 Bookkeeping Atomic RPCs (`service_role` only)
- **`apply_bookkeeping_profile_rollforward(p_user_id UUID, p_run_id UUID, p_period_label TEXT, p_profile_delta JSONB, p_carried_forward_balances JSONB)`:**
  - Locks `bookkeeping_runs` and `business_profiles` `FOR UPDATE`.
  - Replays idempotently (`{ applied: FALSE, idempotent_replay: TRUE }`) if `bookkeeping_runs.applied_to_profile = TRUE`.
  - Increments `ytd_gross_sales_centavos` and `ytd_expenses_centavos` by `period_gross_sales_centavos` / `period_expenses_centavos`, sets `ytd_net_income_centavos = v_next_ytd_sales - v_next_ytd_expenses`, updates ending `cash_on_hand_centavos`, `bank_balance_centavos`, `ewallet_balance_centavos`, `ar_balance_centavos`, `ap_balance_centavos`, `last_closed_period`, `carried_forward_balances`, and `last_bookkeeping_run_id`, and sets `vat_threshold_alert = (tax_regime <> 'VAT_12' AND v_next_ytd_sales >= 300000000)`. Marks `applied_to_profile = TRUE`.
- **`update_bookkeeping_run_deliverables(p_user_id UUID, p_workspace_id UUID, p_run_id UUID, p_deliverables JSONB, p_profile_delta JSONB DEFAULT NULL, p_carried_forward_balances JSONB DEFAULT NULL)`:**
  - Locks `bookkeeping_runs` `FOR UPDATE`, persists recomputed `deliverables` and normalized `profile_delta`.
  - When `p_profile_delta IS NOT NULL` and `v_run.applied_to_profile = TRUE`, locks `business_profiles` `FOR UPDATE`, applies incremental YTD diffs (`new - old`), recomputes `vat_threshold_alert`, and updates ending Cash/Bank/E-Wallet/AR/AP + `carried_forward_balances` **only** when `business_profiles.last_bookkeeping_run_id = p_run_id`.
- Both RPCs have `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated`, and granted exclusively to `service_role`.
