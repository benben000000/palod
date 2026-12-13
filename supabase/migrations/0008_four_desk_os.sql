-- ==============================================================================
-- M9: 4-Desk PH Negosyo OS & Auto-Filled Official Forms
--   - Desk 1: Resibo & BIR Tax Shield (+ Q1 Permiso LGU) -> public.bir_shield_items
--   - Desk 2: Sweldo & DOLE HR Pro -> public.employee_roster_profiles + extended payroll_run_items
--   - Desk 3: Singil & Kontrata Legal Shield ('legal') -> public.legal_shield_items
--   - Desk 4: Presyo & Profit-Locked Benta ('socmed' upgraded) -> public.presyo_bom_items
--   - NegosyoAllDesks199_7d upgraded to 400 credits (100 cr x All 4 Desks)
-- ==============================================================================

-- 1. Expand agent_code constraints to include the 4th desk ('legal')
ALTER TABLE public.promo_catalog DROP CONSTRAINT IF EXISTS promo_catalog_agent_code_check;
ALTER TABLE public.promo_catalog ADD CONSTRAINT promo_catalog_agent_code_check
  CHECK (agent_code IN ('accountant', 'socmed', 'payroll', 'legal', 'all_desks'));

ALTER TABLE public.user_promos DROP CONSTRAINT IF EXISTS user_promos_agent_code_check;
ALTER TABLE public.user_promos ADD CONSTRAINT user_promos_agent_code_check
  CHECK (agent_code IN ('accountant', 'socmed', 'payroll', 'legal'));

ALTER TABLE public.workspace_sessions DROP CONSTRAINT IF EXISTS workspace_sessions_agent_code_check;
ALTER TABLE public.workspace_sessions ADD CONSTRAINT workspace_sessions_agent_code_check
  CHECK (agent_code IN ('accountant', 'socmed', 'payroll', 'legal'));

ALTER TABLE public.agent_jobs DROP CONSTRAINT IF EXISTS agent_jobs_agent_code_check;
ALTER TABLE public.agent_jobs ADD CONSTRAINT agent_jobs_agent_code_check
  CHECK (agent_code IN ('accountant', 'socmed', 'payroll', 'legal'));

ALTER TABLE public.credit_ledger DROP CONSTRAINT IF EXISTS credit_ledger_agent_code_check;
ALTER TABLE public.credit_ledger ADD CONSTRAINT credit_ledger_agent_code_check
  CHECK (agent_code IN ('accountant', 'socmed', 'payroll', 'legal'));

-- 2. Seed Legal Shield ('legal') sachets & bundles + upgrade NegosyoAllDesks199_7d to 4x100 = 400 credits
INSERT INTO public.promo_catalog (
  promo_code,
  agent_code,
  display_name,
  price_centavos,
  credits_granted,
  validity_hours,
  is_active
) VALUES
  ('AiLegal50',              'legal',     'Singil & Kontrata 24h Sachet (₱50 / 24h · 60 Credits)',        5000,  60,  24,  TRUE),
  ('AiLegal79_7d',           'legal',     'Singil & Kontrata 7-Day Pass (₱79 / 7d · 80 Credits)',        7900,  80,  168, TRUE),
  ('AiLegal199_30d',         'legal',     'Singil & Kontrata 30-Day Legal Pass (₱199 / 30d · 250 cr)',  19900, 250, 720, TRUE),
  ('NegosyoAllDesks199_7d',  'all_desks', 'All-4-Desks Negosyo OS Combo (₱199 / 7d · 100 cr × 4 Desks)', 19900, 400, 168, TRUE),
  ('AiSocMed199_30d',        'socmed',    'Presyo & Benta 30-Day Margin Bundle (₱199 / 30d · 250 cr)',   19900, 250, 720, TRUE),
  ('AiPayroll199_14d',       'payroll',   'Sweldo DOLE HR Pro Cutoff Bundle (₱199 / 14d · 250 cr)',      19900, 250, 336, TRUE)
