import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION_FILES = [
  '0001_core_tables.sql',
  '0002_rls_and_storage.sql',
  '0003_atomic_rpcs.sql',
  '0004_seed_promo_catalog.sql',
  '0005_bookkeeping_agent.sql',
  '0006_mirofish_upgrades.sql',
  '0007_bundle_store.sql',
  '0008_four_desk_os.sql',
] as const;

const BOOTSTRAP_SQL = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS storage;

CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE,
  password_hash TEXT,
  full_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
$$;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  public BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS storage.objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id TEXT NOT NULL REFERENCES storage.buckets(id),
  name TEXT NOT NULL,
  owner UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bucket_id, name)
);

CREATE OR REPLACE FUNCTION storage.foldername(name TEXT)
RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT string_to_array(name, '/');
$$;

GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION storage.foldername(TEXT) TO anon, authenticated, service_role;
`;

const POST_MIGRATION_GRANTS_SQL = `
GRANT SELECT ON public.promo_catalog TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.business_profiles,
  public.client_profiles,
  public.payment_intents,
  public.user_promos,
  public.workspace_sessions,
  public.agent_jobs,
  public.credit_ledger,
  public.uploaded_artifacts,
  public.receipt_rows,
  public.bank_transactions,
  public.socmed_outputs,
  public.dtr_rows,
  public.payroll_runs,
  public.payroll_run_items,
  public.bir_shield_items,
  public.employee_roster_profiles,
  public.legal_shield_items,
  public.presyo_bom_items
