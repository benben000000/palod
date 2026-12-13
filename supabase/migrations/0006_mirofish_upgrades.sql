-- ==============================================================================
-- 0006_mirofish_upgrades.sql
-- MiroFish Simulation-Driven Product Upgrades:
--   - P1-1: Multi-TIN client_profiles folders under one shared credit wallet
--   - P1-2: 7-Day Rollover Sachets & Practitioner Shared Pack + rollover RPC
--   - P0-3: RA 10173 raw artifact purge tracking & export provenance
--   - P1-3: Informal Palengke Cash flag & Payroll Vale (cash_advance_centavos)
-- ==============================================================================

-- 1. Multi-TIN Client Profiles (per-client books & YTD tracking under 1 shared wallet)
CREATE TABLE IF NOT EXISTS public.client_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL CHECK (char_length(trim(business_name)) BETWEEN 1 AND 120),
  tin TEXT CHECK (tin IS NULL OR tin ~ '^[0-9]{3}-[0-9]{3}-[0-9]{3}(-[0-9]{3,5})?$'),
  industry TEXT NOT NULL DEFAULT 'other',
  tax_regime TEXT NOT NULL CHECK (tax_regime IN ('VAT_12', 'NON_VAT_8', 'NON_VAT_PERCENTAGE')),
  ytd_gross_sales_centavos BIGINT NOT NULL DEFAULT 0 CHECK (ytd_gross_sales_centavos >= 0),
  ytd_expenses_centavos BIGINT NOT NULL DEFAULT 0 CHECK (ytd_expenses_centavos >= 0),
  ytd_net_income_centavos BIGINT NOT NULL DEFAULT 0,
  cash_on_hand_centavos BIGINT NOT NULL DEFAULT 0,
  bank_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ewallet_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ar_balance_centavos BIGINT NOT NULL DEFAULT 0,
  ap_balance_centavos BIGINT NOT NULL DEFAULT 0,
  last_closed_period TEXT,
  carried_forward_balances JSONB NOT NULL DEFAULT '{}'::jsonb,
  vat_threshold_alert BOOLEAN NOT NULL DEFAULT FALSE,
  last_bookkeeping_run_id UUID REFERENCES public.bookkeeping_runs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_profiles_user
  ON public.client_profiles(user_id, created_at ASC);

ALTER TABLE public.client_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "client_profiles_select_own" ON public.client_profiles;
CREATE POLICY "client_profiles_select_own" ON public.client_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "client_profiles_insert_own" ON public.client_profiles;
CREATE POLICY "client_profiles_insert_own" ON public.client_profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "client_profiles_update_own" ON public.client_profiles;
CREATE POLICY "client_profiles_update_own" ON public.client_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "client_profiles_delete_own" ON public.client_profiles;
CREATE POLICY "client_profiles_delete_own" ON public.client_profiles
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_profiles TO authenticated;
GRANT ALL ON public.client_profiles TO service_role;

-- 2. Link Workspaces & Bookkeeping Runs to Optional Client TIN Folder
ALTER TABLE public.workspace_sessions
  ADD COLUMN IF NOT EXISTS client_profile_id UUID REFERENCES public.client_profiles(id) ON DELETE SET NULL;

ALTER TABLE public.bookkeeping_runs
  ADD COLUMN IF NOT EXISTS client_profile_id UUID REFERENCES public.client_profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ws_client_profile
  ON public.workspace_sessions(user_id, client_profile_id);

-- 3. RA 10173 Raw Artifact Purge, Entry Provenance, Informal Palengke Cash & Payroll Vale
ALTER TABLE public.uploaded_artifacts
  ADD COLUMN IF NOT EXISTS purged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS purge_certificate_code TEXT;

ALTER TABLE public.bookkeeping_entries
  ADD COLUMN IF NOT EXISTS provenance TEXT NOT NULL DEFAULT 'OCR_VERIFIED'
    CHECK (provenance IN ('OCR_VERIFIED', 'CSV_IMPORTED', 'USER_EDITED', 'INFORMAL_PALENGKE_CASH')),
  ADD COLUMN IF NOT EXISTS is_informal_cash BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.payroll_run_items
  ADD COLUMN IF NOT EXISTS cash_advance_centavos BIGINT NOT NULL DEFAULT 0
    CHECK (cash_advance_centavos >= 0);

