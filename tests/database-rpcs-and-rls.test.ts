import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createTingiPglite, ensureAuthUser, queryAsUser } from '@/lib/supabase/pglite-harness';
import {
  applyBookkeepingProfileRollforward,
  ensureWorkspaceOwned,
  getBusinessProfile,
  getLatestBookkeepingRun,
  getSandboxDb,
  listBookkeepingEntries,
  resetSandboxDbForTests,
  saveBookkeepingEntries,
  saveBookkeepingRun,
  toIntCentavos,
  updateBookkeepingEntryRow,
  updateBookkeepingRunDeliverables,
  upsertBusinessProfile,
} from '@/lib/bouncer/data-adapter';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

async function seedSachet(
  db: PGlite,
  userId: string,
  promoCode: 'AiAccountant50' | 'AiSocMed50' | 'AiPayroll50',
  sessionId: string,
  creditsRemaining?: number,
  expiresOffsetSql = "INTERVAL '24 hours'",
) {
  const intentRes = await db.query<{ id: string }>(
    `INSERT INTO public.payment_intents (user_id, promo_code, provider_session_id, amount_centavos)
     VALUES ($1::uuid, $2, $3, 5000) RETURNING id`,
    [userId, promoCode, sessionId],
  );
  const intentId = intentRes.rows[0].id;
  await db.query(`SELECT public.activate_sachet_from_payment($1, $2, 5000)`, [
    `evt_${sessionId}`,
    sessionId,
  ]);
  const bucketRes = await db.query<{ id: string }>(
    `SELECT id FROM public.user_promos WHERE payment_intent_id = $1::uuid`,
    [intentId],
  );
  const bucketId = bucketRes.rows[0].id;
  if (creditsRemaining !== undefined) {
    await db.query(
      `UPDATE public.user_promos SET credits_remaining = $1, expires_at = NOW() + ${expiresOffsetSql} WHERE id = $2::uuid`,
      [creditsRemaining, bucketId],
    );
  } else {
    await db.query(
      `UPDATE public.user_promos SET expires_at = NOW() + ${expiresOffsetSql} WHERE id = $1::uuid`,
      [bucketId],
    );
  }
  return bucketId;
}

async function createWorkspace(db: PGlite, userId: string, agentCode = 'accountant') {
  const res = await db.query<{ id: string }>(
    `INSERT INTO public.workspace_sessions (user_id, agent_code, title)
     VALUES ($1::uuid, $2, 'Test Workspace') RETURNING id`,
    [userId, agentCode],
  );
  return res.rows[0].id;
}

