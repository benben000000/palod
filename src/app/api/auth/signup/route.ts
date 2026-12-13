import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkSlidingWindowLimit, recordSlidingWindowFailure } from '@/lib/bouncer/rate-limit';
import { createSupabaseAdminClient, isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const SignupSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z
    .string()
    .min(6, 'Password must be at least 6 characters.')
    .max(128, 'Password must not exceed 128 characters.'),
  full_name: z.string().trim().max(120).optional(),
});

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

export async function POST(req: NextRequest) {
  if (isSandboxMode()) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Use sandbox-login in sandbox mode.' } },
      { status: 404 },
    );
  }

  const ip = getClientIp(req);
  const limit = checkSlidingWindowLimit(`signup:${ip}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: { code: 'RATE_LIMITED', message: `Too many signup attempts. Try again in ${limit.retryAfterSeconds}s.` } },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }
  recordSlidingWindowFailure(`signup:${ip}`, 60 * 60 * 1000);

  const raw = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const parsed = SignupSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message ?? 'Invalid signup details.' } },
      { status: 400 },
    );
  }

  const { email, password, full_name } = parsed.data;
  const admin = createSupabaseAdminClient();

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: full_name ? { full_name } : undefined,
  });

  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: 'Email already registered. Sign in instead.' } },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: { code: 'BAD_REQUEST', message: error.message } },
      { status: 400 },
    );
  }

  return NextResponse.json({ ok: true, user_id: data.user.id }, { status: 201 });
}