-- 4. Seed 7-Day Rollover Sachets & Practitioner Shared Wallet Pack (preserving legacy Ai*50 promos)
INSERT INTO public.promo_catalog (
  promo_code,
  agent_code,
  display_name,
  price_centavos,
  credits_granted,
  validity_hours,
  is_active
) VALUES
  ('AiAccountant79_7d',  'accountant', 'Resibo 7-Day Rollover Pass (₱79 / 7d · 80 Credits)',       7900,  80,  168, TRUE),
  ('AiAccountant99_7d',  'accountant', 'Resibo 7-Day Pro Pass (₱99 / 7d · 120 Credits)',          9900,  120, 168, TRUE),
  ('AiAccountant499_30d','accountant', 'Practitioner Multi-TIN Shared Pack (₱499 / 30d · 600 cr)', 49900, 600, 720, TRUE),
  ('AiSocMed79_7d',      'socmed',     'Benta 7-Day Rollover Pass (₱79 / 7d · 80 Credits)',        7900,  80,  168, TRUE),
  ('AiPayroll79_7d',     'payroll',    'Sweldo 7-Day Rollover Pass (₱79 / 7d · 80 Credits)',       7900,  80,  168, TRUE)
ON CONFLICT (promo_code) DO UPDATE SET
  agent_code = EXCLUDED.agent_code,
  display_name = EXCLUDED.display_name,
  price_centavos = EXCLUDED.price_centavos,
  credits_granted = EXCLUDED.credits_granted,
  validity_hours = EXCLUDED.validity_hours,
  is_active = EXCLUDED.is_active;

-- 5. Upgrade activate_sachet_from_payment with 7-Day+ Credit Rollover on Reload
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
  v_new_expires_at TIMESTAMPTZ;
  v_rolled_over INTEGER := 0;
