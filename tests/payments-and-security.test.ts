import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
let currentCookieUid: string | undefined = USER_A;

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'tingi_sandbox_uid' && currentCookieUid ? { value: currentCookieUid } : undefined),
    getAll: () => [],
  }),
}));

import {
  DEFAULT_SANDBOX_EMAIL,
  getSandboxDb,
  getSandboxStorageDir,
  resetSandboxDbForTests,
} from '@/lib/bouncer/data-adapter';
import { signPaymongoWebhookPayload } from '@/lib/bouncer/paymongo';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { POST as checkoutPost } from '@/app/api/payments/checkout/route';
import { POST as webhookPost } from '@/app/api/payments/webhook/paymongo/route';
import { POST as reconcilePost } from '@/app/api/payments/reconcile/route';
import { POST as sweepCronPost } from '@/app/api/cron/sweep-orphans/route';
import { POST as signUploadPost } from '@/app/api/uploads/sign/route';
import { GET as exportGet } from '@/app/api/workspaces/[id]/export/route';
import { POST as agentCardPost } from '@/app/api/agents/[agent]/[card]/route';

describe('Tier 3 & Tier 4 — PayMongo Webhooks, Rate Limits, Cron & Security Negative Checks', () => {
  beforeEach(async () => {
    process.env.TINGI_SANDBOX_MODE = 'true';
    process.env.PAYMONGO_WEBHOOK_SECRET = 'whsk_test_secret_123';
    process.env.CRON_SECRET = 'cron_secret_test_abc';
    currentCookieUid = USER_A;
    resetRateLimitStoreForTests();
    await resetSandboxDbForTests();

    const db = await getSandboxDb();
    await ensureAuthUser(db, USER_A, DEFAULT_SANDBOX_EMAIL);
    await ensureAuthUser(db, USER_B, 'userb@tingi.test');
    await db.query(
      `INSERT INTO public.business_profiles (user_id, business_name, tax_regime)
       VALUES ($1::uuid, 'Bea Sari-Sari Store', 'VAT_12')`,
      [USER_A],
    );
  });

  it('PAY-01, PAY-02, PAY-03 & SEC-01..03: Checkout ignores client price; valid HMAC activates once across 3 replays; invalid HMAC returns 401', async () => {
    const checkoutReq = new NextRequest('http://localhost:3000/api/payments/checkout', {
      method: 'POST',
      body: JSON.stringify({ promo_code: 'AiAccountant50', price_centavos: 100, credits: 9999 }),
    });
    const checkoutRes = await checkoutPost(checkoutReq);
    expect(checkoutRes.status).toBe(200);
    const checkoutJson = (await checkoutRes.json()) as {
      payment_intent_id: string;
      amount_centavos: number;
      credits_granted: number;
    };
    expect(checkoutJson.amount_centavos).toBe(5000);
    expect(checkoutJson.credits_granted).toBe(60);

    const db = await getSandboxDb();
    const intentRow = await db.query<{ provider_session_id: string }>(
      `SELECT provider_session_id FROM public.payment_intents WHERE id = $1::uuid`,
      [checkoutJson.payment_intent_id],
    );
    const sessionId = intentRow.rows[0].provider_session_id;

    const payload = JSON.stringify({
      data: {
        id: 'evt_paymongo_1',
        attributes: {
          type: 'checkout_session.payment.paid',
          data: {
            id: sessionId,
            attributes: { payments: [{ attributes: { status: 'paid', amount: 5000 } }] },
          },
        },
      },
    });

    // Forged signature -> 401
    const badRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/payments/webhook/paymongo', {
        method: 'POST',
        headers: { 'paymongo-signature': 't=9999999999,te=deadbeef' },
        body: payload,
      }),
    );
    expect(badRes.status).toBe(401);

    // Expired timestamp (>300s) -> 401
    const oldTs = Math.floor(Date.now() / 1000) - 400;
    const oldSig = signPaymongoWebhookPayload(payload, 'whsk_test_secret_123', 'test', oldTs);
    const expiredRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/payments/webhook/paymongo', {
        method: 'POST',
        headers: { 'paymongo-signature': oldSig },
        body: payload,
      }),
    );
    expect(expiredRes.status).toBe(401);

    // Valid signature delivered 3 times -> grants 60 credits exactly ONCE
    const validSig = signPaymongoWebhookPayload(payload, 'whsk_test_secret_123', 'test');
    for (let i = 0; i < 3; i++) {
      const okRes = await webhookPost(
        new NextRequest('http://localhost:3000/api/payments/webhook/paymongo', {
          method: 'POST',
          headers: { 'paymongo-signature': validSig },
          body: payload,
        }),
      );
      expect(okRes.status).toBe(200);
    }

    const buckets = await db.query<{ credits_remaining: number }>(
      `SELECT credits_remaining FROM public.user_promos WHERE user_id = $1::uuid`,
      [USER_A],
    );
    expect(buckets.rows).toHaveLength(1);
    expect(buckets.rows[0].credits_remaining).toBe(60);
  });

  it('PAY-05: /api/payments/reconcile enforces 1 req / 5s cooldown (429 RATE_LIMITED)', async () => {
    const checkoutRes = await checkoutPost(
      new NextRequest('http://localhost:3000/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({ promo_code: 'AiAccountant50' }),
      }),
    );
    const { payment_intent_id } = (await checkoutRes.json()) as { payment_intent_id: string };

    const r1 = await reconcilePost(
      new NextRequest('http://localhost:3000/api/payments/reconcile', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id }),
      }),
    );
    expect(r1.status).toBe(200);

    const r2 = await reconcilePost(
      new NextRequest('http://localhost:3000/api/payments/reconcile', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id }),
      }),
    );
    expect(r2.status).toBe(429);
  });

  it('SEC-05, SEC-06, SEC-07, SEC-08 & SEC-09: Rejects unauthorized cron, spoofed magic bytes, >15 PDF pages, IDOR export, and sanitizes CSV formulas', async () => {
    // SEC-09: Cron auth check
    const badCron = await sweepCronPost(
      new NextRequest('http://localhost:3000/api/cron/sweep-orphans', { method: 'POST' }),
    );
    expect(badCron.status).toBe(401);

    const okCron = await sweepCronPost(
      new NextRequest('http://localhost:3000/api/cron/sweep-orphans', {
        method: 'POST',
        headers: { authorization: 'Bearer cron_secret_test_abc' },
      }),
    );
    expect(okCron.status).toBe(200);

    // SEC-07: >15 PDF pages blocked pre-reservation
    const overPages = await signUploadPost(
      new NextRequest('http://localhost:3000/api/uploads/sign', {
        method: 'POST',
        body: JSON.stringify({
          agent_code: 'accountant',
          files: [{ filename: 'big.pdf', mime_type: 'application/pdf', byte_size: 1000, page_count: 16, sha256: 'a'.repeat(64) }],
        }),
      }),
    );
    expect(overPages.status).toBe(413);

    // SEC-06: .exe bytes renamed receipt.jpg rejected with 415 before credit deduction
    const signOk = await signUploadPost(
      new NextRequest('http://localhost:3000/api/uploads/sign', {
        method: 'POST',
        body: JSON.stringify({
          agent_code: 'accountant',
          files: [{ filename: 'receipt.jpg', mime_type: 'image/jpeg', byte_size: 100, page_count: 1, sha256: 'b'.repeat(64) }],
        }),
      }),
    );
    const signJson = (await signOk.json()) as {
      workspace_id: string;
      uploads: Array<{ artifact_id: string; storage_path: string }>;
    };
    const fakeExePath = path.join(getSandboxStorageDir(), signJson.uploads[0].storage_path);
    fs.mkdirSync(path.dirname(fakeExePath), { recursive: true });
    fs.writeFileSync(fakeExePath, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03])); // MZ executable header

    const spoofRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/scan-receipts', {
        method: 'POST',
        headers: { 'idempotency-key': 'spoof-test-key-001' },
        body: JSON.stringify({
          workspace_id: signJson.workspace_id,
          artifact_ids: [signJson.uploads[0].artifact_id],
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'scan-receipts' }) },
    );
    expect(spoofRes.status).toBe(415);

    // SEC-08: CSV formula injection neutralized on export
    const db = await getSandboxDb();
    await db.query(
      `INSERT INTO public.receipt_rows (user_id, workspace_id, merchant_name, transaction_date, bir_category, vat_classification, gross_centavos)
       VALUES ($1::uuid, $2::uuid, '=HYPERLINK("http://evil.com")', '2026-11-30', 'SUPPLIES', 'VATABLE', 10000)`,
      [USER_A, signJson.workspace_id],
    );
    const csvRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${signJson.workspace_id}/export?format=csv`),
      { params: Promise.resolve({ id: signJson.workspace_id }) },
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain(`"'=HYPERLINK(""http://evil.com"")"`);

    // SEC-05: Cross-user IDOR blocked (403)
    currentCookieUid = USER_B;
    const idorRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${signJson.workspace_id}/export?format=csv`),
      { params: Promise.resolve({ id: signJson.workspace_id }) },
    );
    expect(idorRes.status).toBe(403);
  });
});
