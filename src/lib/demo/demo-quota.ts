import 'server-only';
import crypto from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';

export const DEMO_COOKIE_NAME = 'tingi_demo_quota';
export const MAX_DEMO_RUNS = 3;
export const MAX_DEMO_FILES = 2;
export const MAX_DEMO_PDF_PAGES = 3;
export const MAX_DEMO_TOTAL_BYTES = 3_500_000;

interface DemoQuotaPayload {
  runs_used: number;
  iat: number;
}

function getDemoSigningSecret(): string {
  return (
    process.env.CRON_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'tingi-local-demo-hmac-secret-dev-only'
  );
}

function signPayload(b64: string): string {
  return crypto
    .createHmac('sha256', getDemoSigningSecret())
    .update(b64)
    .digest('base64url');
}

export function readDemoRunsUsed(req: NextRequest): number {
  const raw = req.cookies.get(DEMO_COOKIE_NAME)?.value;
  if (!raw || !raw.includes('.')) return 0;
  const [b64, sig] = raw.split('.');
  if (!b64 || !sig) return 0;

  const expected = signPayload(b64);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return 0;
  }

  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as DemoQuotaPayload;
    if (typeof parsed.runs_used !== 'number' || !Number.isFinite(parsed.runs_used)) return 0;
    return Math.max(0, Math.min(MAX_DEMO_RUNS + 10, Math.trunc(parsed.runs_used)));
  } catch {
    return 0;
  }
}

export function writeDemoRunsCookie(res: NextResponse, runsUsed: number): NextResponse {
  const payload: DemoQuotaPayload = {
    runs_used: Math.max(0, Math.trunc(runsUsed)),
    iat: Date.now(),
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(b64);
  res.cookies.set(DEMO_COOKIE_NAME, `${b64}.${sig}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24, // 24 hours
  });
  return res;
}
