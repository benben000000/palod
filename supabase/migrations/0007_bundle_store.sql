-- M7: Simulation-Proven Bundle Store, All-3-Desks Combo & Atomic Multi-Desk Activation

-- 1. Allow 'all_desks' combo bundles in promo_catalog while keeping user_promos / credit_ledger scoped to the 3 concrete agents
ALTER TABLE public.promo_catalog DROP CONSTRAINT IF EXISTS promo_catalog_agent_code_check;
ALTER TABLE public.promo_catalog ADD CONSTRAINT promo_catalog_agent_code_check
  CHECK (agent_code IN ('accountant', 'socmed', 'payroll', 'all_desks'));

-- 2. Allow 1 payment_intent to mint 3 agent buckets (idempotent per payment_intent_id + agent_code)
ALTER TABLE public.user_promos DROP CONSTRAINT IF EXISTS user_promos_payment_intent_id_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_user_promos_intent_agent'
  ) THEN
    ALTER TABLE public.user_promos
      ADD CONSTRAINT uq_user_promos_intent_agent UNIQUE (payment_intent_id, agent_code);
  END IF;
END $$;

-- 3. Seed Simulation-Proven Bundles (All prices in integer centavos)
INSERT INTO public.promo_catalog (
  promo_code,
  agent_code,
  display_name,
  price_centavos,
  credits_granted,
  validity_hours,
  is_active
) VALUES
  ('Seller3Store249_14d',       'accountant', '3-Store E-Com Seller Bundle (₱249 / 14d · 300 Credits)',          24900,  300,  336, TRUE),
  ('Bookkeeper3Client399_30d',  'accountant', '3-Client Desktop Bundle (₱399 / 30d · 450 Credits)',              39900,  450,  720, TRUE),
  ('DesktopBacklogPro1499_30d', 'accountant', '10-Client Desktop Backlog Pass (₱1,499 / 30d · 2,000 Credits)',   149900, 2000, 720, TRUE),
  ('NegosyoAllDesks199_7d',     'all_desks',  'All-3-Desks Negosyo Combo (₱199 / 7d · 100 cr × 3 Desks)',        19900,  300,  168, TRUE),
  ('AiSocMed199_30d',           'socmed',     'Benta 30-Day Shop Campaign Bundle (₱199 / 30d · 250 Credits)',     19900,  250,  720, TRUE),
  ('AiPayroll199_14d',          'payroll',    'Sweldo Akinse-Katapusan Cutoff Bundle (₱199 / 14d · 250 Credits)', 19900,  250,  336, TRUE)
ON CONFLICT (promo_code) DO UPDATE SET
  agent_code = EXCLUDED.agent_code,
  display_name = EXCLUDED.display_name,
  price_centavos = EXCLUDED.price_centavos,
  credits_granted = EXCLUDED.credits_granted,
  validity_hours = EXCLUDED.validity_hours,
  is_active = EXCLUDED.is_active;

-- 4. Upgrade activate_sachet_from_payment with atomic all_desks 3-desk fan-out + 7d+ rollover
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
    v_per_desk := GREATEST(1, v_promo.credits_granted / 3);
    FOREACH v_target_agent IN ARRAY ARRAY['accountant', 'socmed', 'payroll']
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
