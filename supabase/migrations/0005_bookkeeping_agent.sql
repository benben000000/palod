-- ==============================================================================
-- 0005_bookkeeping_agent.sql
-- Philippine MSME Bookkeeping Agent: Runs, Entries, Cumulative Profile Rollforward
-- ==============================================================================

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

ALTER TABLE public.bookkeeping_entries
  ADD COLUMN IF NOT EXISTS entry_index INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'bookkeeping_entries'
      AND indexname = 'idx_bookkeeping_entries_job_idx'
  ) THEN
    WITH ranked AS (
      SELECT id, (ROW_NUMBER() OVER (PARTITION BY job_id ORDER BY created_at ASC, id ASC) - 1)::INTEGER AS rn
      FROM public.bookkeeping_entries
      WHERE job_id IS NOT NULL
    )
    UPDATE public.bookkeeping_entries e
    SET entry_index = r.rn
    FROM ranked r
    WHERE e.id = r.id
      AND e.entry_index IS DISTINCT FROM r.rn;
  END IF;
END $$;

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

DROP POLICY IF EXISTS "bookkeeping_runs_select_own" ON public.bookkeeping_runs;
CREATE POLICY "bookkeeping_runs_select_own" ON public.bookkeeping_runs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "bookkeeping_entries_select_own" ON public.bookkeeping_entries;
CREATE POLICY "bookkeeping_entries_select_own" ON public.bookkeeping_entries
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "bookkeeping_entries_update_own" ON public.bookkeeping_entries;
CREATE POLICY "bookkeeping_entries_update_own" ON public.bookkeeping_entries
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

GRANT SELECT ON public.bookkeeping_runs TO authenticated;
GRANT SELECT, UPDATE ON public.bookkeeping_entries TO authenticated;
GRANT ALL ON public.bookkeeping_runs, public.bookkeeping_entries TO service_role;

