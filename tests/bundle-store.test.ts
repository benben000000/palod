import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_A = '11111111-1111-4111-8111-111111111111';
let currentCookieUid: string | undefined = USER_A;

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'tingi_sandbox_uid' && currentCookieUid ? { value: currentCookieUid } : undefined,
    getAll: () => [],
  }),
}));

import { ALL_PROMO_CODES } from '@/lib/billing/promo-bundles';
import {
  DEFAULT_SANDBOX_EMAIL,
  getPromoFromCatalog,
  getSandboxDb,
  resetSandboxDbForTests,
} from '@/lib/bouncer/data-adapter';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { GET as clientsGet, POST as clientsPost } from '@/app/api/clients/route';
import { POST as checkoutPost } from '@/app/api/payments/checkout/route';
import { POST as reconcilePost } from '@/app/api/payments/reconcile/route';
import { POST as sandboxCompletePost } from '@/app/api/payments/sandbox-complete/route';
import { GET as walletGet } from '@/app/api/wallet/route';
import { runStaticHygieneChecks } from './e2e/static-hygiene';

async function seedProfile(userId: string) {
  const db = await getSandboxDb();
  await ensureAuthUser(db, userId, DEFAULT_SANDBOX_EMAIL);
  await db.query(
    `INSERT INTO public.business_profiles (
      user_id, business_name, tin, industry, tax_regime, pay_frequency, statutory_split_mode,
      brand_voice, target_audience, primary_platform
    ) VALUES ($1::uuid, 'Palod Bundle Test Store', '123-456-789-000', 'ecommerce_seller', 'NON_VAT_8', 'SEMI_MONTHLY', 'HALF_ON_15TH_30TH', 'TAGLISH_FRIENDLY', 'PH Buyers', 'FACEBOOK')
    ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
}

describe('Milestone M7 — Sachet & Multi-Client / Multi-Store / All-Desks Bundle Store', () => {
  beforeEach(async () => {
    currentCookieUid = USER_A;
    resetRateLimitStoreForTests();
    await resetSandboxDbForTests();
    await seedProfile(USER_A);
  });

  it('BND-01: promo_catalog seeds all active promos including 3-Client, 3-Store, Backlog Pro, Legal & All-4-Desks', async () => {
    for (const code of ALL_PROMO_CODES) {
      const row = await getPromoFromCatalog(code);
      expect(row, `Missing promo ${code} in promo_catalog`).toBeTruthy();
      expect(row!.price_centavos).toBeGreaterThan(0);
      expect(row!.credits_granted).toBeGreaterThan(0);
    }

    const p3Client = await getPromoFromCatalog('Bookkeeper3Client399_30d');
    expect(p3Client?.price_centavos).toBe(39900);
    expect(p3Client?.credits_granted).toBe(450);
    expect(p3Client?.validity_hours).toBe(720);

    const p3Store = await getPromoFromCatalog('Seller3Store249_14d');
    expect(p3Store?.price_centavos).toBe(24900);
    expect(p3Store?.credits_granted).toBe(300);
    expect(p3Store?.validity_hours).toBe(336);

    const pAll = await getPromoFromCatalog('NegosyoAllDesks199_7d');
    expect(pAll?.agent_code).toBe('all_desks');
    expect(pAll?.price_centavos).toBe(19900);
    expect(pAll?.credits_granted).toBe(400);
    expect(pAll?.validity_hours).toBe(168);
  });

  it('BND-02: NegosyoAllDesks199_7d atomically splits 100 cr across all 4 desks, extends rollovers & reconciles dynamically', async () => {
    // Seed an active 24h accountant sachet to verify >=168h rollover extension on All-3-Desks
    const co50 = await checkoutPost(
      new NextRequest('http://localhost:3000/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({ promo_code: 'AiAccountant50', return_agent: 'accountant' }),
      }),
    );
    const j50 = (await co50.json()) as { payment_intent_id: string };
    await sandboxCompletePost(
      new NextRequest('http://localhost:3000/api/payments/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: j50.payment_intent_id }),
      }),
    );

    const coAll = await checkoutPost(
      new NextRequest('http://localhost:3000/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({ promo_code: 'NegosyoAllDesks199_7d', return_agent: 'socmed' }),
      }),
    );
    expect(coAll.status).toBe(200);
    const jAll = (await coAll.json()) as {
      payment_intent_id: string;
      checkout_url: string;
      amount_centavos: number;
      credits_granted: number;
    };
    expect(jAll.amount_centavos).toBe(19900);
    expect(jAll.credits_granted).toBe(400);
    expect(jAll.checkout_url).toContain('promo=NegosyoAllDesks199_7d');

    const compAll = await sandboxCompletePost(
      new NextRequest('http://localhost:3000/api/payments/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: jAll.payment_intent_id }),
      }),
    );
    expect(compAll.status).toBe(200);

    // Replay complete is safely idempotent (ALREADY PAID, no duplicate grant)
    const compReplay = await sandboxCompletePost(
      new NextRequest('http://localhost:3000/api/payments/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: jAll.payment_intent_id }),
      }),
    );
    expect(compReplay.status).toBe(200);

    const recRes = await reconcilePost(
      new NextRequest('http://localhost:3000/api/payments/reconcile', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: jAll.payment_intent_id }),
      }),
    );
    expect(recRes.status).toBe(200);
    const recJson = (await recRes.json()) as {
      status: string;
      promo_code: string;
      credits_granted: number;
      wallet: { balances: { accountant: number; socmed: number; payroll: number; legal: number } };
    };
    expect(recJson.status).toBe('PAID');
    expect(recJson.promo_code).toBe('NegosyoAllDesks199_7d');
    expect(recJson.credits_granted).toBe(400);
    expect(recJson.wallet.balances.accountant).toBe(160); // 60 + 100
    expect(recJson.wallet.balances.socmed).toBe(100);
    expect(recJson.wallet.balances.payroll).toBe(100);
    expect(recJson.wallet.balances.legal).toBe(100);

    const db = await getSandboxDb();
    const rolledRes = await db.query<{ expires_at: string }>(
      `SELECT expires_at::text FROM public.user_promos WHERE user_id = $1::uuid AND promo_code = 'AiAccountant50'`,
      [USER_A],
    );
    expect(new Date(rolledRes.rows[0].expires_at).getTime() - Date.now()).toBeGreaterThanOrEqual(
      167 * 3600 * 1000,
    );
  });

  it('BND-03: Bookkeeper3Client399_30d grants 450 credits (reconciled accurately) and batch POST /api/clients creates 3 Client TIN folders at once', async () => {
    const co = await checkoutPost(
      new NextRequest('http://localhost:3000/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({ promo_code: 'Bookkeeper3Client399_30d', return_agent: 'accountant' }),
      }),
    );
    expect(co.status).toBe(200);
    const coJson = (await co.json()) as { payment_intent_id: string };
    await sandboxCompletePost(
      new NextRequest('http://localhost:3000/api/payments/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: coJson.payment_intent_id }),
      }),
    );

    const rec = await reconcilePost(
      new NextRequest('http://localhost:3000/api/payments/reconcile', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: coJson.payment_intent_id }),
      }),
    );
    const recJson = (await rec.json()) as { credits_granted: number };
    expect(recJson.credits_granted).toBe(450);

    const batchRes = await clientsPost(
      new NextRequest('http://localhost:3000/api/clients', {
        method: 'POST',
        body: JSON.stringify({
          clients: [
            { business_name: 'Client 1 Apparel', tax_regime: 'NON_VAT_8' },
            { business_name: 'Client 2 Beauty', tax_regime: 'NON_VAT_8' },
            { business_name: 'Client 3 Coffee', tax_regime: 'VAT_12' },
          ],
        }),
      }),
    );
    expect(batchRes.status).toBe(201);
    const batchJson = (await batchRes.json()) as { clients: Array<{ id: string; business_name: string }> };
    expect(batchJson.clients).toHaveLength(3);

    const listRes = await clientsGet();
    const listJson = (await listRes.json()) as { clients: Array<{ id: string }> };
    expect(listJson.clients).toHaveLength(3);

    const wRes = await walletGet();
    const wJson = (await wRes.json()) as { balances: { accountant: number } };
    expect(wJson.balances.accountant).toBe(450);

    expect(runStaticHygieneChecks(process.cwd())).toEqual([]);
  });
});
