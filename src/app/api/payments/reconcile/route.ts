import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  getPaymentIntentById,
  getPromoFromCatalog,
  getWalletSnapshot,
  requireAuthenticatedUser,
  rpcActivateSachetFromPayment,
} from '@/lib/bouncer/data-adapter';
import { retrievePaymongoCheckoutStatus } from '@/lib/bouncer/paymongo';
import { checkCooldownRateLimit } from '@/lib/bouncer/rate-limit';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const ReconcileSchema = z.object({
  payment_intent_id: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    const body = await req.json();
    const parsed = ReconcileSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError('BAD_REQUEST', 'Invalid payment_intent_id.');
    }

    const rate = checkCooldownRateLimit(`reconcile:${parsed.data.payment_intent_id}`, 5000);
    if (!rate.allowed) {
      throw new TingiApiError(
        'RATE_LIMITED',
        `Please wait ${rate.retryAfterSeconds}s before retrying payment reconciliation.`,
        { retry_after_seconds: rate.retryAfterSeconds },
        true,
      );
    }

    const intent = await getPaymentIntentById(user.id, parsed.data.payment_intent_id);
    if (!intent) {
      throw new TingiApiError('FORBIDDEN', 'Payment intent not found.');
    }

    let creditsGranted = 0;
    if (intent.status === 'PENDING' && intent.provider_session_id) {
      const paymongoKey = process.env.PAYMONGO_SECRET_KEY ?? '';
      if (!isSandboxMode() && paymongoKey && !paymongoKey.includes('dummy_paymongo_secret')) {
        const remote = await retrievePaymongoCheckoutStatus(intent.provider_session_id);
        if (remote.paid && remote.amountCentavos >= intent.amount_centavos) {
          const act = await rpcActivateSachetFromPayment({
            providerEventId: `reconcile:${intent.provider_session_id}`,
            providerSessionId: intent.provider_session_id,
            paidCentavos: remote.amountCentavos,
          });
          creditsGranted = Number(act.credits_granted ?? 0);
        }
      }
    }

    const updatedIntent = await getPaymentIntentById(user.id, intent.id);
    const promo = updatedIntent ? await getPromoFromCatalog(updatedIntent.promo_code) : null;
    const wallet = await getWalletSnapshot(user.id);
    return NextResponse.json({
      status: updatedIntent?.status ?? intent.status,
      promo_code: updatedIntent?.promo_code ?? intent.promo_code,
      agent_code: promo?.agent_code ?? 'accountant',
      credits_granted: creditsGranted || (updatedIntent?.status === 'PAID' ? (promo?.credits_granted ?? 60) : 0),
      wallet,
    });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
