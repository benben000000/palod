import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  getPaymentIntentById,
  requireAuthenticatedUser,
  rpcActivateSachetFromPayment,
} from '@/lib/bouncer/data-adapter';
import { signPaymongoWebhookPayload, verifyPaymongoWebhookSignature } from '@/lib/bouncer/paymongo';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const SandboxCompleteSchema = z.object({
  payment_intent_id: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  try {
    const paymongoKey = process.env.PAYMONGO_SECRET_KEY ?? '';
    const allowDemoPay =
      isSandboxMode() ||
      (process.env.PAYMONGO_MODE !== 'live' &&
        (!paymongoKey || paymongoKey.includes('dummy_paymongo_secret')));
    if (!allowDemoPay) {
      return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Not available' } }, { status: 404 });
    }
    const user = await requireAuthenticatedUser();
    const body = await req.json();
    const parsed = SandboxCompleteSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError('BAD_REQUEST', 'Invalid payment_intent_id.');
    }

    const intent = await getPaymentIntentById(user.id, parsed.data.payment_intent_id);
    if (!intent || !intent.provider_session_id) {
      throw new TingiApiError('FORBIDDEN', 'Payment intent not found.');
    }

    // Generate & verify a real HMAC-signed PayMongo event payload so sandbox exercises the exact webhook security path
    const eventId = `evt_sandbox_${crypto.randomUUID().replace(/-/g, '')}`;
    const rawPayload = JSON.stringify({
      data: {
        id: eventId,
        attributes: {
          type: 'checkout_session.payment.paid',
          data: {
            id: intent.provider_session_id,
            attributes: {
              payments: [{ attributes: { status: 'paid', amount: intent.amount_centavos } }],
            },
          },
        },
      },
    });
    const secret = process.env.PAYMONGO_WEBHOOK_SECRET || 'whsk_sandbox_local_secret';
    const sig = signPaymongoWebhookPayload(rawPayload, secret, 'test');
    if (!verifyPaymongoWebhookSignature(rawPayload, sig, secret, 'test')) {
      throw new TingiApiError('UNAUTHORIZED', 'Sandbox webhook self-verification failed.');
    }

    const result = await rpcActivateSachetFromPayment({
      providerEventId: eventId,
      providerSessionId: intent.provider_session_id,
      paidCentavos: intent.amount_centavos,
    });

    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
