import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg');

export function loadEnvLocal() {
  const env = {};
  const p = path.resolve(process.cwd(), '.env.local');
  for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    env[line.slice(0, i)] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
  return env;
}

export async function connect() {
  const env = loadEnvLocal();
  const url = env.SUPABASE_DB_URL;
  if (!url) throw new Error('SUPABASE_DB_URL missing in .env.local');
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  return client;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  try {
    const c = await connect();
    const who = await c.query('select current_user as u, version() as v');
    console.log('Connected as:', who.rows[0].u);
    console.log('Server:', who.rows[0].v.split(',')[0]);
    const t = await c.query(
      "select table_name from information_schema.tables where table_schema='public' order by 1",
    );
    console.log(`Public tables: ${t.rows.length}`, t.rows.map((r) => r.table_name));
    const b = await c.query("select id, public from storage.buckets order by 1");
    console.log('Storage buckets:', b.rows);
    await c.end();
  } catch (e) {
    console.error('Connection check failed:', String(e.message).replace(/postgresql:\/\/[^\s]+/g, '[REDACTED_URL]'));
    process.exit(1);
  }
}
