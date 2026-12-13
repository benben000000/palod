import fs from 'node:fs';
import path from 'node:path';

function loadKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  const p = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(p)) return null;
  for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('GEMINI_API_KEY=')) {
      return line.slice('GEMINI_API_KEY='.length).trim().replace(/^["']|["']$/g, '') || null;
    }
  }
  return null;
}

const key = loadKey();
if (!key) {
  console.error('GEMINI_API_KEY not found.');
  process.exit(1);
}
const model = process.argv[2] || process.env.GEMINI_MODEL_FAST || 'gemini-2.5-flash';
console.log(`Key loaded (length=${key.length}, redacted). Calling model=${model} ...`);

const res = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
  {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: 'Reply in one short sentence: is the Gemini API working?' }] }],
    }),
  },
);
const text = await res.text();
console.log(`HTTP ${res.status}`);
if (!res.ok) {
  console.error(text.replace(key, '[REDACTED]'));
  process.exit(1);
}
const data = JSON.parse(text);
console.log('Reply:', data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '(none)');
console.log('Usage:', JSON.stringify(data.usageMetadata ?? null));
