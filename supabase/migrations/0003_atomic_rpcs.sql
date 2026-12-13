-- ==============================================================================
-- Atomic Two-Phase Credit Bouncer & Payment Activation RPCs (service_role only)
-- ==============================================================================

-- 1. sweep_expired_reservations: Auto-refund any RESERVED job older than p_threshold_seconds (default 180s)
CREATE OR REPLACE FUNCTION public.sweep_expired_reservations(
  p_user_id UUID DEFAULT NULL,
  p_threshold_seconds INTEGER DEFAULT 180
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job RECORD;
  v_alloc JSONB;
  v_promo_id UUID;
  v_credits INTEGER;
  v_swept_count INTEGER := 0;
  v_refunded_total INTEGER := 0;
BEGIN
  FOR v_job IN
    SELECT id, user_id, agent_code, reserved_credits, bucket_allocations
    FROM public.agent_jobs
    WHERE status = 'RESERVED'
      AND reserved_at < NOW() - make_interval(secs => p_threshold_seconds)
      AND (p_user_id IS NULL OR user_id = p_user_id)
    FOR UPDATE SKIP LOCKED
  LOOP
    FOR v_alloc IN SELECT value FROM jsonb_array_elements(v_job.bucket_allocations) AS t(value)
    LOOP
      v_promo_id := (v_alloc->>'user_promo_id')::UUID;
      v_credits := (v_alloc->>'credits')::INTEGER;

      UPDATE public.user_promos
      SET credits_remaining = credits_remaining + v_credits,
          expires_at = GREATEST(expires_at, NOW() + INTERVAL '15 minutes')
      WHERE id = v_promo_id;

      INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, job_id, entry_type, delta_credits, note)
      VALUES (v_job.user_id, v_job.agent_code, v_promo_id, v_job.id, 'REFUND_ORPHAN', v_credits, 'Orphan reservation swept (>180s)');
    END LOOP;

    UPDATE public.agent_jobs
    SET status = 'EXPIRED_SWEPT',
        refunded_credits = v_job.reserved_credits,
        failure_reason = 'Reservation timed out (>180s) and was auto-refunded',
        resolved_at = NOW()
    WHERE id = v_job.id;

    v_swept_count := v_swept_count + 1;
    v_refunded_total := v_refunded_total + v_job.reserved_credits;
  END LOOP;

  RETURN jsonb_build_object('swept_jobs_count', v_swept_count, 'refunded_credits_total', v_refunded_total);
END;
$$;

-- 2. reserve_credits: FIFO FOR UPDATE locking + Idempotency + Lazy Sweeper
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
  v_has_active_window BOOLEAN := FALSE;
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
      'job_id', v_existing.id, 'status', v_existing.status,
      'reserved_credits', v_existing.reserved_credits
    );
  END IF;

  -- 2. Lazy sweep orphaned >180s reservations for this user first
  PERFORM public.sweep_expired_reservations(p_user_id, 180);

  -- 3. Lock active FIFO buckets for this agent
  SELECT EXISTS(
    SELECT 1 FROM public.user_promos WHERE user_id = p_user_id AND agent_code = p_agent_code
  ) INTO v_has_any_bucket;

  SELECT EXISTS(
    SELECT 1 FROM public.user_promos WHERE user_id = p_user_id AND agent_code = p_agent_code AND expires_at > NOW()
  ) INTO v_has_active_window;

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

  IF v_available < p_required_credits THEN
    IF NOT v_has_active_window AND v_has_any_bucket THEN
      RETURN jsonb_build_object('ok', FALSE, 'error_code', 'PROMO_EXPIRED', 'available', 0, 'required', p_required_credits);
    END IF;
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'INSUFFICIENT_CREDITS', 'available', v_available, 'required', p_required_credits);
  END IF;

  -- 4. Deduct FIFO and record exact bucket allocations
  FOR v_bucket IN
    SELECT id, credits_remaining
    FROM public.user_promos
    WHERE user_id = p_user_id
      AND agent_code = p_agent_code
      AND credits_remaining > 0
      AND expires_at > NOW()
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

  INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, job_id, entry_type, delta_credits, note)
  SELECT p_user_id, p_agent_code, (a->>'user_promo_id')::UUID, v_job_id, 'RESERVE', -((a->>'credits')::INTEGER), p_action_card
  FROM jsonb_array_elements(v_allocations) AS a;

  RETURN jsonb_build_object('ok', TRUE, 'idempotent_replay', FALSE, 'job_id', v_job_id, 'reserved_credits', p_required_credits);
END;
$$;

