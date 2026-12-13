import fs from 'node:fs';
import path from 'node:path';
import { connect } from './supabase-check.mjs';

const client = await connect();
try {
  const migDir = path.resolve(process.cwd(), 'supabase', 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    console.log(`Applying ${file} ...`);
    await client.query(sql);
    console.log(`Applied ${file} OK`);
  }

  const tables = await client.query(
    `SELECT tablename, rowsecurity
     FROM pg_tables
     WHERE schemaname = 'public'
     ORDER BY tablename`,
  );
  console.log(`\nPublic tables (${tables.rows.length}):`);
  for (const r of tables.rows) {
    console.log(`  - ${r.tablename} (rls=${r.rowsecurity})`);
  }

  const buckets = await client.query(`SELECT id, name, public FROM storage.buckets ORDER BY id`);
  console.log('\nStorage buckets:', buckets.rows);

  const promos = await client.query(
    `SELECT promo_code, agent_code, price_centavos, credits_granted, validity_hours, is_active
     FROM public.promo_catalog
     ORDER BY promo_code`,
  );
  console.log(`\nPromo catalog (${promos.rows.length} rows):`);
  for (const p of promos.rows) {
    console.log(`  - ${p.promo_code}: agent=${p.agent_code}, price=${p.price_centavos}, credits=${p.credits_granted}, hours=${p.validity_hours}, active=${p.is_active}`);
  }

  const grants = await client.query(
    `SELECT routine_name, grantee, privilege_type
     FROM information_schema.role_routine_grants
     WHERE routine_schema = 'public'
       AND routine_name IN (
         'reserve_credits',
         'commit_job',
         'complete_partial_job',
         'refund_job',
         'sweep_expired_reservations',
         'activate_sachet_from_payment'
       )
       AND grantee IN ('PUBLIC', 'anon', 'authenticated')`,
  );
  console.log(`\nUnsafe RPC grants for PUBLIC/anon/authenticated: ${grants.rows.length}`);
  if (grants.rows.length > 0) {
    console.log(grants.rows);
  }
} finally {
  await client.end();
}
