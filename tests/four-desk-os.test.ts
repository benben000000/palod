import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
let currentCookieUid: string | undefined = USER_A;

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'tingi_sandbox_uid' && currentCookieUid ? { value: currentCookieUid } : undefined,
    getAll: () => [],
  }),
}));

import {
  DEFAULT_SANDBOX_EMAIL,
  getPromoFromCatalog,
  getSandboxDb,
  resetSandboxDbForTests,
} from '@/lib/bouncer/data-adapter';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { POST as agentCardPost } from '@/app/api/agents/[agent]/[card]/route';
import { POST as checkoutPost } from '@/app/api/payments/checkout/route';
import { POST as reconcilePost } from '@/app/api/payments/reconcile/route';
import { POST as sandboxCompletePost } from '@/app/api/payments/sandbox-complete/route';
import { GET as rosterGet, POST as rosterPost } from '@/app/api/payroll/roster/route';
import { GET as workspaceGet } from '@/app/api/workspaces/[id]/route';
import { GET as exportGet } from '@/app/api/workspaces/[id]/export/route';
import { PATCH as rowsPatch } from '@/app/api/workspaces/[id]/rows/route';
import { computeBirShieldDeliverables } from '@/lib/engines/bir-shield';
import {
  computeLeaseCompoundExposureCentavos,
  computeLegalShieldDeliverables,
  sanitizeLaborClauseWarnings,
} from '@/lib/engines/legal-shield';
import {
  renderBirShieldFormsPdf,
  renderLegalShieldFormsPdf,
  renderPayrollProFormsPdf,
  renderPresyoBentaFormsPdf,
} from '@/lib/engines/official-forms-pdf';
import { computePayrollProRun } from '@/lib/engines/ph-payroll';
import { computePresyoDeliverables, computeTrueEpCostCentavos } from '@/lib/engines/presyo-costing';
import {
  buildBirShieldSampleItems,
  buildLegalShieldSampleItems,
  buildPayrollProSamplePayload,
  buildPresyoSampleItems,
} from '@/lib/samples/four-desk-samples';
import { addBankingDaysManila } from '@/lib/time';
import { runStaticHygieneChecks } from './e2e/static-hygiene';

