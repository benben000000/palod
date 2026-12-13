import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import {
  ALL_PROMO_CODES,
  attachSessionIdToIntent,
  createPaymentIntent,
  getPromoFromCatalog,
  requireAuthenticatedUser,
  requireBusinessProfile,
} from '@/lib/bouncer/data-adapter';
import { createPaymongoCheckoutSession } from '@/lib/bouncer/paymongo';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const CheckoutSchema = z.object({
  promo_code: z.enum(ALL_PROMO_CODES),
  return_workspace_id: z.string().uuid().optional(),
  return_agent: z.enum(['accountant', 'socmed', 'payroll', 'legal']).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    await requireBusinessProfile(user.id);
    const body = await req.json();
    const parsed = CheckoutSchema.safeParse(body);
    if (!parsed.success) {
      throw new TingiApiError('BAD_REQUEST', 'Invalid promo code selected.');
    }

    // Server-side authoritative catalog lookup — client price/credits are strictly ignored
    const promo = await getPromoFromCatalog(parsed.data.promo_code);
    if (!promo) {
      throw new TingiApiError('BAD_REQUEST', 'Promo is unavailable.');
    }

    const intentId = await createPaymentIntent({
      userId: user.id,
      promoCode: promo.promo_code,
      amountCentavos: promo.price_centavos,
    });

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
    const resolvedReturnAgent =
      parsed.data.return_agent ?? (promo.agent_code === 'all_desks' ? 'accountant' : promo.agent_code);
    const returnQuery = new URLSearchParams({
      intent: intentId,
      agent: resolvedReturnAgent,
      ...(parsed.data.return_workspace_id ? { ws: parsed.data.return_workspace_id } : {}),
    }).toString();

    const paymongoKey = process.env.PAYMONGO_SECRET_KEY ?? '';
    const useSandboxCheckout = isSandboxMode() || !paymongoKey || paymongoKey.includes('dummy_paymongo_secret');

    if (useSandboxCheckout) {
      const sessionId = `cs_sandbox_${crypto.randomUUID().replace(/-/g, '')}`;
      await attachSessionIdToIntent(intentId, sessionId);
      const checkoutUrl = `/sandbox-checkout?${returnQuery}&session_id=${sessionId}&promo=${promo.promo_code}&amount=${promo.price_centavos}&credits=${promo.credits_granted}&hours=${promo.validity_hours}`;
      return NextResponse.json({
        payment_intent_id: intentId,
        checkout_url: checkoutUrl,
        amount_centavos: promo.price_centavos,
        credits_granted: promo.credits_granted,
        validity_hours: promo.validity_hours,
      });
    }

    const session = await createPaymongoCheckoutSession({
      amountCentavos: promo.price_centavos,
      description: promo.display_name,
      promoCode: promo.promo_code,
      userId: user.id,
      paymentIntentId: intentId,
      successUrl: `${appUrl}/wallet?${returnQuery}`,
      cancelUrl: `${appUrl}/wallet?cancelled=1&agent=${resolvedReturnAgent}`,
    });
    await attachSessionIdToIntent(intentId, session.sessionId);

    return NextResponse.json({
      payment_intent_id: intentId,
      checkout_url: session.checkoutUrl,
      amount_centavos: promo.price_centavos,
      credits_granted: promo.credits_granted,
    });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
