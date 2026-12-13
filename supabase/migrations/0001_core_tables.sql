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
  bucket_allocations JSONB NOT NULL DEFAULT '[]'::jsonb,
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
