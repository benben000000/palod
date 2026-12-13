import 'server-only';
import crypto from 'node:crypto';

export function verifyPaymongoWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  mode: 'test' | 'live' = (process.env.PAYMONGO_MODE as 'test' | 'live') || 'test',
  nowEpochSeconds = Math.floor(Date.now() / 1000),
  maxSkewSeconds = 300,
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((segment) => {
      const idx = segment.indexOf('=');
      if (idx === -1) return [segment.trim(), ''];
      return [segment.slice(0, idx).trim(), segment.slice(idx + 1).trim()];
    }),
  );

  const ts = Number(parts['t']);
  const sigHex = mode === 'live' ? parts['li'] : parts['te'];
  if (!Number.isFinite(ts) || !sigHex) return false;
  if (Math.abs(nowEpochSeconds - ts) > maxSkewSeconds) return false;

  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest('hex');

  const a = Buffer.from(sigHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signPaymongoWebhookPayload(
  rawBody: string,
  webhookSecret: string,
  mode: 'test' | 'live' = 'test',
  ts = Math.floor(Date.now() / 1000),
): string {
  const sig = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest('hex');
  return mode === 'live' ? `t=${ts},li=${sig}` : `t=${ts},te=${sig}`;
}

export async function createPaymongoCheckoutSession(params: {
  amountCentavos: number;
  description: string;
  promoCode: string;
  userId: string;
  paymentIntentId: string;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ sessionId: string; checkoutUrl: string }> {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey || secretKey.includes('dummy_paymongo_secret')) {
    throw new Error('PAYMONGO_SECRET_KEY_NOT_CONFIGURED');
  }

  const auth = Buffer.from(`${secretKey}:`).toString('base64');
  const res = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      data: {
        attributes: {
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
          description: params.description,
          payment_method_types: ['qrph', 'gcash', 'paymaya'],
          line_items: [
            {
              currency: 'PHP',
              amount: params.amountCentavos,
              name: params.promoCode,
              quantity: 1,
            },
          ],
          success_url: params.successUrl,
          cancel_url: params.cancelUrl,
          metadata: {
            user_id: params.userId,
            promo_code: params.promoCode,
            payment_intent_id: params.paymentIntentId,
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PayMongo Checkout error (${res.status}): ${text}`);
  }
  const json = (await res.json()) as {
    data: { id: string; attributes: { checkout_url: string } };
  };
  return {
    sessionId: json.data.id,
    checkoutUrl: json.data.attributes.checkout_url,
  };
}

export async function retrievePaymongoCheckoutStatus(
  sessionId: string,
): Promise<{ paid: boolean; amountCentavos: number }> {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey || secretKey.includes('dummy_paymongo_secret')) {
    throw new Error('PAYMONGO_SECRET_KEY_NOT_CONFIGURED');
  }
  const auth = Buffer.from(`${secretKey}:`).toString('base64');
  const res = await fetch(`https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!res.ok) {
    throw new Error(`PayMongo Retrieve error (${res.status})`);
  }
  const json = (await res.json()) as {
    data: {
      attributes: {
        payment_intent?: { attributes?: { status?: string; amount?: number } };
        payments?: Array<{ attributes?: { status?: string; amount?: number } }>;
      };
    };
  };
  const paidPayment = json.data.attributes.payments?.find((p) => p.attributes?.status === 'paid');
  const piStatus = json.data.attributes.payment_intent?.attributes?.status;
  return {
    paid: Boolean(paidPayment) || piStatus === 'succeeded',
    amountCentavos: paidPayment?.attributes?.amount ?? json.data.attributes.payment_intent?.attributes?.amount ?? 0,
  };
}