-- 3. commit_job: Finalizes 100% successful job
CREATE OR REPLACE FUNCTION public.commit_job(p_job_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.agent_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.agent_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOB_NOT_FOUND'; END IF;
  IF v_job.status <> 'RESERVED' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already_resolved', TRUE, 'status', v_job.status);
  END IF;

  UPDATE public.agent_jobs
  SET status = 'COMPLETED',
      committed_credits = v_job.reserved_credits,
      resolved_at = NOW()
  WHERE id = p_job_id;

  INSERT INTO public.credit_ledger (user_id, agent_code, job_id, entry_type, delta_credits, note)
  VALUES (v_job.user_id, v_job.agent_code, v_job.id, 'COMMIT', 0, v_job.action_card);

  RETURN jsonb_build_object('ok', TRUE, 'status', 'COMPLETED', 'committed_credits', v_job.reserved_credits);
END;
$$;

-- 4. complete_partial_job: Commits valid items & restores p_refund_credits to originating buckets (+15m grace if expired)
CREATE OR REPLACE FUNCTION public.complete_partial_job(
  p_job_id UUID,
  p_refund_credits INTEGER,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.agent_jobs%ROWTYPE;
  v_left_to_refund INTEGER := p_refund_credits;
  v_alloc RECORD;
  v_promo_id UUID;
  v_alloc_credits INTEGER;
  v_restore INTEGER;
BEGIN
  SELECT * INTO v_job FROM public.agent_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOB_NOT_FOUND'; END IF;
  IF v_job.status <> 'RESERVED' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already_resolved', TRUE, 'status', v_job.status);
  END IF;
  IF p_refund_credits <= 0 OR p_refund_credits >= v_job.reserved_credits THEN
    RAISE EXCEPTION 'INVALID_PARTIAL_REFUND_AMOUNT';
  END IF;

  FOR v_alloc IN
    SELECT value FROM jsonb_array_elements(v_job.bucket_allocations) WITH ORDINALITY AS t(value, ord)
    ORDER BY ord DESC
  LOOP
    EXIT WHEN v_left_to_refund <= 0;
    v_promo_id := (v_alloc.value->>'user_promo_id')::UUID;
    v_alloc_credits := (v_alloc.value->>'credits')::INTEGER;
    v_restore := LEAST(v_alloc_credits, v_left_to_refund);

    UPDATE public.user_promos
    SET credits_remaining = credits_remaining + v_restore,
        expires_at = GREATEST(expires_at, NOW() + INTERVAL '15 minutes')
    WHERE id = v_promo_id;

    INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, job_id, entry_type, delta_credits, note)
    VALUES (v_job.user_id, v_job.agent_code, v_promo_id, v_job.id, 'REFUND_PARTIAL', v_restore, p_reason);

    v_left_to_refund := v_left_to_refund - v_restore;
  END LOOP;

  UPDATE public.agent_jobs
  SET status = 'PARTIAL',
      committed_credits = v_job.reserved_credits - p_refund_credits,
      refunded_credits = p_refund_credits,
      failure_reason = p_reason,
      resolved_at = NOW()
  WHERE id = p_job_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'status', 'PARTIAL',
    'committed_credits', v_job.reserved_credits - p_refund_credits,
    'refunded_credits', p_refund_credits
  );
END;
$$;

-- 5. refund_job: Restores 100% of reserved credits (+15m grace if expired mid-run)
CREATE OR REPLACE FUNCTION public.refund_job(
  p_job_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_job public.agent_jobs%ROWTYPE;
  v_alloc JSONB;
  v_promo_id UUID;
  v_credits INTEGER;
BEGIN
  SELECT * INTO v_job FROM public.agent_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOB_NOT_FOUND'; END IF;
  IF v_job.status <> 'RESERVED' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already_resolved', TRUE, 'status', v_job.status);
  END IF;

  FOR v_alloc IN SELECT value FROM jsonb_array_elements(v_job.bucket_allocations) AS t(value)
  LOOP
    v_promo_id := (v_alloc->>'user_promo_id')::UUID;
    v_credits := (v_alloc->>'credits')::INTEGER;

    UPDATE public.user_promos
    SET credits_remaining = credits_remaining + v_credits,
        expires_at = GREATEST(expires_at, NOW() + INTERVAL '15 minutes')
    WHERE id = v_promo_id;

    INSERT INTO public.credit_ledger (user_id, agent_code, user_promo_id, job_id, entry_type, delta_credits, note)
    VALUES (v_job.user_id, v_job.agent_code, v_promo_id, v_job.id, 'REFUND_FAILED', v_credits, p_reason);
  END LOOP;

  UPDATE public.agent_jobs
  SET status = 'FAILED',
      committed_credits = 0,
      refunded_credits = v_job.reserved_credits,
      failure_reason = p_reason,
      resolved_at = NOW()
  WHERE id = p_job_id;

  RETURN jsonb_build_object('ok', TRUE, 'status', 'FAILED', 'refunded_credits', v_job.reserved_credits);
END;
$$;

-- 6. activate_sachet_from_payment: Idempotent webhook + reconcile credit grant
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
