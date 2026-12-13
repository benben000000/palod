import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { rpcActivateSachetFromPayment } from '@/lib/bouncer/data-adapter';
import { verifyPaymongoWebhookSignature } from '@/lib/bouncer/paymongo';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

interface PaymongoWebhookPayload {
  data?: {
    id?: string;
    attributes?: {
      type?: string;
      data?: {
        id?: string;
        attributes?: {
          payments?: Array<{ attributes?: { amount?: number; status?: string } }>;
          payment_intent?: { attributes?: { amount?: number; status?: string } };
        };
      };
    };
  };
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const sigHeader = req.headers.get('paymongo-signature');
    const webhookSecret =
      process.env.PAYMONGO_WEBHOOK_SECRET ||
      (isSandboxMode() ? 'whsk_sandbox_local_secret' : '');

    const mode = (process.env.PAYMONGO_MODE as 'test' | 'live') || 'test';
    const valid = verifyPaymongoWebhookSignature(rawBody, sigHeader, webhookSecret, mode);
    if (!valid) {
      throw new TingiApiError('UNAUTHORIZED', 'Invalid PayMongo webhook signature.');
    }

    const payload = JSON.parse(rawBody) as PaymongoWebhookPayload;
    const eventId = payload.data?.id;
    const eventType = payload.data?.attributes?.type;
    const sessionId = payload.data?.attributes?.data?.id;

    if (!eventId || !eventType) {
      throw new TingiApiError('BAD_REQUEST', 'Malformed webhook payload.');
    }

    if (eventType !== 'checkout_session.payment.paid' || !sessionId) {
      return NextResponse.json({ received: true, ignored: true });
    }

    const attrs = payload.data?.attributes?.data?.attributes;
    const paidCentavos =
      attrs?.payments?.find((p) => p.attributes?.status === 'paid')?.attributes?.amount ??
      attrs?.payment_intent?.attributes?.amount ??
      0;

    await rpcActivateSachetFromPayment({
      providerEventId: eventId,
      providerSessionId: sessionId,
      paidCentavos,
    });

    return NextResponse.json({ received: true });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
