import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = 'https://api.experientiallabs.ai/v1';

function loadApiKeyFromEnvFiles() {
  if (process.env.EXPLABS_API_KEY && process.env.EXPLABS_API_KEY.trim()) {
    return { key: process.env.EXPLABS_API_KEY.trim(), source: 'process.env' };
  }

  for (const filename of ['.env.local', '.env']) {
    const filePath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (!line.startsWith('EXPLABS_API_KEY=')) continue;
      let val = line.slice('EXPLABS_API_KEY='.length).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      if (val) return { key: val, source: filename };
    }
  }

  return null;
}

function pickCostHeaders(headers) {
  const out = {};
  for (const [k, v] of headers.entries()) {
    if (k.toLowerCase().startsWith('x-') || k.toLowerCase().includes('cost') || k.toLowerCase().includes('credit')) {
      out[k] = v;
    }
  }
  return out;
}

async function main() {
  console.log('Step 1: Reading EXPLABS_API_KEY from environment / .env.local...');
  const found = loadApiKeyFromEnvFiles();
  if (!found) {
    console.error('Error: EXPLABS_API_KEY is not set in environment, .env.local, or .env.');
    process.exit(1);
  }
  console.log(`Step 1 OK: Loaded EXPLABS_API_KEY from ${found.source} (length=${found.key.length}, redacted).`);

  const args = process.argv.slice(2);
  if (args.includes('--list-models')) {
    console.log(`Step 2: Requesting GET ${BASE_URL}/models ...`);
    const res = await fetch(`${BASE_URL}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${found.key}`,
      },
    });
    const text = await res.text();
    console.log(`GET /models HTTP ${res.status}`);
    if (!res.ok) {
      console.error(text);
      process.exit(1);
    }
    const parsed = JSON.parse(text);
    if (args.includes('--summary')) {
      const rows = (parsed.data ?? [])
        .filter((m) => m.supports_tools)
        .map((m) => ({
          id: m.id,
          in_usd_per_m: m.input_cost_per_million_tokens_usd,
          out_usd_per_m: m.output_cost_per_million_tokens_usd,
          ctx: m.context_window_tokens,
          reasoning: m.supports_reasoning,
        }))
        .sort((a, b) => (a.in_usd_per_m ?? 0) + (a.out_usd_per_m ?? 0) - ((b.in_usd_per_m ?? 0) + (b.out_usd_per_m ?? 0)));
      console.log(`Tool-capable models: ${rows.length} of ${(parsed.data ?? []).length}`);
      for (const r of rows) console.log(JSON.stringify(r));
      return;
    }
    console.log('Models payload:', JSON.stringify(parsed, null, 2));
    return;
  }

  const model = args[0] || process.env.EXPLABS_MODEL || 'qwen3.8-27b';
  console.log(`Step 2: Requesting POST ${BASE_URL}/chat/completions with model="${model}" (minimal body: model + messages only)...`);

  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${found.key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'user',
          content: 'Reply in one short sentence confirming the Experiential Labs gateway is working.',
        },
      ],
    }),
  });

  const text = await res.text();
  console.log(`POST /chat/completions HTTP ${res.status}`);
  console.log('Gateway Headers:', JSON.stringify(pickCostHeaders(res.headers), null, 2));
  if (!res.ok) {
    console.error(text);
    process.exit(1);
  }

  const data = JSON.parse(text);
  console.log('Response JSON:', JSON.stringify(data, null, 2));
}

main().catch((err) => {
  console.error('Smoke test error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