ON CONFLICT (promo_code) DO UPDATE SET
  agent_code = EXCLUDED.agent_code,
  display_name = EXCLUDED.display_name,
  price_centavos = EXCLUDED.price_centavos,
  credits_granted = EXCLUDED.credits_granted,
  validity_hours = EXCLUDED.validity_hours,
  is_active = EXCLUDED.is_active;

-- 3. Update activate_sachet_from_payment to fan out all_desks atomically across all 4 desks (100 cr x 4)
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
  v_step_rolled INTEGER := 0;
  v_per_desk INTEGER := 0;
  v_target_agent TEXT;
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

  IF v_promo.agent_code = 'all_desks' THEN
    v_per_desk := GREATEST(1, v_promo.credits_granted / 4);
    FOREACH v_target_agent IN ARRAY ARRAY['accountant', 'socmed', 'payroll', 'legal']
    LOOP
      INSERT INTO public.user_promos (
        user_id, agent_code, promo_code, payment_intent_id,
        credits_total, credits_remaining, expires_at
      ) VALUES (
        v_intent.user_id, v_target_agent, v_promo.promo_code, v_intent.id,
        v_per_desk, v_per_desk,
        v_new_expires_at
      ) RETURNING id INTO v_user_promo_id;

      IF v_promo.validity_hours >= 168 THEN
        UPDATE public.user_promos
        SET expires_at = GREATEST(expires_at, v_new_expires_at)
        WHERE user_id = v_intent.user_id
          AND agent_code = v_target_agent
          AND credits_remaining > 0
          AND expires_at > NOW()
          AND id <> v_user_promo_id;
        GET DIAGNOSTICS v_step_rolled = ROW_COUNT;
        v_rolled_over := v_rolled_over + v_step_rolled;
      END IF;

      INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, entry_type, delta_credits, note)
      VALUES (v_intent.user_id, v_target_agent, v_user_promo_id, 'CREDIT_GRANT', v_per_desk, v_promo.promo_code);
    END LOOP;
  ELSE
    INSERT INTO public.user_promos (
      user_id, agent_code, promo_code, payment_intent_id,
      credits_total, credits_remaining, expires_at
    ) VALUES (
      v_intent.user_id, v_promo.agent_code, v_promo.promo_code, v_intent.id,
      v_promo.credits_granted, v_promo.credits_granted,
      v_new_expires_at
    ) RETURNING id INTO v_user_promo_id;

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
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'user_promo_id', v_user_promo_id,
    'credits_granted', v_promo.credits_granted,
    'agent_code', v_promo.agent_code,
    'rolled_over_buckets_count', v_rolled_over
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_sachet_from_payment(TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_sachet_from_payment(TEXT, TEXT, BIGINT) TO service_role;

-- 4. Desk 1 Upgrade: BIR 2307 SAWT, RDO Open-Case CMS, eBIR Proofs & Q1 Permiso LGU
CREATE TABLE IF NOT EXISTS public.bir_shield_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  item_kind TEXT NOT NULL CHECK (item_kind IN ('FORM_2307', 'CMS_OPEN_CASE', 'EBIR_PROOF', 'LGU_RENEWAL')),
  counterparty_or_agency TEXT NOT NULL,
  tin TEXT,
  branch_code TEXT NOT NULL DEFAULT '0000',
  atc_code TEXT,
  form_code TEXT,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  income_payment_centavos BIGINT NOT NULL DEFAULT 0 CHECK (income_payment_centavos >= 0),
  tax_withheld_centavos BIGINT NOT NULL DEFAULT 0 CHECK (tax_withheld_centavos >= 0),
  expected_withheld_centavos BIGINT NOT NULL DEFAULT 0 CHECK (expected_withheld_centavos >= 0),
  basic_tax_due_centavos BIGINT NOT NULL DEFAULT 0 CHECK (basic_tax_due_centavos >= 0),
  surcharge_centavos BIGINT NOT NULL DEFAULT 0 CHECK (surcharge_centavos >= 0),
  interest_centavos BIGINT NOT NULL DEFAULT 0 CHECK (interest_centavos >= 0),
  compromise_centavos BIGINT NOT NULL DEFAULT 0 CHECK (compromise_centavos >= 0),
  total_exposure_centavos BIGINT NOT NULL DEFAULT 0 CHECK (total_exposure_centavos >= 0),
  status_code TEXT NOT NULL DEFAULT 'VALIDATED',
  eafs_filename TEXT,
  requires_cpa_handoff BOOLEAN NOT NULL DEFAULT FALSE,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  math_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  duplicate_suspect BOOLEAN NOT NULL DEFAULT FALSE,
  include_in_run BOOLEAN NOT NULL DEFAULT TRUE,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bir_shield_ws ON public.bir_shield_items(user_id, workspace_id, item_kind);
ALTER TABLE public.bir_shield_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bir_shield_items_select_own" ON public.bir_shield_items;
CREATE POLICY "bir_shield_items_select_own" ON public.bir_shield_items
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "bir_shield_items_insert_own" ON public.bir_shield_items;
CREATE POLICY "bir_shield_items_insert_own" ON public.bir_shield_items
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "bir_shield_items_update_own" ON public.bir_shield_items;
CREATE POLICY "bir_shield_items_update_own" ON public.bir_shield_items
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "bir_shield_items_delete_own" ON public.bir_shield_items;
CREATE POLICY "bir_shield_items_delete_own" ON public.bir_shield_items
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- 5. Desk 2 Upgrade: Reusable Multi-Rate Employee Roster & Extended Payroll Run Items
CREATE TABLE IF NOT EXISTS public.employee_roster_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  tin TEXT,
  sss_no TEXT,
  philhealth_no TEXT,
  pagibig_no TEXT,
  pay_type TEXT NOT NULL DEFAULT 'DAILY' CHECK (pay_type IN ('DAILY', 'MONTHLY', 'PIECE_COMMISSION')),
  base_rate_centavos BIGINT NOT NULL DEFAULT 64500 CHECK (base_rate_centavos >= 0),
  is_minimum_wage_earner BOOLEAN NOT NULL DEFAULT TRUE,
  rice_subsidy_centavos BIGINT NOT NULL DEFAULT 0 CHECK (rice_subsidy_centavos >= 0),
  uniform_annual_centavos BIGINT NOT NULL DEFAULT 0 CHECK (uniform_annual_centavos >= 0),
  laundry_centavos BIGINT NOT NULL DEFAULT 0 CHECK (laundry_centavos >= 0),
  medical_cash_centavos BIGINT NOT NULL DEFAULT 0 CHECK (medical_cash_centavos >= 0),
  other_deminimis_centavos BIGINT NOT NULL DEFAULT 0 CHECK (other_deminimis_centavos >= 0),
  loan_deduction_centavos BIGINT NOT NULL DEFAULT 0 CHECK (loan_deduction_centavos >= 0),
  payout_account TEXT,
  hire_date DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employee_roster_user ON public.employee_roster_profiles(user_id, is_active, created_at ASC);
ALTER TABLE public.employee_roster_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "employee_roster_select_own" ON public.employee_roster_profiles;
CREATE POLICY "employee_roster_select_own" ON public.employee_roster_profiles
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "employee_roster_insert_own" ON public.employee_roster_profiles;
CREATE POLICY "employee_roster_insert_own" ON public.employee_roster_profiles
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "employee_roster_update_own" ON public.employee_roster_profiles;
CREATE POLICY "employee_roster_update_own" ON public.employee_roster_profiles
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "employee_roster_delete_own" ON public.employee_roster_profiles;
CREATE POLICY "employee_roster_delete_own" ON public.employee_roster_profiles
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

ALTER TABLE public.payroll_run_items
  ADD COLUMN IF NOT EXISTS pay_type TEXT NOT NULL DEFAULT 'DAILY',
  ADD COLUMN IF NOT EXISTS tin TEXT,
  ADD COLUMN IF NOT EXISTS commission_centavos BIGINT NOT NULL DEFAULT 0 CHECK (commission_centavos >= 0),
  ADD COLUMN IF NOT EXISTS deminimis_exempt_centavos BIGINT NOT NULL DEFAULT 0 CHECK (deminimis_exempt_centavos >= 0),
  ADD COLUMN IF NOT EXISTS sss_mpf_ee_centavos BIGINT NOT NULL DEFAULT 0 CHECK (sss_mpf_ee_centavos >= 0),
  ADD COLUMN IF NOT EXISTS sss_mpf_er_centavos BIGINT NOT NULL DEFAULT 0 CHECK (sss_mpf_er_centavos >= 0),
  ADD COLUMN IF NOT EXISTS sss_ec_er_centavos BIGINT NOT NULL DEFAULT 0 CHECK (sss_ec_er_centavos >= 0),
  ADD COLUMN IF NOT EXISTS loan_deduction_centavos BIGINT NOT NULL DEFAULT 0 CHECK (loan_deduction_centavos >= 0),
  ADD COLUMN IF NOT EXISTS thirteenth_month_centavos BIGINT NOT NULL DEFAULT 0 CHECK (thirteenth_month_centavos >= 0),
  ADD COLUMN IF NOT EXISTS sil_payout_centavos BIGINT NOT NULL DEFAULT 0 CHECK (sil_payout_centavos >= 0),
  ADD COLUMN IF NOT EXISTS final_backpay_net_centavos BIGINT NOT NULL DEFAULT 0 CHECK (final_backpay_net_centavos >= 0),
  ADD COLUMN IF NOT EXISTS is_separating BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS unused_sil_days NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (unused_sil_days >= 0),
  ADD COLUMN IF NOT EXISTS ytd_basic_earned_centavos BIGINT NOT NULL DEFAULT 0 CHECK (ytd_basic_earned_centavos >= 0);

-- 6. Desk 3: Singil & Kontrata Legal Shield
CREATE TABLE IF NOT EXISTS public.legal_shield_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  workflow_mode TEXT NOT NULL CHECK (workflow_mode IN ('SINGIL_COLLECTION', 'DOLE_HR_SHIELD', 'KONTRATA_SCAN')),
  counterparty_name TEXT NOT NULL,
  counterparty_tin_or_id TEXT,
  counterparty_address TEXT,
  complainant_city TEXT,
  respondent_city TEXT,
  same_city_barangay BOOLEAN NOT NULL DEFAULT FALSE,
  is_corporate_counterparty BOOLEAN NOT NULL DEFAULT FALSE,
  document_ref TEXT,
  issue_date DATE,
  due_or_dishonor_date DATE,
  principal_centavos BIGINT NOT NULL DEFAULT 0 CHECK (principal_centavos >= 0),
  partial_paid_centavos BIGINT NOT NULL DEFAULT 0 CHECK (partial_paid_centavos >= 0),
  stipulated_interest_bps INTEGER NOT NULL DEFAULT 600 CHECK (stipulated_interest_bps >= 0),
  accrued_interest_centavos BIGINT NOT NULL DEFAULT 0 CHECK (accrued_interest_centavos >= 0),
  total_collectible_centavos BIGINT NOT NULL DEFAULT 0 CHECK (total_collectible_centavos >= 0),
  bp22_five_day_deadline DATE,
  small_claims_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  barangay_kp_required BOOLEAN NOT NULL DEFAULT FALSE,
  nte_five_day_deadline DATE,
  probationary_end_date DATE,
  risk_severity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (risk_severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  clause_or_charge_summary TEXT NOT NULL,
  recommended_action_text TEXT NOT NULL,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  include_in_pack BOOLEAN NOT NULL DEFAULT TRUE,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_legal_shield_ws ON public.legal_shield_items(user_id, workspace_id, workflow_mode);
ALTER TABLE public.legal_shield_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "legal_shield_items_select_own" ON public.legal_shield_items;
CREATE POLICY "legal_shield_items_select_own" ON public.legal_shield_items
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "legal_shield_items_insert_own" ON public.legal_shield_items;
CREATE POLICY "legal_shield_items_insert_own" ON public.legal_shield_items
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "legal_shield_items_update_own" ON public.legal_shield_items;
CREATE POLICY "legal_shield_items_update_own" ON public.legal_shield_items
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "legal_shield_items_delete_own" ON public.legal_shield_items;
CREATE POLICY "legal_shield_items_delete_own" ON public.legal_shield_items
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- 7. Desk 4: Presyo & Profit-Locked Benta
CREATE TABLE IF NOT EXISTS public.presyo_bom_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspace_sessions(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.agent_jobs(id) ON DELETE SET NULL,
  sku_or_dish_name TEXT NOT NULL,
  ingredient_summary TEXT NOT NULL,
  ap_raw_cost_centavos BIGINT NOT NULL CHECK (ap_raw_cost_centavos >= 0),
  yield_pct INTEGER NOT NULL DEFAULT 100 CHECK (yield_pct BETWEEN 1 AND 100),
  ep_true_cost_centavos BIGINT NOT NULL CHECK (ep_true_cost_centavos >= 0),
  packaging_centavos BIGINT NOT NULL DEFAULT 0 CHECK (packaging_centavos >= 0),
  q_factor_centavos BIGINT NOT NULL DEFAULT 0 CHECK (q_factor_centavos >= 0),
  total_unit_bom_centavos BIGINT NOT NULL CHECK (total_unit_bom_centavos >= 0),
  current_selling_price_centavos BIGINT NOT NULL DEFAULT 0 CHECK (current_selling_price_centavos >= 0),
  target_net_margin_pct INTEGER NOT NULL DEFAULT 25 CHECK (target_net_margin_pct BETWEEN 1 AND 75),
  walkin_srp_centavos BIGINT NOT NULL DEFAULT 0 CHECK (walkin_srp_centavos >= 0),
  shopee_srp_centavos BIGINT NOT NULL DEFAULT 0 CHECK (shopee_srp_centavos >= 0),
  tiktok_srp_centavos BIGINT NOT NULL DEFAULT 0 CHECK (tiktok_srp_centavos >= 0),
  grabfood_srp_centavos BIGINT NOT NULL DEFAULT 0 CHECK (grabfood_srp_centavos >= 0),
  net_profit_at_current_centavos BIGINT NOT NULL DEFAULT 0,
  max_safe_voucher_centavos BIGINT NOT NULL DEFAULT 0 CHECK (max_safe_voucher_centavos >= 0),
  live_floor_price_centavos BIGINT NOT NULL DEFAULT 0 CHECK (live_floor_price_centavos >= 0),
  margin_bleed_alert BOOLEAN NOT NULL DEFAULT FALSE,
  price_spike_alert BOOLEAN NOT NULL DEFAULT FALSE,
  promo_bundle_copy TEXT NOT NULL DEFAULT '',
  live_host_cue TEXT NOT NULL DEFAULT '',
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  include_in_menu BOOLEAN NOT NULL DEFAULT TRUE,
  is_user_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_presyo_bom_ws ON public.presyo_bom_items(user_id, workspace_id);
ALTER TABLE public.presyo_bom_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "presyo_bom_items_select_own" ON public.presyo_bom_items;
CREATE POLICY "presyo_bom_items_select_own" ON public.presyo_bom_items
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "presyo_bom_items_insert_own" ON public.presyo_bom_items;
CREATE POLICY "presyo_bom_items_insert_own" ON public.presyo_bom_items
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "presyo_bom_items_update_own" ON public.presyo_bom_items;
CREATE POLICY "presyo_bom_items_update_own" ON public.presyo_bom_items
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "presyo_bom_items_delete_own" ON public.presyo_bom_items;
CREATE POLICY "presyo_bom_items_delete_own" ON public.presyo_bom_items
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- 8. Authenticated & service_role privileges for M9 tables
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.bir_shield_items,
  public.employee_roster_profiles,
  public.legal_shield_items,
  public.presyo_bom_items
TO authenticated;
GRANT ALL PRIVILEGES ON
  public.bir_shield_items,
  public.employee_roster_profiles,
  public.legal_shield_items,
  public.presyo_bom_items
TO service_role;