TO authenticated;
GRANT SELECT ON public.bookkeeping_runs TO authenticated;
GRANT SELECT, UPDATE ON public.bookkeeping_entries TO authenticated;
GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, auth, storage TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
`;

export async function createTingiPglite(dataDir?: string): Promise<PGlite> {
  const db = dataDir ? new PGlite(dataDir) : new PGlite();

  await db.waitReady;

  const check = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'promo_catalog') AS exists`,
  );
  if (!check.rows[0]?.exists) {
    await db.exec(BOOTSTRAP_SQL);
    const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
    for (const file of MIGRATION_FILES) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await db.exec(sql);
    }
    await db.exec(POST_MIGRATION_GRANTS_SQL);
  }

  // Idempotent schema upgrade for existing .tingi-local-db directories
  await db.exec(`
    ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS password_hash TEXT;
    ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS full_name TEXT;
  `);

  const bkUpgradeCheck = await db.query<{
    has_runs: boolean;
    has_entries: boolean;
    has_ytd_col: boolean;
    has_entry_index: boolean;
    has_entry_idx: boolean;
    has_rpc: boolean;
    has_update_rpc: boolean;
  }>(`
    SELECT
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bookkeeping_runs') AS has_runs,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bookkeeping_entries') AS has_entries,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'business_profiles' AND column_name = 'ytd_gross_sales_centavos') AS has_ytd_col,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookkeeping_entries' AND column_name = 'entry_index') AS has_entry_index,
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'bookkeeping_entries' AND indexname = 'idx_bookkeeping_entries_job_idx') AS has_entry_idx,
      EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'apply_bookkeeping_profile_rollforward'
      ) AS has_rpc,
      EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'update_bookkeeping_run_deliverables'
      ) AS has_update_rpc
  `);
  const bkState = bkUpgradeCheck.rows[0];
  if (
    !bkState?.has_runs ||
    !bkState?.has_entries ||
    !bkState?.has_ytd_col ||
    !bkState?.has_entry_index ||
    !bkState?.has_entry_idx ||
    !bkState?.has_rpc ||
    !bkState?.has_update_rpc
  ) {
    const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
    const sql0005 = fs.readFileSync(path.join(migrationsDir, '0005_bookkeeping_agent.sql'), 'utf8');
    await db.exec(sql0005);
    await db.exec(`
      REVOKE ALL ON public.bookkeeping_runs, public.bookkeeping_entries FROM authenticated;
      GRANT SELECT ON public.bookkeeping_runs TO authenticated;
      GRANT SELECT, UPDATE ON public.bookkeeping_entries TO authenticated;
      GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, auth, storage TO service_role;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
    `);
  }

  const m5UpgradeCheck = await db.query<{
    has_clients: boolean;
    has_provenance: boolean;
    has_vale: boolean;
    has_rollover_promo: boolean;
    has_client_rpc: boolean;
  }>(`
    SELECT
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'client_profiles') AS has_clients,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookkeeping_entries' AND column_name = 'provenance') AS has_provenance,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payroll_run_items' AND column_name = 'cash_advance_centavos') AS has_vale,
      EXISTS (SELECT 1 FROM public.promo_catalog WHERE promo_code = 'AiAccountant79_7d') AS has_rollover_promo,
      EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'apply_client_profile_rollforward'
      ) AS has_client_rpc
  `);
  const m5State = m5UpgradeCheck.rows[0];
  if (
    !m5State?.has_clients ||
    !m5State?.has_provenance ||
    !m5State?.has_vale ||
    !m5State?.has_rollover_promo ||
    !m5State?.has_client_rpc
  ) {
    const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
    const sql0006 = fs.readFileSync(path.join(migrationsDir, '0006_mirofish_upgrades.sql'), 'utf8');
    await db.exec(sql0006);
    await db.exec(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_profiles TO authenticated;
      GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, auth, storage TO service_role;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
    `);
  }

  const m7UpgradeCheck = await db.query<{
    has_3client_promo: boolean;
    has_intent_agent_uq: boolean;
  }>(`
    SELECT
      EXISTS (SELECT 1 FROM public.promo_catalog WHERE promo_code = 'Bookkeeper3Client399_30d') AS has_3client_promo,
      EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_user_promos_intent_agent') AS has_intent_agent_uq
  `);
  const m7State = m7UpgradeCheck.rows[0];
  if (!m7State?.has_3client_promo || !m7State?.has_intent_agent_uq) {
    const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
    const sql0007 = fs.readFileSync(path.join(migrationsDir, '0007_bundle_store.sql'), 'utf8');
    await db.exec(sql0007);
    await db.exec(`
      GRANT SELECT ON public.promo_catalog TO anon, authenticated;
      GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, auth, storage TO service_role;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
    `);
  }

  const m9UpgradeCheck = await db.query<{
    has_bir_shield: boolean;
    has_roster: boolean;
    has_legal_items: boolean;
    has_presyo_items: boolean;
    has_legal_promo: boolean;
    all_desks_credits: number | null;
  }>(`
    SELECT
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bir_shield_items') AS has_bir_shield,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'employee_roster_profiles') AS has_roster,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'legal_shield_items') AS has_legal_items,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'presyo_bom_items') AS has_presyo_items,
      EXISTS (SELECT 1 FROM public.promo_catalog WHERE promo_code = 'AiLegal50') AS has_legal_promo,
      (SELECT credits_granted FROM public.promo_catalog WHERE promo_code = 'NegosyoAllDesks199_7d') AS all_desks_credits
  `);
  const m9State = m9UpgradeCheck.rows[0];
  if (
    !m9State?.has_bir_shield ||
    !m9State?.has_roster ||
    !m9State?.has_legal_items ||
    !m9State?.has_presyo_items ||
    !m9State?.has_legal_promo ||
    Number(m9State?.all_desks_credits ?? 0) !== 400
  ) {
    const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
    const sql0008 = fs.readFileSync(path.join(migrationsDir, '0008_four_desk_os.sql'), 'utf8');
    await db.exec(sql0008);
    await db.exec(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        public.bir_shield_items,
        public.employee_roster_profiles,
        public.legal_shield_items,
        public.presyo_bom_items
      TO authenticated;
      GRANT SELECT ON public.promo_catalog TO anon, authenticated;
      GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, auth, storage TO service_role;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
    `);
  }

  return db;
}

export async function ensureAuthUser(db: PGlite, userId: string, email: string): Promise<void> {
  await db.query(
    `INSERT INTO auth.users (id, email) VALUES ($1::uuid, $2) ON CONFLICT (id) DO NOTHING`,
    [userId, email],
  );
}

export async function queryAsUser<T = Record<string, unknown>>(
  db: PGlite,
  userId: string,
  fn: (tx: { query: <R = T>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> }) => Promise<unknown>,
): Promise<unknown> {
  return db.transaction(async (tx) => {
    await tx.query(`SET LOCAL ROLE authenticated`);
    await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    return fn(tx as unknown as { query: <R = T>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> });
  });
}
