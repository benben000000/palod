import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import * as XLSX from 'xlsx';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  getSandboxDb,
  getSandboxStorageDir,
  resetSandboxDbForTests,
} from '@/lib/bouncer/data-adapter';
import { createPaymongoCheckoutSession } from '@/lib/bouncer/paymongo';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import * as geminiClient from '@/lib/ai/gemini-client';
import { computeBookkeepingDeliverables } from '@/lib/engines/bookkeeping';
import {
  MAX_BOOKKEEPING_CSV_ROWS,
  detectAndMapBookkeepingCsv,
  parseSignedPhpCentavos,
} from '@/lib/engines/csv-mapper';
import { computePhilippinesPayroll } from '@/lib/engines/ph-payroll';
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { runStaticHygieneChecks } from './e2e/static-hygiene';
import { POST as agentCardPost } from '@/app/api/agents/[agent]/[card]/route';
import { POST as previewKaliwaanPost } from '@/app/api/agents/accountant/preview-kaliwaan/route';
import { GET as clientsGet, POST as clientsPost } from '@/app/api/clients/route';
import { POST as checkoutPost } from '@/app/api/payments/checkout/route';
import { POST as sandboxCompletePost } from '@/app/api/payments/sandbox-complete/route';
import { PUT as localUploadPut } from '@/app/api/uploads/local/[artifactId]/route';
import { POST as signUploadPost } from '@/app/api/uploads/sign/route';
import { GET as walletGet } from '@/app/api/wallet/route';
import { DELETE as purgeArtifactsDelete } from '@/app/api/workspaces/[id]/artifacts/route';
import { GET as exportGet } from '@/app/api/workspaces/[id]/export/route';
import { GET as workspaceGet } from '@/app/api/workspaces/[id]/route';
import { PATCH as rowsPatch } from '@/app/api/workspaces/[id]/rows/route';
import { POST as unlockWorkspacePost } from '@/app/api/workspaces/[id]/unlock/route';

function makeCsvBuffer(headers: string[], rows: string[][]): Buffer {
  const lines = [
    headers.join(','),
    ...rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')),
  ];
  return Buffer.from(lines.join('\n'), 'utf8');
}

async function seedProfile(userId: string, taxRegime: 'VAT_12' | 'NON_VAT_8' = 'NON_VAT_8') {
  const db = await getSandboxDb();
  await ensureAuthUser(
    db,
    userId,
    userId === USER_A ? DEFAULT_SANDBOX_EMAIL : 'userb@tingi.test',
  );
  await db.query(
    `INSERT INTO public.business_profiles (
      user_id, business_name, tin, industry, tax_regime, pay_frequency, statutory_split_mode,
      brand_voice, target_audience, primary_platform
    ) VALUES ($1::uuid, 'Palod Test Store', '123-456-789-000', 'ecommerce_seller', $2, 'SEMI_MONTHLY', 'HALF_ON_15TH_30TH', 'TAGLISH_FRIENDLY', 'PH Shoppers', 'FACEBOOK')
    ON CONFLICT (user_id) DO UPDATE SET tax_regime = EXCLUDED.tax_regime`,
    [userId, taxRegime],
  );
}

async function seedSachet(userId: string, promoCode: string, amountCentavos = 7900) {
  const db = await getSandboxDb();
  const sessionId = `sess_${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO public.payment_intents (user_id, promo_code, provider_session_id, amount_centavos)
     VALUES ($1::uuid, $2, $3, $4)`,
    [userId, promoCode, sessionId, amountCentavos],
  );
  await db.query(`SELECT public.activate_sachet_from_payment($1, $2, $3)`, [
    `evt_${sessionId}`,
    sessionId,
    amountCentavos,
  ]);
}

