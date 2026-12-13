import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  type AgentCode,
  getSandboxDb,
  getWalletSnapshot,
  requireAuthenticatedUser,
  rpcSweepExpiredReservations,
} from '@/lib/bouncer/data-adapter';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireAuthenticatedUser();
    await rpcSweepExpiredReservations(user.id, 180);
    const wallet = await getWalletSnapshot(user.id);
    return NextResponse.json({ ...wallet, sandbox_mode: isSandboxMode() });
  } catch (err) {
    return errorJsonResponse(err);
  }
}

/**
 * Sandbox-only test helper to fast-forward expiry for Playwright E2E post-expiry verification.
 * Strictly returns 404 in live/production mode.
 */
export async function POST(req: NextRequest) {
  try {
    if (!isSandboxMode()) {
      return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Not available' } }, { status: 404 });
    }
    const user = await requireAuthenticatedUser();
    const body = (await req.json()) as {
      action?: 'expire_now' | 'set_low_time' | 'add_1h';
      agent_code?: AgentCode;
    };
    if (!body.agent_code || !['expire_now', 'set_low_time', 'add_1h'].includes(body.action ?? '')) {
      throw new TingiApiError('BAD_REQUEST', 'Invalid sandbox wallet action');
    }
    const db = await getSandboxDb();
    if (body.action === 'expire_now') {
      await db.query(
        `UPDATE public.user_promos
         SET expires_at = NOW() - INTERVAL '1 minute'
         WHERE user_id = $1::uuid AND agent_code = $2`,
        [user.id, body.agent_code],
      );
    } else if (body.action === 'set_low_time') {
      await db.query(
        `UPDATE public.user_promos
         SET expires_at = NOW() + INTERVAL '45 minutes'
         WHERE user_id = $1::uuid AND agent_code = $2 AND credits_remaining > 0`,
        [user.id, body.agent_code],
      );
    } else if (body.action === 'add_1h') {
      await db.query(
        `UPDATE public.user_promos
         SET expires_at = GREATEST(expires_at, NOW()) + INTERVAL '1 hour'
         WHERE user_id = $1::uuid AND agent_code = $2 AND credits_remaining > 0`,
        [user.id, body.agent_code],
      );
    }
    const wallet = await getWalletSnapshot(user.id);
    return NextResponse.json({ ...wallet, sandbox_mode: true });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