async function seedProfile(userId: string, email = DEFAULT_SANDBOX_EMAIL) {
  const db = await getSandboxDb();
  await ensureAuthUser(db, userId, email);
  await db.query(
    `INSERT INTO public.business_profiles (
      user_id, business_name, tin, industry, tax_regime, pay_frequency, statutory_split_mode,
      brand_voice, target_audience, primary_platform, ytd_gross_sales_centavos
    ) VALUES (
      $1::uuid, 'Palod 4-Desk PH Store', '123-456-789-000', 'ecommerce_seller', 'NON_VAT_8',
      'SEMI_MONTHLY', 'HALF_ON_15TH_30TH', 'TAGLISH_FRIENDLY', 'PH MSMEs', 'FACEBOOK', 42000000
    ) ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
}

async function buyPromo(promoCode: string, agent = 'accountant') {
  const co = await checkoutPost(
    new NextRequest('http://localhost:3000/api/payments/checkout', {
      method: 'POST',
      body: JSON.stringify({ promo_code: promoCode, return_agent: agent }),
    }),
  );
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
  return rec.json();
}

describe('Milestone M9 — 4-Desk PH Negosyo OS & Auto-Filled Official Forms', () => {
  beforeEach(async () => {
    currentCookieUid = USER_A;
    resetRateLimitStoreForTests();
    await resetSandboxDbForTests();
    await seedProfile(USER_A);
    await seedProfile(USER_B, 'user-b@palod.test');
  });

  it('ENG-M9-01: Deterministic BIR Shield, Payroll Pro, Legal Shield & Presyo Costing engines compute exact PH statutory figures', () => {
    // 1. BIR Shield
    const bir = computeBirShieldDeliverables({
      businessName: 'Palod 4-Desk PH Store',
      tin: '123-456-789-000',
      taxRegime: 'NON_VAT_8',
      ytdGrossSalesCentavos: 250_000_000, // Micro <= 3M PHP
      periodEnd: '2026-11-30',
      items: buildBirShieldSampleItems('2026-11-30'),
    });
    expect(bir.eopt_taxpayer_tier).toBe('MICRO');
    expect(bir.total_2307_credit_claimed_centavos).toBe(390_000); // 270k + 120k
    expect(bir.cms_cleared_count).toBe(1);
    expect(bir.cms_open_count).toBe(1);
    expect(bir.lgu_bpls_summary.over_assessment_variance_centavos).toBeGreaterThan(0);
    expect(bir.sawt_dat_content).toContain('HSAWT,');
    expect(bir.sawt_dat_content).toContain('DSAWT,');
    expect(bir.sawt_dat_content).toContain('CSAWT,');
    expect(bir.eafs_filenames.tax_credits_2307).toBe('EAFS123456789TCRTY112026-01.pdf');

    // 2. Payroll Pro (2025 SSS MPF, RR 4-2025 De Minimis, PD 851 13th-Month, Final Backpay)
    const paySample = buildPayrollProSamplePayload('2026-11-30');
    const payroll = computePayrollProRun({
      employees: paySample.employees,
      dtrRows: paySample.dtr_rows,
      splitMode: 'HALF_ON_15TH_30TH',
      isSecondCutoff: true,
      includeThirteenthMonth: true,
    });
    expect(payroll.items.length).toBeGreaterThanOrEqual(3);
    expect(payroll.total_deminimis_exempt_centavos).toBeGreaterThan(0);
    expect(payroll.total_sss_mpf_centavos).toBeGreaterThan(0);
    expect(payroll.total_thirteenth_month_centavos).toBeGreaterThan(0);
    expect(payroll.total_final_backpay_centavos).toBeGreaterThan(0);

    // 3. Legal Shield (Nacar 6%, BP 22 5-Banking-Day, KP Form 7 vs 1-SCC, Anti-At-Will, Compound Lease)
    expect(addBankingDaysManila('2026-11-27', 5)).toBe('2026-12-07'); // skips Sat/Sun + Nov 30 Bonifacio Day
    const warnings = sanitizeLaborClauseWarnings('Employee works at-will and employer may terminate without cause anytime.');
    expect(warnings.length).toBeGreaterThan(0);
    const leaseExp = computeLeaseCompoundExposureCentavos({
      monthlyRentCentavos: 3_500_000,
      annualEscalationBps: 800,
      years: 3,
      monthlyCusaCentavos: 450_000,
    });
    expect(leaseExp.cumulativeGrossCentavos).toBeGreaterThan(3_500_000 * 36);
    expect(leaseExp.yearFinalMonthlyCentavos).toBeGreaterThan(3_500_000);

    const legal = computeLegalShieldDeliverables({
      complainantName: 'Palod 4-Desk PH Store',
      referenceDate: '2026-11-30',
      items: buildLegalShieldSampleItems('2026-11-30'),
    });
    expect(legal.small_claims_eligible_count).toBeGreaterThanOrEqual(2);
    expect(legal.barangay_kp_required_count).toBeGreaterThanOrEqual(1);
    expect(legal.bp22_active_count).toBeGreaterThanOrEqual(1);
    expect(legal.dole_high_risk_count).toBeGreaterThanOrEqual(1);
    expect(legal.contract_red_flags_count).toBeGreaterThanOrEqual(1);

    // 4. Presyo Costing (AP->EP Yield, 28% GrabFood, Margin Bleed, RMC 8-2024 Annex "A")
    expect(computeTrueEpCostCentavos(10_000, 50)).toBe(20_000);
    const presyo = computePresyoDeliverables({
      businessName: 'Palod 4-Desk PH Store',
      tin: '123-456-789-000',
      taxRegime: 'NON_VAT_8',
      ytdGrossSalesCentavos: 42_000_000, // <= PHP 500k exempt
      primaryChannel: 'SHOPEE',
      activeMarketplaces: ['Shopee', 'TikTok Shop', 'GrabFood'],
      referenceDate: '2026-11-30',
      items: buildPresyoSampleItems(),
    });
    expect(presyo.margin_bleed_count).toBeGreaterThanOrEqual(1);
    expect(presyo.price_spike_count).toBeGreaterThanOrEqual(1);
    expect(presyo.annex_a_sworn_declaration.exempt_under_500k).toBe(true);
    expect(presyo.items[0].grabfood_srp_centavos).toBeGreaterThan(presyo.items[0].walkin_srp_centavos);
  });

  it('PDF-M9-02: All 4 auto-filled official form PDF generators produce valid non-empty %PDF- documents', async () => {
    const bir = computeBirShieldDeliverables({
      businessName: 'Palod Store',
      tin: '123-456-789-000',
      taxRegime: 'NON_VAT_8',
      ytdGrossSalesCentavos: 250_000_000,
      periodEnd: '2026-11-30',
      items: buildBirShieldSampleItems('2026-11-30'),
    });
    const birPdf = await renderBirShieldFormsPdf({
      businessName: 'Palod Store',
      tin: '123-456-789-000',
      deliverables: bir,
    });
    expect(birPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const paySample = buildPayrollProSamplePayload('2026-11-30');
    const paySummary = computePayrollProRun({
      employees: paySample.employees,
      dtrRows: paySample.dtr_rows,
      splitMode: 'HALF_ON_15TH_30TH',
      isSecondCutoff: true,
      includeThirteenthMonth: true,
    });
    const payPdf = await renderPayrollProFormsPdf({
      businessName: 'Palod Store',
      tin: '123-456-789-000',
      run: {
        id: '00000000-0000-4000-8000-000000000001',
        user_id: USER_A,
        workspace_id: '00000000-0000-4000-8000-000000000002',
        job_id: '00000000-0000-4000-8000-000000000003',
        period_start: '2026-11-16',
        period_end: '2026-11-30',
        cutoff_label: 'Nov 16-30',
        total_gross_centavos: paySummary.total_gross_centavos,
        total_deductions_centavos: 100_000,
        total_net_centavos: paySummary.total_net_payout_centavos,
        payslips_generated_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      items: paySummary.items.map((it, i) => ({
        ...it,
        id: `00000000-0000-4000-8000-00000000010${i}`,
        user_id: USER_A,
        payroll_run_id: '00000000-0000-4000-8000-000000000001',
      })),
      proSummary: paySummary,
    });
    expect(payPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const legal = computeLegalShieldDeliverables({
      complainantName: 'Palod Store',
      referenceDate: '2026-11-30',
      items: buildLegalShieldSampleItems('2026-11-30'),
    });
    const legalPdf = await renderLegalShieldFormsPdf({
      complainantName: 'Palod Store',
      tin: null, // Zero-TIN Anonymous Mode
      deliverables: legal,
    });
    expect(legalPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const presyo = computePresyoDeliverables({
      businessName: 'Palod Store',
      tin: '123-456-789-000',
      taxRegime: 'NON_VAT_8',
      ytdGrossSalesCentavos: 42_000_000,
      items: buildPresyoSampleItems(),
    });
    const presyoPdf = await renderPresyoBentaFormsPdf({ deliverables: presyo });
    expect(presyoPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('API-M9-03: 4-Desk execution, roster save, 0-credit inline edit, formula sanitization, RLS tenant isolation & post-expiry Law 3', async () => {
    const pLegal = await getPromoFromCatalog('AiLegal50');
    expect(pLegal?.agent_code).toBe('legal');
    expect(pLegal?.credits_granted).toBe(60);

    // Load NegosyoAllDesks199_7d -> 100 cr across all 4 desks
    const recAll = (await buyPromo('NegosyoAllDesks199_7d')) as {
      wallet: { balances: { accountant: number; socmed: number; payroll: number; legal: number } };
    };
    expect(recAll.wallet.balances.accountant).toBe(100);
    expect(recAll.wallet.balances.socmed).toBe(100);
    expect(recAll.wallet.balances.payroll).toBe(100);
    expect(recAll.wallet.balances.legal).toBe(100);

    // 1. Run Desk 1 (BIR Shield)
    const r1 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bir-shield', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'm9-bir-1' },
        body: JSON.stringify({ use_sample: true }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bir-shield' }) },
    );
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { workspace_id: string };

    const datRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${j1.workspace_id}/export?format=sawt_dat`),
      { params: Promise.resolve({ id: j1.workspace_id }) },
    );
    expect(datRes.status).toBe(200);
    expect(await datRes.text()).toContain('HSAWT,');

    // 2. Run Desk 2 (Payroll Pro) + Roster Persistence
    const r2 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/payroll/run-payroll-pro', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'm9-pay-1' },
        body: JSON.stringify({ use_sample: true, include_thirteenth_month: true }),
      }),
      { params: Promise.resolve({ agent: 'payroll', card: 'run-payroll-pro' }) },
    );
    expect(r2.status).toBe(200);
    const rosterList = await (await rosterGet()).json() as { employees: Array<{ employee_name: string }> };
    expect(rosterList.employees.length).toBeGreaterThanOrEqual(3);
    const rosterUp = await rosterPost(
      new NextRequest('http://localhost:3000/api/payroll/roster', {
        method: 'POST',
        body: JSON.stringify({
          employees: [{ employee_name: 'Nena Solo', pay_type: 'DAILY', base_rate_centavos: 64500, is_minimum_wage_earner: true }],
        }),
      }),
    );
    expect(rosterUp.status).toBe(200);

    // 3. Run Desk 3 (Legal Shield w/ Zero-TIN + Formula-Injection Payload Test)
    const r3 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/legal/run-legal-shield', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'm9-legal-1' },
        body: JSON.stringify({
          use_sample: true,
          zero_tin_mode: true,
          items: [
            {
              workflow_mode: 'SINGIL_COLLECTION',
              counterparty_name: '=CMD|\' /C calc\'!A0',
              principal_centavos: 5_000_000,
              clause_or_charge_summary: 'Formula injection resilience test.',
            },
          ],
        }),
      }),
      { params: Promise.resolve({ agent: 'legal', card: 'run-legal-shield' }) },
    );
    expect(r3.status).toBe(200);
    const j3 = (await r3.json()) as {
      workspace_id: string;
      summary: { rows: Array<{ id: string }> };
    };
    const legalRowId = j3.summary.rows[0].id;

    // CSV Export neutralizes formula payload
    const csvRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${j3.workspace_id}/export?format=csv`),
      { params: Promise.resolve({ id: j3.workspace_id }) },
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("'=CMD|");

    // 4. Run Desk 4 (Presyo & Benta)
    const r4 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/socmed/run-presyo-benta', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'm9-presyo-1' },
        body: JSON.stringify({ use_sample: true, primary_channel: 'GRABFOOD' }),
      }),
      { params: Promise.resolve({ agent: 'socmed', card: 'run-presyo-benta' }) },
    );
    expect(r4.status).toBe(200);
    const j4 = (await r4.json()) as { workspace_id: string };
    const presyoPdfRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${j4.workspace_id}/export?format=pdf`),
      { params: Promise.resolve({ id: j4.workspace_id }) },
    );
    expect(presyoPdfRes.status).toBe(200);

    // 5. RLS Tenant Isolation: USER_B cannot read or patch USER_A's Legal workspace
    currentCookieUid = USER_B;
    const stealGet = await workspaceGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${j3.workspace_id}`),
      { params: Promise.resolve({ id: j3.workspace_id }) },
    );
    expect(stealGet.status).toBe(403);
    const stealPatch = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${j3.workspace_id}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'legal_shield_items',
          row_id: legalRowId,
          patch: { principal_centavos: 1_000_000 },
        }),
      }),
      { params: Promise.resolve({ id: j3.workspace_id }) },
    );
    expect(stealPatch.status).toBe(403);

    // 6. Post-Expiry Law 3: Expire all promos for USER_A -> New AI run blocked (403 PROMO_EXPIRED), 0-credit Edit & PDF Export succeed (200)
    currentCookieUid = USER_A;
    const db = await getSandboxDb();
    await db.query(
      `UPDATE public.user_promos SET expires_at = NOW() - INTERVAL '1 hour' WHERE user_id = $1::uuid`,
      [USER_A],
    );

    const blockedRun = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/legal/run-legal-shield', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'm9-legal-expired' },
        body: JSON.stringify({ use_sample: true }),
      }),
      { params: Promise.resolve({ agent: 'legal', card: 'run-legal-shield' }) },
    );
    expect(blockedRun.status).toBe(403);
    const blockedJson = (await blockedRun.json()) as { error: { code: string } };
    expect(blockedJson.error.code).toBe('PROMO_EXPIRED');

    const freeEditAfterExpiry = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${j3.workspace_id}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'legal_shield_items',
          row_id: legalRowId,
          patch: { counterparty_name: 'Edited After Expiry' },
        }),
      }),
      { params: Promise.resolve({ id: j3.workspace_id }) },
    );
    expect(freeEditAfterExpiry.status).toBe(200);

    const freePdfAfterExpiry = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${j3.workspace_id}/export?format=pdf`),
      { params: Promise.resolve({ id: j3.workspace_id }) },
    );
    expect(freePdfAfterExpiry.status).toBe(200);
    const pdfHead = Buffer.from(await freePdfAfterExpiry.arrayBuffer()).subarray(0, 5).toString('ascii');
    expect(pdfHead).toBe('%PDF-');

    // 7. Zero Static-Hygiene UI violations across src/
    expect(runStaticHygieneChecks(process.cwd())).toEqual([]);
  });
});