describe('Phase 1 — Atomic Credit Bouncer RPCs & Strict RLS', () => {
  let db: PGlite;

  beforeEach(async () => {
    db = await createTingiPglite();
    await ensureAuthUser(db, USER_A, 'usera@tingi.test');
    await ensureAuthUser(db, USER_B, 'userb@tingi.test');
  });

  it('DB-01: 10-call concurrent double-spend attempt on 5-credit balance allows only 1 reservation', async () => {
    await seedSachet(db, USER_A, 'AiAccountant50', 'sess_race_1', 5);
    const wsId = await createWorkspace(db, USER_A, 'accountant');

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        db.query<{ res: { ok: boolean; error_code?: string } }>(
          `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 5, $3) AS res`,
          [USER_A, wsId, `race_key_${idx}`],
        ),
      ),
    );

    const successes = results.filter((r) => r.rows[0].res.ok === true);
    const failures = results.filter((r) => r.rows[0].res.error_code === 'INSUFFICIENT_CREDITS');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(9);

    const bal = await db.query<{ sum: string }>(
      `SELECT COALESCE(SUM(credits_remaining), 0)::text AS sum FROM public.user_promos WHERE user_id = $1::uuid`,
      [USER_A],
    );
    expect(Number(bal.rows[0].sum)).toBe(0);
  });

  it('DB-02: FIFO multi-bucket deduction drains expiring bucket first (4 + 60 -> 0 + 54)', async () => {
    const bucketA = await seedSachet(db, USER_A, 'AiAccountant50', 'sess_fifo_a', 4, "INTERVAL '2 hours'");
    const bucketB = await seedSachet(db, USER_A, 'AiAccountant50', 'sess_fifo_b', 60, "INTERVAL '24 hours'");
    const wsId = await createWorkspace(db, USER_A, 'accountant');

    const res = await db.query<{ res: { ok: boolean; job_id: string } }>(
      `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 10, 'fifo_key_1') AS res`,
      [USER_A, wsId],
    );
    expect(res.rows[0].res.ok).toBe(true);

    const buckets = await db.query<{ id: string; credits_remaining: number }>(
      `SELECT id, credits_remaining FROM public.user_promos WHERE id IN ($1::uuid, $2::uuid) ORDER BY expires_at ASC`,
      [bucketA, bucketB],
    );
    expect(buckets.rows[0].credits_remaining).toBe(0);
    expect(buckets.rows[1].credits_remaining).toBe(54);
  });

  it('DB-03: Idempotent double-tap returns same job without double-charging', async () => {
    await seedSachet(db, USER_A, 'AiAccountant50', 'sess_idem_1', 60);
    const wsId = await createWorkspace(db, USER_A, 'accountant');

    const first = await db.query<{ res: { ok: boolean; job_id: string; idempotent_replay: boolean } }>(
      `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 5, 'same_tap_key') AS res`,
      [USER_A, wsId],
    );
    const second = await db.query<{ res: { ok: boolean; job_id: string; idempotent_replay: boolean } }>(
      `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 5, 'same_tap_key') AS res`,
      [USER_A, wsId],
    );

    expect(first.rows[0].res.idempotent_replay).toBe(false);
    expect(second.rows[0].res.idempotent_replay).toBe(true);
    expect(second.rows[0].res.job_id).toBe(first.rows[0].res.job_id);

    const bal = await db.query<{ credits_remaining: number }>(
      `SELECT credits_remaining FROM public.user_promos WHERE user_id = $1::uuid`,
      [USER_A],
    );
    expect(bal.rows[0].credits_remaining).toBe(55);
  });

  it('DB-04 & DB-05: complete_partial_job & mid-flight expiry refund restore credits with +15m grace', async () => {
    const bucketId = await seedSachet(db, USER_A, 'AiAccountant50', 'sess_partial_1', 60, "INTERVAL '10 seconds'");
    const wsId = await createWorkspace(db, USER_A, 'accountant');

    const reserve = await db.query<{ res: { job_id: string } }>(
      `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 5, 'partial_key_1') AS res`,
      [USER_A, wsId],
    );
    const jobId = reserve.rows[0].res.job_id;

    // Simulate bucket expiring while Gemini is in-flight
    await db.query(`UPDATE public.user_promos SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1::uuid`, [bucketId]);

    const partial = await db.query<{ res: { status: string; committed_credits: number; refunded_credits: number } }>(
      `SELECT public.complete_partial_job($1::uuid, 2, '2 illegible receipts') AS res`,
      [jobId],
    );
    expect(partial.rows[0].res.status).toBe('PARTIAL');
    expect(partial.rows[0].res.committed_credits).toBe(3);
    expect(partial.rows[0].res.refunded_credits).toBe(2);

    const bucketAfter = await db.query<{ credits_remaining: number; still_valid: boolean }>(
      `SELECT credits_remaining, (expires_at > NOW() + INTERVAL '10 minutes') AS still_valid FROM public.user_promos WHERE id = $1::uuid`,
      [bucketId],
    );
    expect(bucketAfter.rows[0].credits_remaining).toBe(57);
    expect(bucketAfter.rows[0].still_valid).toBe(true);
  });

  it('DB-06: sweep_expired_reservations recovers >180s orphan reservations', async () => {
    const bucketId = await seedSachet(db, USER_A, 'AiAccountant50', 'sess_orphan_1', 60);
    const wsId = await createWorkspace(db, USER_A, 'accountant');

    const reserve = await db.query<{ res: { job_id: string } }>(
      `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 5, 'orphan_key_1') AS res`,
      [USER_A, wsId],
    );
    const jobId = reserve.rows[0].res.job_id;
    await db.query(`UPDATE public.agent_jobs SET reserved_at = NOW() - INTERVAL '190 seconds' WHERE id = $1::uuid`, [jobId]);

    const sweep = await db.query<{ res: { swept_jobs_count: number; refunded_credits_total: number } }>(
      `SELECT public.sweep_expired_reservations(NULL, 180) AS res`,
    );
    expect(sweep.rows[0].res.swept_jobs_count).toBe(1);
    expect(sweep.rows[0].res.refunded_credits_total).toBe(5);

    const bucketAfter = await db.query<{ credits_remaining: number }>(
      `SELECT credits_remaining FROM public.user_promos WHERE id = $1::uuid`,
      [bucketId],
    );
    expect(bucketAfter.rows[0].credits_remaining).toBe(60);
  });

  it('SEC-T1 & SEC-T2: RLS blocks cross-user reads and revokes RPC execution from authenticated role', async () => {
    const wsA = await createWorkspace(db, USER_A, 'accountant');
    await db.query(
      `INSERT INTO public.receipt_rows (user_id, workspace_id, merchant_name, transaction_date, bir_category, vat_classification, gross_centavos)
       VALUES ($1::uuid, $2::uuid, 'SM Supermarket', '2026-11-30', 'SUPPLIES', 'VATABLE', 11200)`,
      [USER_A, wsA],
    );

    const rowsSeenByB = (await queryAsUser(db, USER_B, (tx) =>
      tx.query(`SELECT id FROM public.receipt_rows`),
    )) as { rows: unknown[] };
    expect(rowsSeenByB.rows).toHaveLength(0);

    await expect(
      queryAsUser(db, USER_B, (tx) =>
        tx.query(
          `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'scan-receipts', 1, 'hijack')`,
          [USER_B, wsA],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it('DB-07: 0005 schema defaults & idempotent PGlite upgrade of pre-0005 DB directory', async () => {
    await db.query(
      `INSERT INTO public.business_profiles (user_id, business_name, tax_regime)
       VALUES ($1::uuid, 'Tindahan ni Aling Nena', 'NON_VAT_8')`,
      [USER_A],
    );

    const profRes = await db.query<{
      ytd_gross_sales_centavos: string | number;
      ytd_expenses_centavos: string | number;
      ytd_net_income_centavos: string | number;
      cash_on_hand_centavos: string | number;
      bank_balance_centavos: string | number;
      ewallet_balance_centavos: string | number;
      ar_balance_centavos: string | number;
      ap_balance_centavos: string | number;
      last_closed_period: string | null;
      carried_forward_balances: Record<string, unknown>;
      vat_threshold_alert: boolean;
      last_bookkeeping_run_id: string | null;
    }>(`SELECT * FROM public.business_profiles WHERE user_id = $1::uuid`, [USER_A]);

    const defaults = profRes.rows[0];
    expect(Number(defaults.ytd_gross_sales_centavos)).toBe(0);
    expect(Number(defaults.ytd_expenses_centavos)).toBe(0);
    expect(Number(defaults.ytd_net_income_centavos)).toBe(0);
    expect(Number(defaults.cash_on_hand_centavos)).toBe(0);
    expect(Number(defaults.bank_balance_centavos)).toBe(0);
    expect(Number(defaults.ewallet_balance_centavos)).toBe(0);
    expect(Number(defaults.ar_balance_centavos)).toBe(0);
    expect(Number(defaults.ap_balance_centavos)).toBe(0);
    expect(defaults.last_closed_period).toBeNull();
    expect(defaults.carried_forward_balances).toEqual({});
    expect(defaults.vat_threshold_alert).toBe(false);
    expect(defaults.last_bookkeeping_run_id).toBeNull();

    // Simulate a pre-0005 persisted PGlite directory containing only 0001..0004
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tingi-pre0005-'));
    let legacyDb: PGlite | undefined;
    let upgradedDb: PGlite | undefined;
    let reOpenedDb: PGlite | undefined;
    try {
      legacyDb = new PGlite(tempDir);
      await legacyDb.waitReady;
      await legacyDb.exec(`
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE SCHEMA IF NOT EXISTS storage;
        CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY, email TEXT UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID; $$;
        CREATE TABLE IF NOT EXISTS storage.buckets (id TEXT PRIMARY KEY, name TEXT NOT NULL, public BOOLEAN NOT NULL DEFAULT FALSE);
        CREATE TABLE IF NOT EXISTS storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT NOT NULL REFERENCES storage.buckets(id), name TEXT NOT NULL, owner UUID, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (bucket_id, name));
        CREATE OR REPLACE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/'); $$;
      `);
      const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
      for (const file of ['0001_core_tables.sql', '0002_rls_and_storage.sql', '0003_atomic_rpcs.sql', '0004_seed_promo_catalog.sql']) {
        await legacyDb.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
      }
      await legacyDb.query(`INSERT INTO auth.users (id, email) VALUES ($1::uuid, 'legacy@tingi.test')`, [USER_A]);
      await legacyDb.query(
        `INSERT INTO public.business_profiles (user_id, business_name, tax_regime) VALUES ($1::uuid, 'Legacy Store', 'NON_VAT_8')`,
        [USER_A],
      );
      await legacyDb.close();
      legacyDb = undefined;

      // Upgrade existing directory with createTingiPglite
      upgradedDb = await createTingiPglite(tempDir);
      const tableCheck = await upgradedDb.query<{ runs: boolean; entries: boolean }>(
        `SELECT
           EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bookkeeping_runs') AS runs,
           EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bookkeeping_entries') AS entries`,
      );
      expect(tableCheck.rows[0].runs).toBe(true);
      expect(tableCheck.rows[0].entries).toBe(true);

      const preserved = await upgradedDb.query<{ business_name: string; ytd_gross_sales_centavos: string | number }>(
        `SELECT business_name, ytd_gross_sales_centavos FROM public.business_profiles WHERE user_id = $1::uuid`,
        [USER_A],
      );
      expect(preserved.rows[0].business_name).toBe('Legacy Store');
      expect(Number(preserved.rows[0].ytd_gross_sales_centavos)).toBe(0);
      await upgradedDb.close();
      upgradedDb = undefined;

      // Idempotent second open
      reOpenedDb = await createTingiPglite(tempDir);
      const rpcCheck = await reOpenedDb.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'apply_bookkeeping_profile_rollforward') AS ok`,
      );
      expect(rpcCheck.rows[0].ok).toBe(true);
    } finally {
      if (legacyDb) await legacyDb.close();
      if (upgradedDb) await upgradedDb.close();
      if (reOpenedDb) await reOpenedDb.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('DB-08: CHECK constraints reject invalid category/COA/negative gross and permit negative ytd_net_income_centavos', async () => {
    const wsA = await createWorkspace(db, USER_A, 'accountant');

    await expect(
      db.query(
        `INSERT INTO public.bookkeeping_entries (
          user_id, workspace_id, document_category, flow_direction,
          merchant_or_counterparty, transaction_date, coa_code, gross_centavos
        ) VALUES ($1::uuid, $2::uuid, 'INVALID_CAT', 'OUTGOING', 'Vendor', '2026-11-30', '6060', 1000)`,
        [USER_A, wsA],
      ),
    ).rejects.toThrow();

    await expect(
      db.query(
        `INSERT INTO public.bookkeeping_entries (
          user_id, workspace_id, document_category, flow_direction,
          merchant_or_counterparty, transaction_date, coa_code, gross_centavos
        ) VALUES ($1::uuid, $2::uuid, 'EXPENSE_RECEIPT', 'OUTGOING', 'Vendor', '2026-11-30', '9999', 1000)`,
        [USER_A, wsA],
      ),
    ).rejects.toThrow();

    await expect(
      db.query(
        `INSERT INTO public.bookkeeping_entries (
          user_id, workspace_id, document_category, flow_direction,
          merchant_or_counterparty, transaction_date, coa_code, gross_centavos
        ) VALUES ($1::uuid, $2::uuid, 'EXPENSE_RECEIPT', 'OUTGOING', 'Vendor', '2026-11-30', '6060', -500)`,
        [USER_A, wsA],
      ),
    ).rejects.toThrow();

    // Loss period (negative ytd_net_income_centavos) is valid on business_profiles
    await db.query(
      `INSERT INTO public.business_profiles (user_id, business_name, tax_regime)
       VALUES ($1::uuid, 'Loss Period Co', 'NON_VAT_8')`,
      [USER_A],
    );
    const runRes = await db.query<{ id: string }>(
      `INSERT INTO public.bookkeeping_runs (
        user_id, workspace_id, period_start, period_end, period_label, tax_regime
      ) VALUES ($1::uuid, $2::uuid, '2026-11-01', '2026-11-30', 'Nov 2026', 'NON_VAT_8')
      RETURNING id`,
      [USER_A, wsA],
    );
    const lossRes = await db.query<{ res: { applied: boolean; profile: { ytd_net_income_centavos: number } } }>(
      `SELECT public.apply_bookkeeping_profile_rollforward($1::uuid, $2::uuid, 'Nov 2026', $3::jsonb, '{}'::jsonb) AS res`,
      [
        USER_A,
        runRes.rows[0].id,
        JSON.stringify({
          period_gross_sales_centavos: 100_000,
          period_expenses_centavos: 250_000,
          period_net_income_centavos: -150_000,
          ending_cash_on_hand_centavos: 20_000,
          ending_bank_balance_centavos: 0,
          ending_ewallet_balance_centavos: 0,
          ending_ar_balance_centavos: 0,
          ending_ap_balance_centavos: 0,
        }),
      ],
    );
    expect(lossRes.rows[0].res.applied).toBe(true);
    expect(lossRes.rows[0].res.profile.ytd_net_income_centavos).toBe(-150_000);
  });

  it('DB-09: Cumulative rollforward, PHP 3M VAT threshold alert, idempotency & onboarding profile preservation', async () => {
    await resetSandboxDbForTests();
    try {
      const sdb = await getSandboxDb();
      await ensureAuthUser(sdb, USER_A, 'usera@tingi.test');

      const initialProfile = await upsertBusinessProfile(USER_A, {
        business_name: 'Kuya Ben Hardware',
        tin: '123-456-789-000',
        industry: 'retail',
        tax_regime: 'NON_VAT_8',
        pay_frequency: 'SEMI_MONTHLY',
        statutory_split_mode: 'HALF_ON_15TH_30TH',
        brand_voice: 'TAGLISH_FRIENDLY',
        target_audience: 'Homeowners',
        primary_platform: 'FACEBOOK',
      });
      expect(typeof initialProfile.ytd_gross_sales_centavos).toBe('number');
      expect(initialProfile.ytd_gross_sales_centavos).toBe(0);
      expect(initialProfile.vat_threshold_alert).toBe(false);

      const ws = await ensureWorkspaceOwned(USER_A, undefined, 'accountant');
      await seedSachet(sdb, USER_A, 'AiAccountant50', 'sess_bk_1', 60);

      const job1 = await sdb.query<{ res: { job_id: string } }>(
        `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'run-bookkeeping', 2, 'bk_job_1') AS res`,
        [USER_A, ws.id],
      );
      const jobId1 = job1.rows[0].res.job_id;

      const delta1 = {
        period_gross_sales_centavos: 180_000_000, // PHP 1,800,000.00
        period_expenses_centavos: 60_000_000, // PHP 600,000.00
        period_net_income_centavos: 120_000_000,
        ending_cash_on_hand_centavos: 25_000_000,
        ending_bank_balance_centavos: 80_000_000,
        ending_ewallet_balance_centavos: 15_000_000,
        ending_ar_balance_centavos: 10_000_000,
        ending_ap_balance_centavos: 5_000_000,
      };

      const run1 = await saveBookkeepingRun({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: jobId1,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        periodLabel: 'Oct 2026',
        taxRegime: 'NON_VAT_8',
        checkedCategories: ['SALES_SERVICE_INVOICE', 'EXPENSE_RECEIPT'],
        openingBalances: { cash_on_hand_centavos: 10_000_000 },
        deliverables: { executive: { summary: 'October closed' } },
        profileDelta: delta1,
      });
      // Idempotent saveBookkeepingRun replay on jobId
      const run1Replay = await saveBookkeepingRun({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: jobId1,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        periodLabel: 'Oct 2026',
        taxRegime: 'NON_VAT_8',
        checkedCategories: ['SALES_SERVICE_INVOICE', 'EXPENSE_RECEIPT'],
        openingBalances: { cash_on_hand_centavos: 10_000_000 },
        deliverables: { executive: { summary: 'Duplicate should be ignored' } },
        profileDelta: delta1,
      });
      expect(run1Replay.id).toBe(run1.id);
      expect(run1.period_start).toBe('2026-10-01');

      const entries1 = await saveBookkeepingEntries({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: jobId1,
        entries: [
          {
            source_artifact_id: null,
            document_category: 'SALES_SERVICE_INVOICE',
            flow_direction: 'INCOMING',
            ra11976_doc_class: 'PRIMARY_INVOICE',
            merchant_or_counterparty: 'BuildRight Corp',
            tin: '222-333-444-000',
            document_number: 'SI-0001',
            transaction_date: '2026-10-15',
            coa_code: '4010',
            payment_channel: 'BANK',
            gross_centavos: 180_000_000,
            vatable_sales_centavos: 0,
            vat_amount_centavos: 0,
            vat_exempt_centavos: 180_000_000,
            zero_rated_centavos: 0,
            withholding_tax_centavos: 0,
            confidence_score: 0.98,
            math_mismatch: false,
            duplicate_suspect: false,
            needs_review: false,
            include_in_books: true,
          },
        ],
      });
      // Idempotent replay on saveBookkeepingEntries
      const entries1Replay = await saveBookkeepingEntries({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: jobId1,
        entries: [
          {
            source_artifact_id: null,
            document_category: 'EXPENSE_RECEIPT',
            flow_direction: 'OUTGOING',
            ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
            merchant_or_counterparty: 'Should Not Duplicate',
            tin: null,
            document_number: null,
            transaction_date: '2026-10-16',
            coa_code: '6060',
            payment_channel: 'CASH',
            gross_centavos: 1000,
            vatable_sales_centavos: 0,
            vat_amount_centavos: 0,
            vat_exempt_centavos: 1000,
            zero_rated_centavos: 0,
            withholding_tax_centavos: 0,
            confidence_score: 0.9,
            math_mismatch: false,
            duplicate_suspect: false,
            needs_review: false,
            include_in_books: true,
          },
        ],
      });
      expect(entries1).toHaveLength(1);
      expect(entries1Replay).toHaveLength(1);
      expect(entries1Replay[0].id).toBe(entries1[0].id);

      const listed = await listBookkeepingEntries(USER_A, ws.id);
      expect(listed).toHaveLength(1);
      expect(listed[0].transaction_date).toBe('2026-10-15');
      expect(typeof listed[0].gross_centavos).toBe('number');
      expect(typeof listed[0].confidence_score).toBe('number');

      const editedEntry = await updateBookkeepingEntryRow({
        userId: USER_A,
        workspaceId: ws.id,
        rowId: listed[0].id,
        patch: { notes: 'Verified SI', needs_review: false },
      });
      expect(editedEntry.is_user_edited).toBe(true);
      expect(editedEntry.notes).toBe('Verified SI');

      // Apply Run 1 rollforward
      const roll1 = await applyBookkeepingProfileRollforward({
        userId: USER_A,
        runId: run1.id,
        periodLabel: 'Oct 2026',
        periodEnd: '2026-10-31',
        profileDelta: delta1,
        carriedForwardBalances: { cash_on_hand_centavos: 25_000_000, bank_balance_centavos: 80_000_000 },
      });
      expect(roll1.applied).toBe(true);
      expect(roll1.idempotent_replay).toBe(false);
      expect(roll1.profile.ytd_gross_sales_centavos).toBe(180_000_000);
      expect(roll1.profile.ytd_expenses_centavos).toBe(60_000_000);
      expect(roll1.profile.ytd_net_income_centavos).toBe(120_000_000);
      expect(roll1.profile.vat_threshold_alert).toBe(false);
      expect(roll1.profile.last_closed_period).toBe('Oct 2026');
      expect(roll1.profile.carried_forward_balances.last_period_end).toBe('2026-10-31');

      // Idempotent replay of Run 1 rollforward MUST NOT double-count
      const roll1Replay = await applyBookkeepingProfileRollforward({
        userId: USER_A,
        runId: run1.id,
        periodLabel: 'Oct 2026',
        periodEnd: '2026-10-31',
        profileDelta: delta1,
        carriedForwardBalances: { cash_on_hand_centavos: 25_000_000 },
      });
      expect(roll1Replay.applied).toBe(false);
      expect(roll1Replay.idempotent_replay).toBe(true);
      expect(roll1Replay.profile.ytd_gross_sales_centavos).toBe(180_000_000);

      // Run 2 pushes YTD gross sales to PHP 3,000,000.00 (300,000,000 centavos) -> VAT threshold alert triggers!
      const job2 = await sdb.query<{ res: { job_id: string } }>(
        `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'run-bookkeeping', 2, 'bk_job_2') AS res`,
        [USER_A, ws.id],
      );
      const delta2 = {
        period_gross_sales_centavos: 120_000_000,
        period_expenses_centavos: 40_000_000,
        period_net_income_centavos: 80_000_000,
        ending_cash_on_hand_centavos: 35_000_000,
        ending_bank_balance_centavos: 145_000_000,
        ending_ewallet_balance_centavos: 20_000_000,
        ending_ar_balance_centavos: 12_000_000,
        ending_ap_balance_centavos: 8_000_000,
      };
      const run2 = await saveBookkeepingRun({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: job2.rows[0].res.job_id,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        periodLabel: 'Nov 2026',
        taxRegime: 'NON_VAT_8',
        checkedCategories: ['SALES_SERVICE_INVOICE'],
        openingBalances: { cash_on_hand_centavos: 25_000_000 },
        deliverables: { executive: { summary: 'November closed' } },
        profileDelta: delta2,
      });
      const roll2 = await applyBookkeepingProfileRollforward({
        userId: USER_A,
        runId: run2.id,
        periodLabel: 'Nov 2026',
        periodEnd: '2026-11-30',
        profileDelta: delta2,
        carriedForwardBalances: { cash_on_hand_centavos: 35_000_000, bank_balance_centavos: 145_000_000 },
      });
      expect(roll2.applied).toBe(true);
      expect(roll2.profile.ytd_gross_sales_centavos).toBe(300_000_000);
      expect(roll2.profile.ytd_expenses_centavos).toBe(100_000_000);
      expect(roll2.profile.ytd_net_income_centavos).toBe(200_000_000);
      expect(roll2.profile.cash_on_hand_centavos).toBe(35_000_000);
      expect(roll2.profile.bank_balance_centavos).toBe(145_000_000);
      expect(roll2.profile.vat_threshold_alert).toBe(true);
      expect(roll2.profile.last_bookkeeping_run_id).toBe(run2.id);

      const latestRun = await getLatestBookkeepingRun(USER_A, ws.id);
      expect(latestRun?.id).toBe(run2.id);

      // 0-credit inline edit recompute adjusts YTD incrementally
      const recomputed = await updateBookkeepingRunDeliverables({
        userId: USER_A,
        workspaceId: ws.id,
        runId: run2.id,
        deliverables: { executive: { summary: 'November recomputed' } },
        profileDelta: {
          ...delta2,
          period_gross_sales_centavos: 125_000_000,
          period_net_income_centavos: 85_000_000,
        },
      });
      expect(recomputed.profile?.ytd_gross_sales_centavos).toBe(305_000_000);
      expect(recomputed.profile?.ytd_net_income_centavos).toBe(205_000_000);

      // Saving ONLY the 9 onboarding fields MUST preserve cumulative totals!
      const afterOnboardingSave = await upsertBusinessProfile(USER_A, {
        business_name: 'Kuya Ben Hardware & Supply',
        tin: '123-456-789-000',
        industry: 'retail',
        tax_regime: 'NON_VAT_8',
        pay_frequency: 'SEMI_MONTHLY',
        statutory_split_mode: 'HALF_ON_15TH_30TH',
        brand_voice: 'TAGLISH_FRIENDLY',
        target_audience: 'Homeowners',
        primary_platform: 'FACEBOOK',
      });
      expect(afterOnboardingSave.business_name).toBe('Kuya Ben Hardware & Supply');
      expect(afterOnboardingSave.ytd_gross_sales_centavos).toBe(305_000_000);
      expect(afterOnboardingSave.ytd_expenses_centavos).toBe(100_000_000);
      expect(afterOnboardingSave.cash_on_hand_centavos).toBe(35_000_000);
      expect(afterOnboardingSave.last_closed_period).toBe('Nov 2026');
      expect(afterOnboardingSave.vat_threshold_alert).toBe(true);

      // Switching tax_regime to VAT_12 clears vat_threshold_alert while preserving YTD totals
      const afterVatSwitch = await upsertBusinessProfile(USER_A, {
        business_name: 'Kuya Ben Hardware & Supply',
        tin: '123-456-789-000',
        industry: 'retail',
        tax_regime: 'VAT_12',
        pay_frequency: 'SEMI_MONTHLY',
        statutory_split_mode: 'HALF_ON_15TH_30TH',
        brand_voice: 'TAGLISH_FRIENDLY',
        target_audience: 'Homeowners',
        primary_platform: 'FACEBOOK',
      });
      expect(afterVatSwitch.ytd_gross_sales_centavos).toBe(305_000_000);
      expect(afterVatSwitch.vat_threshold_alert).toBe(false);

      const fetched = await getBusinessProfile(USER_A);
      expect(fetched?.ytd_gross_sales_centavos).toBe(305_000_000);
      expect(fetched?.vat_threshold_alert).toBe(false);
    } finally {
      await resetSandboxDbForTests();
    }
  });

  it('SEC-T3: RLS isolates bookkeeping_runs & bookkeeping_entries and revokes client rollforward/inserts', async () => {
    const wsA = await createWorkspace(db, USER_A, 'accountant');
    await db.query(
      `INSERT INTO public.business_profiles (user_id, business_name, tax_regime)
       VALUES ($1::uuid, 'Store A', 'NON_VAT_8')`,
      [USER_A],
    );

    const runRes = await db.query<{ id: string }>(
      `INSERT INTO public.bookkeeping_runs (
        user_id, workspace_id, period_start, period_end, period_label, tax_regime
      ) VALUES ($1::uuid, $2::uuid, '2026-11-01', '2026-11-30', 'Nov 2026', 'NON_VAT_8')
      RETURNING id`,
      [USER_A, wsA],
    );
    const runId = runRes.rows[0].id;

    const entryRes = await db.query<{ id: string }>(
      `INSERT INTO public.bookkeeping_entries (
        user_id, workspace_id, document_category, flow_direction,
        merchant_or_counterparty, transaction_date, coa_code, gross_centavos
      ) VALUES ($1::uuid, $2::uuid, 'EXPENSE_RECEIPT', 'OUTGOING', 'Meralco', '2026-11-15', '6020', 450000)
      RETURNING id`,
      [USER_A, wsA],
    );
    const entryId = entryRes.rows[0].id;

    // User B sees 0 runs and 0 entries
    const runsSeenByB = (await queryAsUser(db, USER_B, (tx) =>
      tx.query(`SELECT id FROM public.bookkeeping_runs`),
    )) as { rows: unknown[] };
    expect(runsSeenByB.rows).toHaveLength(0);

    const entriesSeenByB = (await queryAsUser(db, USER_B, (tx) =>
      tx.query(`SELECT id FROM public.bookkeeping_entries`),
    )) as { rows: unknown[] };
    expect(entriesSeenByB.rows).toHaveLength(0);

    // User B cannot UPDATE User A's bookkeeping entry
    const hijackUpdate = (await queryAsUser(db, USER_B, (tx) =>
      tx.query(
        `UPDATE public.bookkeeping_entries SET merchant_or_counterparty = 'Hijacked' WHERE id = $1::uuid RETURNING id`,
        [entryId],
      ),
    )) as { rows: unknown[] };
    expect(hijackUpdate.rows).toHaveLength(0);

    const stillIntact = await db.query<{ merchant_or_counterparty: string }>(
      `SELECT merchant_or_counterparty FROM public.bookkeeping_entries WHERE id = $1::uuid`,
      [entryId],
    );
    expect(stillIntact.rows[0].merchant_or_counterparty).toBe('Meralco');

    // Authenticated User A cannot directly INSERT, UPDATE, or DELETE bookkeeping_runs
    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(
          `INSERT INTO public.bookkeeping_runs (user_id, workspace_id, period_start, period_end, period_label, tax_regime)
           VALUES ($1::uuid, $2::uuid, '2026-12-01', '2026-12-31', 'Dec 2026', 'NON_VAT_8')`,
          [USER_A, wsA],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(`UPDATE public.bookkeeping_runs SET period_label = 'Tampered' WHERE id = $1::uuid`, [runId]),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(`DELETE FROM public.bookkeeping_runs WHERE id = $1::uuid`, [runId]),
      ),
    ).rejects.toThrow(/permission denied/i);

    // Authenticated User A cannot directly INSERT or DELETE bookkeeping_entries
    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(
          `INSERT INTO public.bookkeeping_entries (user_id, workspace_id, document_category, flow_direction, merchant_or_counterparty, transaction_date, coa_code, gross_centavos)
           VALUES ($1::uuid, $2::uuid, 'EXPENSE_RECEIPT', 'OUTGOING', 'Fake', '2026-12-01', '6060', 100)`,
          [USER_A, wsA],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(`DELETE FROM public.bookkeeping_entries WHERE id = $1::uuid`, [entryId]),
      ),
    ).rejects.toThrow(/permission denied/i);

    // Authenticated User A cannot execute service_role-only rollforward or deliverables RPCs
    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(
          `SELECT public.apply_bookkeeping_profile_rollforward($1::uuid, $2::uuid, 'Nov 2026', '{}'::jsonb, '{}'::jsonb)`,
          [USER_A, runId],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      queryAsUser(db, USER_A, (tx) =>
        tx.query(
          `SELECT public.update_bookkeeping_run_deliverables($1::uuid, $2::uuid, $3::uuid, '{}'::jsonb, NULL, NULL)`,
          [USER_A, wsA, runId],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it('DB-10: Concurrent saveBookkeepingEntries replay safety, negative/float delta clamping & last_period_end preservation', async () => {
    expect(Object.is(toIntCentavos(-0), 0)).toBe(true);
    expect(Object.is(toIntCentavos(-0.4), 0)).toBe(true);

    await resetSandboxDbForTests();
    try {
      const sdb = await getSandboxDb();
      await ensureAuthUser(sdb, USER_A, 'usera@tingi.test');
      await upsertBusinessProfile(USER_A, {
        business_name: 'Tingi Sari-Sari',
        tin: '123-456-789-000',
        industry: 'retail',
        tax_regime: 'NON_VAT_8',
        pay_frequency: 'SEMI_MONTHLY',
        statutory_split_mode: 'HALF_ON_15TH_30TH',
        brand_voice: 'TAGLISH_FRIENDLY',
        target_audience: 'Neighbors',
        primary_platform: 'FACEBOOK',
      });

      const ws = await ensureWorkspaceOwned(USER_A, undefined, 'accountant');
      await seedSachet(sdb, USER_A, 'AiAccountant50', 'sess_bk_conc', 60);

      const jobConc = await sdb.query<{ res: { job_id: string } }>(
        `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'run-bookkeeping', 2, 'bk_conc_job') AS res`,
        [USER_A, ws.id],
      );
      const jobIdConc = jobConc.rows[0].res.job_id;

      // 3-way concurrent Promise.all calls to saveBookkeepingEntries with identical jobId
      const concurrentResults = await Promise.all(
        [0, 1, 2].map(() =>
          saveBookkeepingEntries({
            userId: USER_A,
            workspaceId: ws.id,
            jobId: jobIdConc,
            entries: [
              {
                source_artifact_id: null,
                document_category: 'SALES_SERVICE_INVOICE',
                flow_direction: 'INCOMING',
                ra11976_doc_class: 'PRIMARY_INVOICE',
                merchant_or_counterparty: 'Customer One',
                tin: '111-222-333-000',
                document_number: 'SI-101',
                transaction_date: '2026-11-10',
                coa_code: '4010',
                payment_channel: 'CASH',
                gross_centavos: 50_000,
                vatable_sales_centavos: 0,
                vat_amount_centavos: 0,
                vat_exempt_centavos: 50_000,
                zero_rated_centavos: 0,
                withholding_tax_centavos: 0,
                confidence_score: 0.99,
                math_mismatch: false,
                duplicate_suspect: false,
                needs_review: false,
                include_in_books: true,
              },
              {
                source_artifact_id: null,
                document_category: 'EXPENSE_RECEIPT',
                flow_direction: 'OUTGOING',
                ra11976_doc_class: 'SUPPLEMENTARY_RECEIPT',
                merchant_or_counterparty: 'Meralco',
                tin: '000-111-222-000',
                document_number: 'OR-202',
                transaction_date: '2026-11-10',
                coa_code: '6020',
                payment_channel: 'EWALLET',
                gross_centavos: 20_000,
                vatable_sales_centavos: 0,
                vat_amount_centavos: 0,
                vat_exempt_centavos: 20_000,
                zero_rated_centavos: 0,
                withholding_tax_centavos: 0,
                confidence_score: 0.97,
                math_mismatch: false,
                duplicate_suspect: false,
                needs_review: false,
                include_in_books: true,
              },
            ],
          }),
        ),
      );

      expect(concurrentResults[0]).toHaveLength(2);
      expect(concurrentResults[1]).toHaveLength(2);
      expect(concurrentResults[2]).toHaveLength(2);
      expect(concurrentResults[1].map((e) => e.id)).toEqual(concurrentResults[0].map((e) => e.id));
      expect(concurrentResults[2].map((e) => e.id)).toEqual(concurrentResults[0].map((e) => e.id));

      const storedEntries = await listBookkeepingEntries(USER_A, ws.id);
      expect(storedEntries).toHaveLength(2);

      // Setup run1 (190M) + run2 (105M) => 295M YTD
      const jobR1 = await sdb.query<{ res: { job_id: string } }>(
        `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'run-bookkeeping', 1, 'bk_r1') AS res`,
        [USER_A, ws.id],
      );
      const delta1 = {
        period_gross_sales_centavos: 190_000_000,
        period_expenses_centavos: 30_000_000,
        period_net_income_centavos: 160_000_000,
        ending_cash_on_hand_centavos: 10_000_000,
        ending_bank_balance_centavos: 50_000_000,
        ending_ewallet_balance_centavos: 5_000_000,
        ending_ar_balance_centavos: 0,
        ending_ap_balance_centavos: 0,
      };
      const run1 = await saveBookkeepingRun({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: jobR1.rows[0].res.job_id,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        periodLabel: 'Oct 2026',
        taxRegime: 'NON_VAT_8',
        checkedCategories: ['SALES_SERVICE_INVOICE'],
        openingBalances: {},
        deliverables: { summary: 'Oct' },
        profileDelta: delta1,
      });
      await applyBookkeepingProfileRollforward({
        userId: USER_A,
        runId: run1.id,
        periodLabel: 'Oct 2026',
        periodEnd: '2026-10-31',
        profileDelta: delta1,
        carriedForwardBalances: { cash_on_hand_centavos: 10_000_000 },
      });

      const jobR2 = await sdb.query<{ res: { job_id: string } }>(
        `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'run-bookkeeping', 1, 'bk_r2') AS res`,
        [USER_A, ws.id],
      );
      const delta2 = {
        period_gross_sales_centavos: 105_000_000,
        period_expenses_centavos: 20_000_000,
        period_net_income_centavos: 85_000_000,
        ending_cash_on_hand_centavos: 15_000_000,
        ending_bank_balance_centavos: 60_000_000,
        ending_ewallet_balance_centavos: 8_000_000,
        ending_ar_balance_centavos: 0,
        ending_ap_balance_centavos: 0,
      };
      const run2 = await saveBookkeepingRun({
        userId: USER_A,
        workspaceId: ws.id,
        jobId: jobR2.rows[0].res.job_id,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        periodLabel: 'Nov 2026',
        taxRegime: 'NON_VAT_8',
        checkedCategories: ['SALES_SERVICE_INVOICE'],
        openingBalances: {},
        deliverables: { summary: 'Nov' },
        profileDelta: delta2,
      });
      await applyBookkeepingProfileRollforward({
        userId: USER_A,
        runId: run2.id,
        periodLabel: 'Nov 2026',
        periodEnd: '2026-11-30',
        profileDelta: delta2,
        carriedForwardBalances: { cash_on_hand_centavos: 15_000_000 },
      });

      // Pass negative sales/expenses and fractional centavos -> must clamp >= 0 and truncate before storing
      const afterNeg = await updateBookkeepingRunDeliverables({
        userId: USER_A,
        workspaceId: ws.id,
        runId: run2.id,
        deliverables: { summary: 'Negative clamp test' },
        profileDelta: {
          ...delta2,
          period_gross_sales_centavos: -500_000_000,
          period_expenses_centavos: -10_000,
          ending_cash_on_hand_centavos: 12_345_678.75,
        },
      });
      expect(afterNeg.run.profile_delta.period_gross_sales_centavos).toBe(0);
      expect(afterNeg.run.profile_delta.period_expenses_centavos).toBe(0);
      expect(afterNeg.run.profile_delta.ending_cash_on_hand_centavos).toBe(12_345_678);
      expect(afterNeg.profile?.ytd_gross_sales_centavos).toBe(190_000_000);
      expect(afterNeg.profile?.ytd_expenses_centavos).toBe(30_000_000);

      // Restore normal sales (with fractional centavo) and omit last_period_end in carriedForwardBalances
      const afterRestore = await updateBookkeepingRunDeliverables({
        userId: USER_A,
        workspaceId: ws.id,
        runId: run2.id,
        deliverables: { summary: 'Restored' },
        profileDelta: {
          ...delta2,
          period_gross_sales_centavos: 105_000_000.75,
          period_expenses_centavos: 20_000_000.25,
        },
        carriedForwardBalances: {
          cash_on_hand_centavos: 12_000_000,
          property_equipment_centavos: 4_500_000,
        },
      });
      expect(afterRestore.profile?.ytd_gross_sales_centavos).toBe(295_000_000);
      expect(afterRestore.profile?.ytd_expenses_centavos).toBe(50_000_000);
      expect(afterRestore.profile?.vat_threshold_alert).toBe(false);
      expect(afterRestore.profile?.carried_forward_balances.last_period_end).toBe('2026-11-30');
      expect(afterRestore.profile?.carried_forward_balances.cash_on_hand_centavos).toBe(12_000_000);
      expect(afterRestore.profile?.carried_forward_balances.property_equipment_centavos).toBe(4_500_000);

      // Verify raw JSONB stored in DB has truncated integer centavos (no .75 float)
      const rawRunRes = await sdb.query<{ profile_delta: Record<string, unknown> }>(
        `SELECT profile_delta FROM public.bookkeeping_runs WHERE id = $1::uuid`,
        [run2.id],
      );
      expect(rawRunRes.rows[0].profile_delta.period_gross_sales_centavos).toBe(105_000_000);
      expect(rawRunRes.rows[0].profile_delta.period_expenses_centavos).toBe(20_000_000);

      // Cross-user and non-existent jobId pre-check on saveBookkeepingEntries
      const missingJobId = '99999999-9999-4999-8999-999999999999';
      await expect(
        saveBookkeepingEntries({
          userId: USER_A,
          workspaceId: ws.id,
          jobId: missingJobId,
          entries: [],
        }),
      ).rejects.toThrow(/Job not found or not owned by user/i);
      await expect(
        saveBookkeepingEntries({
          userId: USER_B,
          workspaceId: ws.id,
          jobId: jobIdConc,
          entries: [],
        }),
      ).rejects.toThrow(/Job not found or not owned by user/i);
    } finally {
      await resetSandboxDbForTests();
    }
  });

  it('DB-11: Multi-entry Iter-1 0005 DB upgrades cleanly with entry_index backfill and remains idempotent', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tingi-iter1-multientry-'));
    let iter1Db: PGlite | undefined;
    let upgradedDb: PGlite | undefined;
    let reOpenedDb: PGlite | undefined;

    try {
      iter1Db = new PGlite(tempDir);
      await iter1Db.waitReady;
      await iter1Db.exec(`
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE SCHEMA IF NOT EXISTS storage;
        CREATE TABLE IF NOT EXISTS auth.users (id UUID PRIMARY KEY, email TEXT UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID; $$;
        CREATE TABLE IF NOT EXISTS storage.buckets (id TEXT PRIMARY KEY, name TEXT NOT NULL, public BOOLEAN NOT NULL DEFAULT FALSE);
        CREATE TABLE IF NOT EXISTS storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT NOT NULL REFERENCES storage.buckets(id), name TEXT NOT NULL, owner UUID, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (bucket_id, name));
        CREATE OR REPLACE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/'); $$;
      `);

      const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
      for (const file of [
        '0001_core_tables.sql',
        '0002_rls_and_storage.sql',
        '0003_atomic_rpcs.sql',
        '0004_seed_promo_catalog.sql',
        '0005_bookkeeping_agent.sql',
      ]) {
        await iter1Db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
      }

      // Revert to Iter-1 0005 shape (no entry_index, no idx_bookkeeping_entries_job_idx, no update_bookkeeping_run_deliverables)
      await iter1Db.exec(`
        DROP INDEX IF EXISTS public.idx_bookkeeping_entries_job_idx;
        ALTER TABLE public.bookkeeping_entries DROP COLUMN IF EXISTS entry_index;
        DROP FUNCTION IF EXISTS public.update_bookkeeping_run_deliverables(UUID, UUID, UUID, JSONB, JSONB, JSONB);
      `);

      await ensureAuthUser(iter1Db, USER_A, 'iter1@tingi.test');
      const wsId = await createWorkspace(iter1Db, USER_A, 'accountant');
      await seedSachet(iter1Db, USER_A, 'AiAccountant50', 'sess_iter1_upgrade', 60);

      const jobRes = await iter1Db.query<{ res: { job_id: string } }>(
        `SELECT public.reserve_credits($1::uuid, $2::uuid, 'accountant', 'run-bookkeeping', 2, 'iter1_multi_job') AS res`,
        [USER_A, wsId],
      );
      const jobId = jobRes.rows[0].res.job_id;

      // Insert 2 entries sharing the exact same non-null job_id in Iter-1 schema
      await iter1Db.query(
        `INSERT INTO public.bookkeeping_entries (
          user_id, workspace_id, job_id, document_category, flow_direction,
          merchant_or_counterparty, transaction_date, coa_code, gross_centavos, created_at
        ) VALUES
          ($1::uuid, $2::uuid, $3::uuid, 'SALES_SERVICE_INVOICE', 'INCOMING', 'First Iter1 Entry', '2026-11-10', '4010', 100000, '2026-11-10T08:00:00Z'),
          ($1::uuid, $2::uuid, $3::uuid, 'EXPENSE_RECEIPT', 'OUTGOING', 'Second Iter1 Entry', '2026-11-10', '6060', 25000, '2026-11-10T08:01:00Z')`,
        [USER_A, wsId, jobId],
      );

      await iter1Db.close();
      iter1Db = undefined;

      // First open via createTingiPglite must upgrade cleanly without unique index crash
      upgradedDb = await createTingiPglite(tempDir);
      const upgradedEntries = await upgradedDb.query<{
        merchant_or_counterparty: string;
        entry_index: number;
      }>(
        `SELECT merchant_or_counterparty, entry_index
         FROM public.bookkeeping_entries
         WHERE job_id = $1::uuid
         ORDER BY entry_index ASC`,
        [jobId],
      );
      expect(upgradedEntries.rows).toHaveLength(2);
      expect(upgradedEntries.rows.map((r) => r.entry_index)).toEqual([0, 1]);
      expect(upgradedEntries.rows.map((r) => r.merchant_or_counterparty)).toEqual([
        'First Iter1 Entry',
        'Second Iter1 Entry',
      ]);

      const schemaCheck = await upgradedDb.query<{ has_idx: boolean; has_rpc: boolean }>(
        `SELECT
           EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'bookkeeping_entries' AND indexname = 'idx_bookkeeping_entries_job_idx') AS has_idx,
           EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'update_bookkeeping_run_deliverables') AS has_rpc`,
      );
      expect(schemaCheck.rows[0].has_idx).toBe(true);
      expect(schemaCheck.rows[0].has_rpc).toBe(true);

      await upgradedDb.close();
      upgradedDb = undefined;

      // Second open must remain idempotent
      reOpenedDb = await createTingiPglite(tempDir);
      const reOpenedEntries = await reOpenedDb.query<{ entry_index: number }>(
        `SELECT entry_index FROM public.bookkeeping_entries WHERE job_id = $1::uuid ORDER BY entry_index ASC`,
        [jobId],
      );
      expect(reOpenedEntries.rows).toHaveLength(2);
      expect(reOpenedEntries.rows.map((r) => r.entry_index)).toEqual([0, 1]);
    } finally {
      if (iter1Db) await iter1Db.close();
      if (upgradedDb) await upgradedDb.close();
      if (reOpenedDb) await reOpenedDb.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }, 60_000);
});