BEGIN
  INSERT INTO public.payment_events (provider_event_id, event_type, payload_hash)
  VALUES (p_provider_event_id, 'checkout_session.payment.paid', encode(sha256(convert_to(p_provider_session_id, 'UTF8')), 'hex'))
  ON CONFLICT (provider_event_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', TRUE, 'duplicate_event', TRUE);
  END IF;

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

  v_new_expires_at := NOW() + make_interval(hours => v_promo.validity_hours);

  INSERT INTO public.user_promos (
    user_id, agent_code, promo_code, payment_intent_id,
    credits_total, credits_remaining, expires_at
  ) VALUES (
    v_intent.user_id, v_promo.agent_code, v_promo.promo_code, v_intent.id,
    v_promo.credits_granted, v_promo.credits_granted,
    v_new_expires_at
  ) RETURNING id INTO v_user_promo_id;

  -- Rollover Rule: Reloading a >=7d (168h+) pass extends expires_at on remaining active credits for that agent
  IF v_promo.validity_hours >= 168 THEN
    UPDATE public.user_promos
    SET expires_at = GREATEST(expires_at, v_new_expires_at)
    WHERE user_id = v_intent.user_id
      AND agent_code = v_promo.agent_code
      AND credits_remaining > 0
      AND expires_at > NOW()
      AND id <> v_user_promo_id;
    GET DIAGNOSTICS v_rolled_over = ROW_COUNT;
  END IF;

  INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, entry_type, delta_credits, note)
  VALUES (v_intent.user_id, v_promo.agent_code, v_user_promo_id, 'CREDIT_GRANT', v_promo.credits_granted, v_promo.promo_code);

  RETURN jsonb_build_object(
    'ok', TRUE,
    'user_promo_id', v_user_promo_id,
    'credits_granted', v_promo.credits_granted,
    'rolled_over_buckets_count', v_rolled_over
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_sachet_from_payment(TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_sachet_from_payment(TEXT, TEXT, BIGINT) TO service_role;

-- 6. Atomic Idempotent Client TIN Rollforward RPC (service_role only)
CREATE OR REPLACE FUNCTION public.apply_client_profile_rollforward(
  p_user_id UUID,
  p_client_profile_id UUID,
  p_run_id UUID,
  p_period_label TEXT,
  p_profile_delta JSONB,
  p_carried_forward_balances JSONB
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_run public.bookkeeping_runs%ROWTYPE;
  v_client public.client_profiles%ROWTYPE;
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

  SELECT * INTO v_client
  FROM public.client_profiles
  WHERE id = p_client_profile_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLIENT_PROFILE_NOT_FOUND';
  END IF;

  IF v_run.applied_to_profile THEN
    RETURN jsonb_build_object(
      'applied', FALSE,
      'idempotent_replay', TRUE,
      'client_profile', to_jsonb(v_client)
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

  v_next_ytd_sales := v_client.ytd_gross_sales_centavos + v_period_sales;
  v_next_ytd_expenses := v_client.ytd_expenses_centavos + v_period_expenses;
  v_next_ytd_net := v_next_ytd_sales - v_next_ytd_expenses;

  v_cash := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_cash_on_hand_centavos', ''),
      v_client.cash_on_hand_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_bank := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_bank_balance_centavos', ''),
      v_client.bank_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_ewallet := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_ewallet_balance_centavos', ''),
      v_client.ewallet_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_ar := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_ar_balance_centavos', ''),
      v_client.ar_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;
  v_ap := TRUNC(
    COALESCE(
      NULLIF(p_profile_delta->>'ending_ap_balance_centavos', ''),
      v_client.ap_balance_centavos::TEXT
    )::NUMERIC
  )::BIGINT;

  v_vat_alert := (v_client.tax_regime <> 'VAT_12' AND v_next_ytd_sales >= 300000000);

  UPDATE public.client_profiles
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
  WHERE id = p_client_profile_id AND user_id = p_user_id
  RETURNING * INTO v_client;

  UPDATE public.bookkeeping_runs
  SET applied_to_profile = TRUE,
      client_profile_id = p_client_profile_id,
      profile_delta = COALESCE(p_profile_delta, '{}'::jsonb),
      updated_at = NOW()
  WHERE id = p_run_id AND user_id = p_user_id;

  RETURN jsonb_build_object(
    'applied', TRUE,
    'idempotent_replay', FALSE,
    'client_profile', to_jsonb(v_client)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_client_profile_rollforward(UUID, UUID, UUID, TEXT, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_client_profile_rollforward(UUID, UUID, UUID, TEXT, JSONB, JSONB)
  TO service_role;

-- 7. Atomic Client TIN Deliverables & Incremental Update RPC (service_role only)
CREATE OR REPLACE FUNCTION public.update_client_bookkeeping_run_deliverables(
  p_user_id UUID,
  p_client_profile_id UUID,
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
  v_client public.client_profiles%ROWTYPE;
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

  SELECT * INTO v_client
  FROM public.client_profiles
  WHERE id = p_client_profile_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'run', to_jsonb(v_updated_run),
      'client_profile', NULL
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

    v_next_ytd_sales := GREATEST(0, v_client.ytd_gross_sales_centavos + v_sales_diff);
    v_next_ytd_expenses := GREATEST(0, v_client.ytd_expenses_centavos + v_expenses_diff);
    v_next_ytd_net := v_next_ytd_sales - v_next_ytd_expenses;
    v_vat_alert := (v_client.tax_regime <> 'VAT_12' AND v_next_ytd_sales >= 300000000);
    v_is_latest := (v_client.last_bookkeeping_run_id = v_run.id);

    IF v_is_latest THEN
      v_cash := v_new_cash;
      v_bank := v_new_bank;
      v_ewallet := v_new_ewallet;
      v_ar := v_new_ar;
      v_ap := v_new_ap;

      IF p_carried_forward_balances IS NOT NULL THEN
        v_last_period_end := COALESCE(
          NULLIF(p_carried_forward_balances->>'last_period_end', ''),
          NULLIF(v_client.carried_forward_balances->>'last_period_end', ''),
          to_char(v_run.period_end, 'YYYY-MM-DD')
        );
        v_carried := p_carried_forward_balances || jsonb_build_object('last_period_end', v_last_period_end);
      ELSE
        v_carried := v_client.carried_forward_balances;
      END IF;
    ELSE
      v_cash := v_client.cash_on_hand_centavos;
      v_bank := v_client.bank_balance_centavos;
      v_ewallet := v_client.ewallet_balance_centavos;
      v_ar := v_client.ar_balance_centavos;
      v_ap := v_client.ap_balance_centavos;
      v_carried := v_client.carried_forward_balances;
    END IF;

    UPDATE public.client_profiles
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
    WHERE id = p_client_profile_id AND user_id = p_user_id
    RETURNING * INTO v_client;
  END IF;

  RETURN jsonb_build_object(
    'run', to_jsonb(v_updated_run),
    'client_profile', to_jsonb(v_client)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_client_bookkeeping_run_deliverables(UUID, UUID, UUID, UUID, JSONB, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_client_bookkeeping_run_deliverables(UUID, UUID, UUID, UUID, JSONB, JSONB, JSONB)
  TO service_role;