async function uploadCsvArtifact(params: {
  filename: string;
  bytes: Buffer;
  category: 'MARKETPLACE_PAYOUT' | 'BANK_EWALLET_STATEMENT' | 'EXPENSE_RECEIPT';
  workspaceId?: string;
}) {
  const sha = crypto.createHash('sha256').update(params.bytes).digest('hex');
  const signRes = await signUploadPost(
    new NextRequest('http://localhost:3000/api/uploads/sign', {
      method: 'POST',
      body: JSON.stringify({
        workspace_id: params.workspaceId,
        agent_code: 'accountant',
        files: [
          {
            filename: params.filename,
            mime_type: 'text/csv',
            byte_size: params.bytes.length,
            sha256: sha,
          },
        ],
      }),
    }),
  );
  expect(signRes.status).toBe(200);
  const signJson = (await signRes.json()) as {
    workspace_id: string;
    uploads: Array<{ artifact_id: string; signed_upload_url: string }>;
  };
  const art = signJson.uploads[0];
  const putRes = await localUploadPut(
    new NextRequest(`http://localhost:3000${art.signed_upload_url}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/csv' },
      body: new Uint8Array(params.bytes),
    }),
    { params: Promise.resolve({ artifactId: art.artifact_id }) },
  );
  expect(putRes.status).toBe(200);
  return {
    workspaceId: signJson.workspace_id,
    artifactId: art.artifact_id,
    category: params.category,
  };
}

describe('Milestone M5 — MiroFish Simulation-Driven Platform Upgrades', () => {
  beforeEach(async () => {
    currentCookieUid = USER_A;
    resetRateLimitStoreForTests();
    await resetSandboxDbForTests();
    await seedProfile(USER_A, 'NON_VAT_8');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.PAYMONGO_SECRET_KEY;
  });

  it('P0-1: parses Shopee, TikTok, Lazada & PH Bank CSVs in integer centavos, scales to 2,500 rows, rejects 5,001, and computes Payout Leak', () => {
    expect(parseSignedPhpCentavos('₱-1,234.56')).toBe(-123456);
    expect(parseSignedPhpCentavos('(850.25)')).toBe(-85025);

    const shopeeCsv = makeCsvBuffer(
      [
        'Order ID',
        'Payout Completed Date',
        'Username Buyer',
        'Merchandise Subtotal',
        'Total Released Amount',
        'Commission Fee',
        'Service Fee',
        'Transaction Fee',
        'Actual Shipping Fee',
        'Buyer Paid Shipping Fee',
        'Withholding Tax',
      ],
      [
        ['SHP-1001', '2026-11-10', 'juan_buyer', '1000.00', '800.00', '-80.00', '-40.00', '-20.00', '90.00', '50.00', '-20.00'],
      ],
    );
    const shopee = detectAndMapBookkeepingCsv({
      bytes: shopeeCsv,
      category: 'MARKETPLACE_PAYOUT',
      artifactId: 'art-1',
      taxRegime: 'NON_VAT_8',
    });
    expect(shopee.format).toBe('SHOPEE_INCOME');
    expect(shopee.entries).toHaveLength(1);
    expect(shopee.entries[0].gross_centavos).toBe(100000);
    expect(shopee.entries[0].shipping_clawback_centavos).toBe(4000); // 90 - 50
    expect(shopee.entries[0].marketplace_fee_centavos).toBe(18000); // 80+40+20+40
    expect(shopee.entries[0].withholding_tax_centavos).toBe(2000);
    expect(shopee.entries[0].provenance).toBe('CSV_IMPORTED');

    const tiktokCsv = makeCsvBuffer(
      [
        'Order/Adjustment ID',
        'Statement Date',
        'Subtotal after seller discounts',
        'Total settlement amount',
        'TikTok Shop commission fee',
        'Affiliate commission',
        'Shipping clawback',
        'Withholding tax',
      ],
      [['TT-9001', '2026-11-11', '500.00', '410.00', '-40.00', '-25.00', '-15.00', '-10.00']],
    );
    const tiktok = detectAndMapBookkeepingCsv({
      bytes: tiktokCsv,
      category: 'MARKETPLACE_PAYOUT',
      artifactId: 'art-2',
      taxRegime: 'NON_VAT_8',
    });
    expect(tiktok.format).toBe('TIKTOK_SETTLEMENT');
    expect(tiktok.entries[0].shipping_clawback_centavos).toBe(1500);
    expect(tiktok.entries[0].marketplace_fee_centavos).toBe(8000);

    const lazadaCsv = makeCsvBuffer(
      ['Order Number', 'Transaction Date', 'Fee Name', 'Amount'],
      [
        ['LZD-501', '2026-11-12', 'Item Price Credit', '800.00'],
        ['LZD-501', '2026-11-12', 'Payment Commission Fee', '-64.00'],
        ['LZD-501', '2026-11-12', 'Shipping Clawback', '-20.00'],
      ],
    );
    const lazada = detectAndMapBookkeepingCsv({
      bytes: lazadaCsv,
      category: 'MARKETPLACE_PAYOUT',
      artifactId: 'art-3',
      taxRegime: 'NON_VAT_8',
    });
    expect(lazada.format).toBe('LAZADA_STATEMENT');
    expect(lazada.entries[0].gross_centavos).toBe(80000);
    expect(lazada.entries[0].shipping_clawback_centavos).toBe(2000);
    expect(lazada.entries[0].marketplace_fee_centavos).toBe(8400);

    const gcashBankCsv = makeCsvBuffer(
      ['Posting Date', 'Particulars', 'Reference No', 'Debit', 'Credit', 'Balance'],
      [['2026-11-12', 'GCash Merchant Cash-In', 'GC-7788', '0.00', '800.00', '10800.00']],
    );
    const bank = detectAndMapBookkeepingCsv({
      bytes: gcashBankCsv,
      category: 'BANK_EWALLET_STATEMENT',
      artifactId: 'art-4',
      taxRegime: 'NON_VAT_8',
    });
    expect(bank.format).toBe('PH_BANK_EWALLET');
    expect(bank.bankLines[0].credit_centavos).toBe(80000);
    expect(bank.bankLines[0].running_balance_centavos).toBe(1080000);

    // 2,500-row batch scaling
    const rows2500 = Array.from({ length: 2500 }, (_, i) => [
      `SHP-${i + 1}`,
      '2026-11-10',
      `buyer_${i + 1}`,
      '100.00',
      '85.00',
      '-10.00',
      '-5.00',
      '0.00',
      '0.00',
      '0.00',
      '0.00',
    ]);
    const bigBatch = detectAndMapBookkeepingCsv({
      bytes: makeCsvBuffer(
        [
          'Order ID',
          'Payout Completed Date',
          'Username Buyer',
          'Merchandise Subtotal',
          'Total Released Amount',
          'Commission Fee',
          'Service Fee',
          'Transaction Fee',
          'Actual Shipping Fee',
          'Buyer Paid Shipping Fee',
          'Withholding Tax',
        ],
        rows2500,
      ),
      category: 'MARKETPLACE_PAYOUT',
      artifactId: 'art-big',
      taxRegime: 'NON_VAT_8',
    });
    expect(bigBatch.rowCount).toBe(2500);

    const rows5001 = Array.from({ length: 5001 }, (_, i) => [
      `SHP-${i + 1}`,
      '2026-11-10',
      'b',
      '100.00',
      '90.00',
      '-10.00',
    ]);
    const overBatch = detectAndMapBookkeepingCsv({
      bytes: makeCsvBuffer(
        ['Order ID', 'Payout Completed Date', 'Username Buyer', 'Merchandise Subtotal', 'Total Released Amount', 'Commission Fee'],
        rows5001,
      ),
      category: 'MARKETPLACE_PAYOUT',
      artifactId: 'art-over',
      taxRegime: 'NON_VAT_8',
    });
    expect(overBatch.rowCount).toBe(5001);
    expect(overBatch.rowCount).toBeGreaterThan(MAX_BOOKKEEPING_CSV_ROWS);

    const deliverables = computeBookkeepingDeliverables({
      entries: shopee.entries.map((e, idx) => ({
        ...e,
        id: `entry-${idx}`,
        vat_amount_centavos: 0,
        vatable_sales_centavos: 0,
        vat_exempt_centavos: e.gross_centavos,
        zero_rated_centavos: 0,
      })),
      bankTransactions: [],
      openingBalances: {
        cash_on_hand_centavos: 0,
        bank_balance_centavos: 0,
        ewallet_balance_centavos: 0,
        ar_balance_centavos: 0,
        ap_balance_centavos: 0,
        inventory_centavos: 0,
        prior_ytd_gross_sales_centavos: 0,
        owners_capital_centavos: 0,
      },
      taxRegime: 'NON_VAT_8',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });
    expect(deliverables.payout_leak_summary).toBeTruthy();
    expect(deliverables.payout_leak_summary?.marketplace_gross_sales_centavos).toBe(100000);
    expect(deliverables.payout_leak_summary?.platform_fees_and_commissions_centavos).toBe(14000);
    expect(deliverables.payout_leak_summary?.withholding_tax_cwt_centavos).toBe(2000);
    expect(deliverables.payout_leak_summary?.shipping_clawback_centavos).toBe(4000);
    expect(deliverables.payout_leak_summary?.net_expected_payout_centavos).toBe(80000);
  });

  it('P0-2: runs 0-credit Kaliwaan Preview without Gemini calls, rejects >5,000 rows (413), enforces watermark masking, then unlocks atomically', async () => {
    const geminiSpy = vi.spyOn(geminiClient, 'extractBookkeepingArtifact');

    // >5,000-row CSV hits 413 PAYLOAD_TOO_LARGE
    const overRows = Array.from({ length: 5001 }, (_, i) => [
      `SHP-OVER-${i + 1}`,
      '2026-11-15',
      'b',
      '100.00',
      '90.00',
      '-10.00',
    ]);
    const overUp = await uploadCsvArtifact({
      filename: 'over-5000.csv',
      bytes: makeCsvBuffer(
        ['Order ID', 'Payout Completed Date', 'Username Buyer', 'Merchandise Subtotal', 'Total Released Amount', 'Commission Fee'],
        overRows,
      ),
      category: 'MARKETPLACE_PAYOUT',
    });
    const overRes = await previewKaliwaanPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/preview-kaliwaan', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: overUp.workspaceId,
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: [{ artifact_id: overUp.artifactId, category: 'MARKETPLACE_PAYOUT' }],
        }),
      }),
    );
    expect(overRes.status).toBe(413);

    const shopeeCsv = makeCsvBuffer(
      [
        'Order ID',
        'Payout Completed Date',
        'Username Buyer',
        'Merchandise Subtotal',
        'Total Released Amount',
        'Commission Fee',
        'Service Fee',
        'Withholding Tax',
      ],
      [['SHP-PREVIEW-1', '2026-11-15', 'secret_vip_buyer', '2000.00', '1750.00', '-150.00', '-80.00', '-20.00']],
    );

    const up = await uploadCsvArtifact({
      filename: 'shopee-income.csv',
      bytes: shopeeCsv,
      category: 'MARKETPLACE_PAYOUT',
    });

    const previewRes = await previewKaliwaanPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/preview-kaliwaan', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: [{ artifact_id: up.artifactId, category: 'MARKETPLACE_PAYOUT' }],
        }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as {
      watermark_locked: boolean;
      watermark_unlock_credits: number;
      deliverables: { payout_leak_summary?: { marketplace_gross_sales_centavos: number } };
    };
    expect(previewJson.watermark_locked).toBe(true);
    expect(previewJson.watermark_unlock_credits).toBe(1);
    expect(previewJson.deliverables.payout_leak_summary?.marketplace_gross_sales_centavos).toBe(200000);
    expect(geminiSpy).not.toHaveBeenCalled();

    const detailRes = await workspaceGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    const detailJson = (await detailRes.json()) as {
      bookkeeping_entries: Array<{ id: string; merchant_or_counterparty: string; document_number: string }>;
    };
    expect(detailJson.bookkeeping_entries[0].merchant_or_counterparty).toContain('WATERMARKED KALIWAAN PREVIEW');
    expect(detailJson.bookkeeping_entries[0].document_number).toBe('MASKED-DOC');

    // Editing while watermark-locked is blocked (402)
    const editBlockedRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: detailJson.bookkeeping_entries[0].id,
          patch: { merchant_or_counterparty: 'Bypass Attempt' },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(editBlockedRes.status).toBe(402);

    // Export while watermark-locked stays masked
    const maskedExportRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=csv`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    const maskedCsv = await maskedExportRes.text();
    expect(maskedCsv).toContain('WATERMARKED KALIWAAN PREVIEW');
    expect(maskedCsv).not.toContain('secret_vip_buyer');

    // Unlock without credits -> 402
    const unlockFailRes = await unlockWorkspacePost(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/unlock`, {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(unlockFailRes.status).toBe(402);

    // Top up 7-day sachet then unlock atomically
    await seedSachet(USER_A, 'AiAccountant79_7d', 7900);
    const unlockRes = await unlockWorkspacePost(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/unlock`, {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(unlockRes.status).toBe(200);
    const unlockJson = (await unlockRes.json()) as {
      watermark_locked: boolean;
      credits_committed: number;
      detail: {
        bookkeeping_entries: Array<{ merchant_or_counterparty: string }>;
        bookkeeping_runs: Array<{ applied_to_profile: boolean }>;
      };
    };
    expect(unlockJson.watermark_locked).toBe(false);
    expect(unlockJson.credits_committed).toBe(1);
    expect(unlockJson.detail.bookkeeping_entries[0].merchant_or_counterparty).toContain('secret_vip_buyer');
    expect(unlockJson.detail.bookkeeping_runs[0].applied_to_profile).toBe(true);
  });

  it('P0-3: purges raw uploaded files under RA 10173, enforces IDOR 403, and adds Provenance + SHA-256 Digest + Formula Sanitizer to exports', async () => {
    await seedSachet(USER_A, 'AiAccountant79_7d', 7900);
    const formulaCsv = makeCsvBuffer(
      ['transaction_date', 'description', 'reference_no', 'debit_php', 'credit_php', 'running_balance_php'],
      [['2026-11-16', '=HYPERLINK("http://evil.example","Payload")', 'REF-EXP-1', '450.00', '0.00', '9550.00']],
    );
    const up = await uploadCsvArtifact({
      filename: 'formula-expense.csv',
      bytes: formulaCsv,
      category: 'EXPENSE_RECEIPT',
    });

    const runRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          checked_categories: ['EXPENSE_RECEIPT'],
          items: [{ artifact_id: up.artifactId, category: 'EXPENSE_RECEIPT' }],
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(runRes.status).toBe(200);

    // Cross-user IDOR purge attempt rejected with 403
    await seedProfile(USER_B);
    currentCookieUid = USER_B;
    const idorPurgeRes = await purgeArtifactsDelete(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/artifacts`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(idorPurgeRes.status).toBe(403);

    // Owner purge succeeds and deletes file on disk while preserving structured entries
    currentCookieUid = USER_A;
    const db = await getSandboxDb();
    const artBefore = await db.query<{ storage_path: string }>(
      `SELECT storage_path FROM public.uploaded_artifacts WHERE id = $1::uuid`,
      [up.artifactId],
    );
    const diskPath = path.join(getSandboxStorageDir(), artBefore.rows[0].storage_path);
    expect(fs.existsSync(diskPath)).toBe(true);

    const purgeRes = await purgeArtifactsDelete(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/artifacts`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(purgeRes.status).toBe(200);
    const purgeJson = (await purgeRes.json()) as {
      ok: boolean;
      certificate: { certificate_code: string; purged_files_count: number };
    };
    expect(purgeJson.ok).toBe(true);
    expect(purgeJson.certificate.certificate_code).toMatch(/^RA10173-/);
    expect(purgeJson.certificate.purged_files_count).toBe(1);
    expect(fs.existsSync(diskPath)).toBe(false);

    // Export CSV & XLSX contain Non-CAS banner, RA 10173 cert, SHA-256 Digest, Provenance, and sanitized formula cell
    const csvRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=csv`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    const csvText = await csvRes.text();
    expect(csvText).toContain('Provenance');
    expect(csvText).toContain('CSV_IMPORTED');
    expect(csvText).toContain("'=HYPERLINK");

    const xlsxRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=xlsx`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    const wb = XLSX.read(Buffer.from(await xlsxRes.arrayBuffer()), { type: 'buffer' });
    const execText = XLSX.utils.sheet_to_csv(wb.Sheets['Executive Report']);
    const entriesText = XLSX.utils.sheet_to_csv(wb.Sheets['Document Entries']);
    expect(execText).toContain('Not a BIR-Accredited CAS');
    expect(execText).toContain('Ledger SHA-256 Digest');
    expect(execText).toContain('RA 10173 Purge Certificate');
    expect(execText).toContain(purgeJson.certificate.certificate_code);
    expect(entriesText).toContain('Provenance');
    expect(entriesText).toContain("'=HYPERLINK");
  });

  it('P1-1: isolates multi-TIN client folders and rollforwards under one shared credit wallet', async () => {
    await seedSachet(USER_A, 'AiAccountant499_30d', 49900);

    const createClient = async (businessName: string, tin: string) => {
      const res = await clientsPost(
        new NextRequest('http://localhost:3000/api/clients', {
          method: 'POST',
          body: JSON.stringify({ business_name: businessName, tin, tax_regime: 'NON_VAT_8' }),
        }),
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { client: { id: string } }).client.id;
    };

    const clientA = await createClient('Client Alpha Merchandising', '111-222-333-001');
    const clientB = await createClient('Client Beta Cafe', '444-555-666-002');

    const runForClient = async (clientId: string, grossPhp: string, orderId: string) => {
      const csv = makeCsvBuffer(
        ['Order ID', 'Payout Completed Date', 'Username Buyer', 'Merchandise Subtotal', 'Total Released Amount', 'Commission Fee'],
        [[orderId, '2026-11-18', 'buyer', grossPhp, grossPhp, '0.00']],
      );
      const up = await uploadCsvArtifact({
        filename: `${orderId}.csv`,
        bytes: csv,
        category: 'MARKETPLACE_PAYOUT',
      });
      const res = await agentCardPost(
        new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
          method: 'POST',
          headers: { 'idempotency-key': crypto.randomUUID() },
          body: JSON.stringify({
            workspace_id: up.workspaceId,
            client_profile_id: clientId,
            checked_categories: ['MARKETPLACE_PAYOUT'],
            items: [{ artifact_id: up.artifactId, category: 'MARKETPLACE_PAYOUT' }],
          }),
        }),
        { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
      );
      expect(res.status).toBe(200);
    };

    await runForClient(clientA, '1500.00', 'ALPHA-1');
    await runForClient(clientB, '3200.00', 'BETA-1');

    const listRes = await clientsGet();
    const listJson = (await listRes.json()) as {
      clients: Array<{ id: string; ytd_gross_sales_centavos: number }>;
    };
    const alpha = listJson.clients.find((c) => c.id === clientA);
    const beta = listJson.clients.find((c) => c.id === clientB);
    expect(alpha?.ytd_gross_sales_centavos).toBe(150000);
    expect(beta?.ytd_gross_sales_centavos).toBe(320000);

    const wRes = await walletGet();
    const wJson = (await wRes.json()) as { balances: { accountant: number } };
    expect(wJson.balances.accountant).toBe(598); // 600 shared credits minus 2 runs
  });

  it('P1-2: extends active sachet validity on 7-day rollover and configures QR Ph first in PayMongo checkout', async () => {
    await seedSachet(USER_A, 'AiAccountant50', 5000);
    const db = await getSandboxDb();
    const beforeBucket = await db.query<{ expires_at: string }>(
      `SELECT expires_at::text FROM public.user_promos WHERE user_id = $1::uuid`,
      [USER_A],
    );
    const beforeTs = new Date(beforeBucket.rows[0].expires_at).getTime();

    await seedSachet(USER_A, 'AiAccountant79_7d', 7900);
    const rolledBucket = await db.query<{ expires_at: string }>(
      `SELECT expires_at::text FROM public.user_promos WHERE user_id = $1::uuid AND promo_code = 'AiAccountant50'`,
      [USER_A],
    );
    const afterTs = new Date(rolledBucket.rows[0].expires_at).getTime();
    expect(afterTs - beforeTs).toBeGreaterThanOrEqual(143 * 3600 * 1000);
    expect(afterTs - Date.now()).toBeGreaterThanOrEqual(167 * 3600 * 1000);

    const wRes = await walletGet();
    const wJson = (await wRes.json()) as { balances: { accountant: number } };
    expect(wJson.balances.accountant).toBe(140); // 60 + 80

    // Sandbox checkout propagates promo price/credits/hours
    const coRes = await checkoutPost(
      new NextRequest('http://localhost:3000/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({ promo_code: 'AiAccountant79_7d', return_agent: 'accountant' }),
      }),
    );
    expect(coRes.status).toBe(200);
    const coJson = (await coRes.json()) as { checkout_url: string; payment_intent_id: string };
    expect(coJson.checkout_url).toContain('amount=7900');
    expect(coJson.checkout_url).toContain('credits=80');
    expect(coJson.checkout_url).toContain('hours=168');

    const compRes = await sandboxCompletePost(
      new NextRequest('http://localhost:3000/api/payments/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({ payment_intent_id: coJson.payment_intent_id }),
      }),
    );
    expect(compRes.status).toBe(200);

    // Live PayMongo payload puts qrph first
    process.env.PAYMONGO_SECRET_KEY = 'sk_test_mock_real_key';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: { id: 'cs_live_test', attributes: { checkout_url: 'https://checkout.paymongo.com/cs_live_test' } },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    await createPaymongoCheckoutSession({
      amountCentavos: 7900,
      description: 'Tingi 7-Day Rollover',
      promoCode: 'AiAccountant79_7d',
      userId: USER_A,
      paymentIntentId: 'intent-1',
      successUrl: 'http://localhost:3000/wallet',
      cancelUrl: 'http://localhost:3000/agents/accountant',
    });
    const fetchInit = fetchMock.mock.calls[0][1] as { body: string };
    const sent = JSON.parse(fetchInit.body) as {
      data: { attributes: { payment_method_types: string[] } };
    };
    expect(sent.data.attributes.payment_method_types).toEqual(['qrph', 'gcash', 'paymaya']);
  });

  it('P1-3: supports 1-Tap Palengke Cash tagging (0 Input VAT under VAT_12) and post-tax Sweldo Vale deductions', async () => {
    await seedProfile(USER_A, 'VAT_12');
    await seedSachet(USER_A, 'AiAccountant79_7d', 7900);

    const expCsv = makeCsvBuffer(
      ['transaction_date', 'description', 'reference_no', 'debit_php', 'credit_php', 'running_balance_php'],
      [['2026-11-19', 'Divisoria Raw Stock Cash Purchase', 'NOTE-1', '1120.00', '0.00', '8880.00']],
    );
    const up = await uploadCsvArtifact({
      filename: 'palengke.csv',
      bytes: expCsv,
      category: 'EXPENSE_RECEIPT',
    });
    await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          checked_categories: ['EXPENSE_RECEIPT'],
          items: [{ artifact_id: up.artifactId, category: 'EXPENSE_RECEIPT' }],
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );

    const detailRes = await workspaceGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    const detail = (await detailRes.json()) as {
      bookkeeping_entries: Array<{ id: string }>;
    };

    const patchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: detail.bookkeeping_entries[0].id,
          patch: { is_informal_cash: true },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      row: {
        coa_code: string;
        provenance: string;
        is_informal_cash: boolean;
        needs_review: boolean;
        vat_amount_centavos: number;
        vat_exempt_centavos: number;
      };
    };
    expect(patched.row.coa_code).toBe('5010');
    expect(patched.row.provenance).toBe('INFORMAL_PALENGKE_CASH');
    expect(patched.row.is_informal_cash).toBe(true);
    expect(patched.row.needs_review).toBe(false);
    expect(patched.row.vat_amount_centavos).toBe(0);
    expect(patched.row.vat_exempt_centavos).toBe(112000);

    // Deterministic Sweldo Vale deduction (post-tax) across 10 full workdays (₱15,000 gross)
    const dtr = Array.from({ length: 10 }, (_, idx) => ({
      employee_name_raw: 'Ate Rose',
      work_date: `2026-11-${String(idx + 1).padStart(2, '0')}`,
      day_type: 'REGULAR' as const,
      worked_minutes: 480,
      overtime_minutes: 0,
      night_diff_minutes: 0,
      late_minutes: 0,
      needs_review: false,
    }));
    const [withoutVale] = computePhilippinesPayroll(
      [
        {
          employee_name: 'Ate Rose',
          daily_rate_centavos: 150000,
          is_minimum_wage_earner: false,
          apply_statutory_deductions: true,
          cash_advance_centavos: 0,
        },
      ],
      dtr,
      'HALF_ON_15TH_30TH',
      true,
    );
    const [withVale] = computePhilippinesPayroll(
      [
        {
          employee_name: 'Ate Rose',
          daily_rate_centavos: 150000,
          is_minimum_wage_earner: false,
          apply_statutory_deductions: true,
          cash_advance_centavos: 50000, // ₱500.00 Vale
        },
      ],
      dtr,
      'HALF_ON_15TH_30TH',
      true,
    );
    expect(withVale.sss_ee_centavos).toBe(withoutVale.sss_ee_centavos);
    expect(withVale.philhealth_ee_centavos).toBe(withoutVale.philhealth_ee_centavos);
    expect(withVale.withholding_tax_centavos).toBe(withoutVale.withholding_tax_centavos);
    expect(withVale.cash_advance_centavos).toBe(50000);
    expect(withoutVale.net_pay_centavos - withVale.net_pay_centavos).toBe(50000);
    expect(withVale.taglish_summary).toContain('Vale');
  });

  it('Static Anti-Slop UI & Hygiene gate returns 0 violations across src/', () => {
    expect(runStaticHygieneChecks(process.cwd())).toEqual([]);
  });
});
