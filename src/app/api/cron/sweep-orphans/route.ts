import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { rpcSweepExpiredReservations } from '@/lib/bouncer/data-adapter';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET || '';
    const auth = req.headers.get('authorization') || '';
    const expected = `Bearer ${secret}`;
    const a = Buffer.from(auth);
    const b = Buffer.from(expected);
    if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new TingiApiError('UNAUTHORIZED', 'Invalid cron authorization token.');
    }

    const threshold = Number(process.env.ORPHAN_SWEEP_THRESHOLD_SECONDS ?? '180');
    const swept = await rpcSweepExpiredReservations(null, Number.isFinite(threshold) ? threshold : 180);
    return NextResponse.json(swept);
  } catch (err) {
    return errorJsonResponse(err);
  }
}
