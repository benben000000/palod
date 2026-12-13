import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { checkSlidingWindowLimit, recordSlidingWindowFailure } from '@/lib/bouncer/rate-limit';
import { MAX_DEMO_RUNS, writeDemoRunsCookie } from '@/lib/demo/demo-quota';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'local';
    const limit = checkSlidingWindowLimit(`demo_reset:${ip}`, 25, 15 * 60 * 1000);
    if (!limit.allowed) {
      throw new TingiApiError(
        'RATE_LIMITED',
        `Too many demo resets. Try again in ${limit.retryAfterSeconds}s.`,
      );
    }
    recordSlidingWindowFailure(`demo_reset:${ip}`, 15 * 60 * 1000);

    const res = NextResponse.json({
      ok: true,
      runs_used: 0,
      runs_remaining: MAX_DEMO_RUNS,
      max_runs: MAX_DEMO_RUNS,
    });
    return writeDemoRunsCookie(res, 0);
  } catch (err) {
    return errorJsonResponse(err);
  }
}
