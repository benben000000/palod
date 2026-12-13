import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSandboxMode } from '@/lib/supabase/admin';
import {
  DEFAULT_SANDBOX_EMAIL,
  DEFAULT_SANDBOX_USER_ID,
  SANDBOX_COOKIE_NAME,
  getSandboxDb,
} from '@/lib/bouncer/data-adapter';
import {
  checkSlidingWindowLimit,
  clearSlidingWindowKey,
  recordSlidingWindowFailure,
} from '@/lib/bouncer/rate-limit';
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';

export const runtime = 'nodejs';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

const AuthSchema = z.object({
  mode: z.enum(['signup', 'signin', 'demo']).optional(),
  user_id: z.string().uuid().optional(),
  email: z.string().trim().email().optional(),
  password: z.string().max(128, 'Password must not exceed 128 characters.').optional(),
  full_name: z.string().trim().max(120).optional(),
});

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'local';
  }
  return req.headers.get('x-real-ip')?.trim() || 'local';
}

export async function POST(req: NextRequest) {
  if (!isSandboxMode()) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Not available outside sandbox mode.' } },
      { status: 404 },
    );
  }

  const raw = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const parsed = AuthSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message ?? 'Enter a valid email address.' } },
      { status: 400 },
    );
  }

  const { mode, user_id, email, password, full_name } = parsed.data;
  const db = await getSandboxDb();

  let uid: string;
  let userEmail: string;

  if (mode === 'signup') {
    if (!email || !password || password.length < 6) {
      return NextResponse.json(
        { error: { code: 'BAD_REQUEST', message: 'Email and password (min 6 characters) are required.' } },
        { status: 400 },
      );
    }

    const existing = await db.query<{ id: string; password_hash: string | null }>(
      `SELECT id, password_hash FROM auth.users WHERE LOWER(email) = LOWER($1)`,
      [email],
    );

    if (existing.rows[0]?.password_hash) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: 'Email already registered. Sign in instead.' } },
        { status: 409 },
      );
    }

    const pwHash = hashPassword(password);
    if (existing.rows[0]) {
      uid = existing.rows[0].id;
      await db.query(
        `UPDATE auth.users SET password_hash = $1, full_name = COALESCE($2, full_name) WHERE id = $3::uuid`,
        [pwHash, full_name || null, uid],
      );
    } else {
      uid = crypto.randomUUID();
      await db.query(
        `INSERT INTO auth.users (id, email, password_hash, full_name) VALUES ($1::uuid, $2, $3, $4)`,
        [uid, email.toLowerCase(), pwHash, full_name || null],
      );
    }
    userEmail = email.toLowerCase();
  } else if (mode === 'signin') {
    if (!email || !password) {
      return NextResponse.json(
        { error: { code: 'BAD_REQUEST', message: 'Email and password are required.' } },
        { status: 400 },
      );
    }

    const rateKey = `signin:${getClientIp(req)}:${email.toLowerCase()}`;
    const limit = checkSlidingWindowLimit(rateKey, 5, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many failed sign-in attempts. Please wait a minute and try again.',
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(limit.retryAfterSeconds) },
        },
      );
    }

    const found = await db.query<{ id: string; email: string; password_hash: string | null }>(
      `SELECT id, email, password_hash FROM auth.users WHERE LOWER(email) = LOWER($1)`,
      [email],
    );
    const userRow = found.rows[0];
    if (!userRow || !userRow.password_hash || !verifyPassword(password, userRow.password_hash)) {
      recordSlidingWindowFailure(rateKey, 60_000);
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Invalid email or password.' } },
        { status: 401 },
      );
    }
    clearSlidingWindowKey(rateKey);
    uid = userRow.id;
    userEmail = userRow.email;
  } else {
    uid = user_id || DEFAULT_SANDBOX_USER_ID;
    userEmail = email || DEFAULT_SANDBOX_EMAIL;
    await ensureAuthUser(db, uid, userEmail);
  }

  const profRes = await db.query<{ user_id: string }>(
    `SELECT user_id FROM public.business_profiles WHERE user_id = $1::uuid`,
    [uid],
  );
  const hasProfile = profRes.rows.length > 0;

  const res = NextResponse.json(
    { ok: true, user_id: uid, email: userEmail, has_profile: hasProfile },
    {
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
      },
    },
  );
  res.cookies.set(SANDBOX_COOKIE_NAME, uid, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

export async function DELETE(req: NextRequest) {
  const res = NextResponse.json(
    { ok: true, signed_out: true },
    {
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
        Expires: '0',
      },
    },
  );
  res.cookies.set(SANDBOX_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
  return res;
}