-- 5. Atomic Idempotent Profile Rollforward RPC (service_role only)
CREATE OR REPLACE FUNCTION public.apply_bookkeeping_profile_rollforward(
  p_user_id UUID,
  p_run_id UUID,
  p_period_label TEXT,
  p_profile_delta JSONB,
  p_carried_forward_balances JSONB
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_run public.bookkeeping_runs%ROWTYPE;
  v_profile public.business_profiles%ROWTYPE;
  v_period_sales BIGINT;
  v_period_expenses BIGINT;
  v_next_ytd_sales BIGINT;
  v_next_ytd_expenses BIGINT;
  v_next_ytd_net BIGINT;
  v_cash BIGINT;
  v_bank BIGINT;
  v_ewallet BIGINT;
  v_ar BIGINT;
  v_ap BIGINT;
  v_vat_alert BOOLEAN;
BEGIN
  SELECT * INTO v_run
  FROM public.bookkeeping_runs
  WHERE id = p_run_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKKEEPING_RUN_NOT_FOUND';
  END IF;

  SELECT * INTO v_profile
  FROM public.business_profiles
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BUSINESS_PROFILE_NOT_FOUND';
  END IF;

  IF v_run.applied_to_profile THEN
    RETURN jsonb_build_object(
      'applied', FALSE,
      'idempotent_replay', TRUE,
      'profile', to_jsonb(v_profile)
    );
  END IF;

  v_period_sales := GREATEST(
    0,
    TRUNC(COALESCE(NULLIF(p_profile_delta->>'period_gross_sales_centavos', ''), '0')::NUMERIC)::BIGINT
  );
  v_period_expenses := GREATEST(
    0,
    TRUNC(COALESCE(NULLIF(p_profile_delta->>'period_expenses_centavos', ''), '0')::NUMERIC)::BIGINT
  );

  v_next_ytd_sales := v_profile.ytd_gross_sales_centavos + v_period_sales;
  v_next_ytd_expenses := v_profile.ytd_expenses_centavos + v_period_expenses;
  v_next_ytd_net := v_next_ytd_sales - v_next_ytd_expenses;

  v_cash := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_cash_on_hand_centavos', ''),
      v_profile.cash_on_hand_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_bank := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_bank_balance_centavos', ''),
      v_profile.bank_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_ewallet := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_ewallet_balance_centavos', ''),
      v_profile.ewallet_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_ar := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_ar_balance_centavos', ''),
      v_profile.ar_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_ap := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_ap_balance_centavos', ''),
      v_profile.ap_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;

  -- Philippine VAT registration threshold: PHP 3,000,000.00 = 300,000,000 centavos
  v_vat_alert := (v_profile.tax_regime <> 'VAT_12' AND v_next_ytd_sales >= 300000000);

  UPDATE public.business_profiles
  SET ytd_gross_sales_centavos = v_next_ytd_sales,
      ytd_expenses_centavos = v_next_ytd_expenses,
      ytd_net_income_centavos = v_next_ytd_net,
      cash_on_hand_centavos = v_cash,
      bank_balance_centavos = v_bank,
      ewallet_balance_centavos = v_ewallet,
      ar_balance_centavos = v_ar,
      ap_balance_centavos = v_ap,
      last_closed_period = p_period_label,
      carried_forward_balances = COALESCE(p_carried_forward_balances, '{}'::jsonb),
      vat_threshold_alert = v_vat_alert,
      last_bookkeeping_run_id = p_run_id,
      updated_at = NOW()
  WHERE user_id = p_user_id
  RETURNING * INTO v_profile;

  UPDATE public.bookkeeping_runs
  SET applied_to_profile = TRUE,
      profile_delta = COALESCE(p_profile_delta, '{}'::jsonb),
      updated_at = NOW()
  WHERE id = p_run_id AND user_id = p_user_id;

  RETURN jsonb_build_object(
    'applied', TRUE,
    'idempotent_replay', FALSE,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_bookkeeping_profile_rollforward(UUID, UUID, TEXT, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_bookkeeping_profile_rollforward(UUID, UUID, TEXT, JSONB, JSONB)
  TO service_role;

-- 6. Atomic Deliverables & Incremental Profile Update RPC (service_role only)
CREATE OR REPLACE FUNCTION public.update_bookkeeping_run_deliverables(
  p_user_id UUID,
  p_workspace_id UUID,
  p_run_id UUID,
  p_deliverables JSONB,
  p_profile_delta JSONB DEFAULT NULL,
  p_carried_forward_balances JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_run public.bookkeeping_runs%ROWTYPE;
  v_updated_run public.bookkeeping_runs%ROWTYPE;
  v_profile public.business_profiles%ROWTYPE;
  v_next_delta JSONB;
  v_new_sales BIGINT;
  v_new_expenses BIGINT;
  v_new_net BIGINT;
  v_new_cash BIGINT;
  v_new_bank BIGINT;
  v_new_ewallet BIGINT;
  v_new_ar BIGINT;
  v_new_ap BIGINT;
  v_old_sales BIGINT;
  v_old_expenses BIGINT;
  v_sales_diff BIGINT;
  v_expenses_diff BIGINT;
  v_next_ytd_sales BIGINT;
  v_next_ytd_expenses BIGINT;
  v_next_ytd_net BIGINT;
  v_vat_alert BOOLEAN;
  v_is_latest BOOLEAN;
  v_cash BIGINT;
  v_bank BIGINT;
  v_ewallet BIGINT;
  v_ar BIGINT;
  v_ap BIGINT;
  v_last_period_end TEXT;
  v_carried JSONB;
BEGIN
  SELECT * INTO v_run
  FROM public.bookkeeping_runs
  WHERE id = p_run_id AND user_id = p_user_id AND workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKKEEPING_RUN_NOT_FOUND';
  END IF;

  IF p_profile_delta IS NOT NULL THEN
    v_new_sales := GREATEST(
      0,
      TRUNC(COALESCE(NULLIF(p_profile_delta->>'period_gross_sales_centavos', ''), '0')::NUMERIC)::BIGINT
    );
    v_new_expenses := GREATEST(
      0,
      TRUNC(COALESCE(NULLIF(p_profile_delta->>'period_expenses_centavos', ''), '0')::NUMERIC)::BIGINT
    );
    v_new_net := v_new_sales - v_new_expenses;
    v_new_cash := TRUNC(COALESCE(NULLIF(p_profile_delta->>'ending_cash_on_hand_centavos', ''), '0')::NUMERIC)::BIGINT;
    v_new_bank := TRUNC(COALESCE(NULLIF(p_profile_delta->>'ending_bank_balance_centavos', ''), '0')::NUMERIC)::BIGINT;
    v_new_ewallet := TRUNC(COALESCE(NULLIF(p_profile_delta->>'ending_ewallet_balance_centavos', ''), '0')::NUMERIC)::BIGINT;
    v_new_ar := TRUNC(COALESCE(NULLIF(p_profile_delta->>'ending_ar_balance_centavos', ''), '0')::NUMERIC)::BIGINT;
    v_new_ap := TRUNC(COALESCE(NULLIF(p_profile_delta->>'ending_ap_balance_centavos', ''), '0')::NUMERIC)::BIGINT;

    v_next_delta := jsonb_build_object(
      'period_gross_sales_centavos', v_new_sales,
      'period_expenses_centavos', v_new_expenses,
      'period_net_income_centavos', v_new_net,
      'ending_cash_on_hand_centavos', v_new_cash,
      'ending_bank_balance_centavos', v_new_bank,
      'ending_ewallet_balance_centavos', v_new_ewallet,
      'ending_ar_balance_centavos', v_new_ar,
      'ending_ap_balance_centavos', v_new_ap
    );
  ELSE
    v_next_delta := COALESCE(v_run.profile_delta, '{}'::jsonb);
  END IF;

  UPDATE public.bookkeeping_runs
  SET deliverables = COALESCE(p_deliverables, '{}'::jsonb),
      profile_delta = v_next_delta,
      updated_at = NOW()
  WHERE id = p_run_id AND user_id = p_user_id AND workspace_id = p_workspace_id
  RETURNING * INTO v_updated_run;

  SELECT * INTO v_profile
  FROM public.business_profiles
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'run', to_jsonb(v_updated_run),
      'profile', NULL
    );
  END IF;

  IF p_profile_delta IS NOT NULL AND v_run.applied_to_profile THEN
    v_old_sales := GREATEST(
      0,
      TRUNC(COALESCE(NULLIF(v_run.profile_delta->>'period_gross_sales_centavos', ''), '0')::NUMERIC)::BIGINT
    );
    v_old_expenses := GREATEST(
      0,
      TRUNC(COALESCE(NULLIF(v_run.profile_delta->>'period_expenses_centavos', ''), '0')::NUMERIC)::BIGINT
    );

    v_sales_diff := v_new_sales - v_old_sales;
    v_expenses_diff := v_new_expenses - v_old_expenses;

    v_next_ytd_sales := GREATEST(0, v_profile.ytd_gross_sales_centavos + v_sales_diff);
    v_next_ytd_expenses := GREATEST(0, v_profile.ytd_expenses_centavos + v_expenses_diff);
    v_next_ytd_net := v_next_ytd_sales - v_next_ytd_expenses;
    v_vat_alert := (v_profile.tax_regime <> 'VAT_12' AND v_next_ytd_sales >= 300000000);
    v_is_latest := (v_profile.last_bookkeeping_run_id = v_run.id);

    IF v_is_latest THEN
      v_cash := v_new_cash;
      v_bank := v_new_bank;
      v_ewallet := v_new_ewallet;
      v_ar := v_new_ar;
      v_ap := v_new_ap;

      IF p_carried_forward_balances IS NOT NULL THEN
        v_last_period_end := COALESCE(
          NULLIF(p_carried_forward_balances->>'last_period_end', ''),
          NULLIF(v_profile.carried_forward_balances->>'last_period_end', ''),
          to_char(v_run.period_end, 'YYYY-MM-DD')
        );
        v_carried := p_carried_forward_balances || jsonb_build_object('last_period_end', v_last_period_end);
      ELSE
        v_carried := v_profile.carried_forward_balances;
      END IF;
    ELSE
      v_cash := v_profile.cash_on_hand_centavos;
      v_bank := v_profile.bank_balance_centavos;
      v_ewallet := v_profile.ewallet_balance_centavos;
      v_ar := v_profile.ar_balance_centavos;
      v_ap := v_profile.ap_balance_centavos;
      v_carried := v_profile.carried_forward_balances;
    END IF;

    UPDATE public.business_profiles
    SET ytd_gross_sales_centavos = v_next_ytd_sales,
        ytd_expenses_centavos = v_next_ytd_expenses,
        ytd_net_income_centavos = v_next_ytd_net,
        cash_on_hand_centavos = v_cash,
        bank_balance_centavos = v_bank,
        ewallet_balance_centavos = v_ewallet,
        ar_balance_centavos = v_ar,
        ap_balance_centavos = v_ap,
        carried_forward_balances = COALESCE(v_carried, '{}'::jsonb),
        vat_threshold_alert = v_vat_alert,
        updated_at = NOW()
    WHERE user_id = p_user_id
    RETURNING * INTO v_profile;
  END IF;

  RETURN jsonb_build_object(
    'run', to_jsonb(v_updated_run),
    'profile', to_jsonb(v_profile)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_bookkeeping_run_deliverables(UUID, UUID, UUID, JSONB, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_bookkeeping_run_deliverables(UUID, UUID, UUID, JSONB, JSONB, JSONB)
  TO service_role;
