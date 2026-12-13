import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import { extractBookkeepingArtifact } from '@/lib/ai/gemini-client';
import { buildBookkeepingSampleFiles } from '@/lib/bookkeeping/sample-fixtures';
import { DOCUMENT_CATEGORY_CATALOG, type DocumentCategoryCode } from '@/lib/engines/bookkeeping-types';
import { validateBookkeepingEntryMath } from '@/lib/engines/bookkeeping';
import { verifyMagicBytes } from '@/lib/bouncer/magic-bytes';
import { POST as signUploadPost } from '@/app/api/uploads/sign/route';
import { PUT as localUploadPut } from '@/app/api/uploads/local/[artifactId]/route';
import { POST as agentCardPost } from '@/app/api/agents/[agent]/[card]/route';
import { GET as workspaceGet } from '@/app/api/workspaces/[id]/route';
import { PATCH as rowsPatch } from '@/app/api/workspaces/[id]/rows/route';
import { GET as exportGet } from '@/app/api/workspaces/[id]/export/route';
import { GET as walletGet, POST as walletPost } from '@/app/api/wallet/route';
import { GET as profileGet } from '@/app/api/profile/route';

function makeValidJpeg(salt = 1): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
    0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xfe, 0x00, 0x03, salt & 0xff, 0xff, 0xd9,
  ]);
}

async function makeValidPdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.addPage([200, 200]);
    page.drawText(`Page ${i + 1}`);
  }
  return doc.save();
}

function makeEncryptedPdfBytes(): Uint8Array {
  const raw = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj',
    '3 0 obj << /Filter /Standard /V 1 /R 2 /O (abc) /U (def) /P -4 >> endobj',
    'trailer << /Root 1 0 R /Encrypt 3 0 R >>',
    '%%EOF',
  ].join('\n');
  return Buffer.from(raw, 'utf8');
}

function makeCsvBytes(rows: string[][]): Uint8Array {
  const header = 'transaction_date,description,reference_no,debit_php,credit_php,running_balance_php';
  const lines = [
    header,
    ...rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')),
  ];
  return new TextEncoder().encode(lines.join('\n'));
}

async function seedSachet(
  userId: string,
  credits = 60,
  promoCode: 'AiAccountant50' | 'AiSocMed50' | 'AiPayroll50' = 'AiAccountant50',
) {
  const db = await getSandboxDb();
  const sessionId = `sess_${crypto.randomUUID()}`;
  const intentRes = await db.query<{ id: string }>(
    `INSERT INTO public.payment_intents (user_id, promo_code, provider_session_id, amount_centavos)
     VALUES ($1::uuid, $2, $3, 5000) RETURNING id`,
    [userId, promoCode, sessionId],
  );
  const intentId = intentRes.rows[0].id;
  await db.query(`SELECT public.activate_sachet_from_payment($1, $2, 5000)`, [
    `evt_${sessionId}`,
    sessionId,
  ]);
  await db.query(
    `UPDATE public.user_promos
     SET credits_remaining = $1, credits_total = $1, expires_at = NOW() + INTERVAL '24 hours'
     WHERE payment_intent_id = $2::uuid`,
    [credits, intentId],
  );
}

async function uploadArtifacts(
  files: Array<{
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
    category: DocumentCategoryCode;
    pageCount?: number;
  }>,
  workspaceId?: string,
) {
  const signRes = await signUploadPost(
    new NextRequest('http://localhost:3000/api/uploads/sign', {
      method: 'POST',
      body: JSON.stringify({
        workspace_id: workspaceId,
        agent_code: 'accountant',
        files: files.map((f) => ({
          filename: f.filename,
          mime_type: f.mimeType,
          byte_size: f.bytes.byteLength,
          page_count: f.pageCount ?? 1,
          sha256: crypto.createHash('sha256').update(f.bytes).digest('hex'),
        })),
      }),
    }),
  );
  expect(signRes.status).toBe(200);
  const signJson = (await signRes.json()) as {
    workspace_id: string;
    uploads: Array<{ artifact_id: string; storage_path: string }>;
  };

  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const up = signJson.uploads[i];
    const bufCopy = new Uint8Array(f.bytes.byteLength);
    bufCopy.set(f.bytes);
    const putRes = await localUploadPut(
      new NextRequest(`http://localhost:3000/api/uploads/local/${up.artifact_id}`, {
        method: 'PUT',
        body: bufCopy.buffer,
      }),
      { params: Promise.resolve({ artifactId: up.artifact_id }) },
    );
    expect(putRes.status).toBe(200);
  }

  return {
    workspaceId: signJson.workspace_id,
    items: files.map((f, i) => ({
      artifact_id: signJson.uploads[i].artifact_id,
      category: f.category,
    })),
  };
}

describe('Bookkeeping Agent M3 API, AI Sandbox & Security Integration', () => {
  const originalLocalStorageDir = process.env.TINGI_LOCAL_STORAGE_DIR;
  const testStorageDir =
    originalLocalStorageDir && originalLocalStorageDir !== '.tingi-local-storage'
      ? originalLocalStorageDir
      : '.tingi-local-storage-bk-api-test';
  const createdOwnStorageDir = testStorageDir === '.tingi-local-storage-bk-api-test';

  beforeEach(async () => {
    process.env.TINGI_SANDBOX_MODE = 'true';
    process.env.TINGI_LOCAL_STORAGE_DIR = testStorageDir;
    currentCookieUid = USER_A;
    resetRateLimitStoreForTests();
    await resetSandboxDbForTests();

    const db = await getSandboxDb();
    await ensureAuthUser(db, USER_A, DEFAULT_SANDBOX_EMAIL);
    await ensureAuthUser(db, USER_B, 'userb@tingi.test');
    await db.query(
      `INSERT INTO public.business_profiles (user_id, business_name, tin, tax_regime)
       VALUES ($1::uuid, 'Palod Demo Trading Corp', '123-456-789-000', 'VAT_12')`,
      [USER_A],
    );
    await seedSachet(USER_A, 60, 'AiAccountant50');
  });

  afterEach(() => {
    const userDir = path.join(getSandboxStorageDir(), USER_A);
    if (fs.existsSync(userDir)) {
      fs.rmSync(userDir, { recursive: true, force: true });
    }
  });

  afterAll(() => {
    if (createdOwnStorageDir) {
      const storageDir = path.resolve(process.cwd(), testStorageDir);
      if (fs.existsSync(storageDir)) {
        fs.rmSync(storageDir, { recursive: true, force: true });
      }
    }
    if (originalLocalStorageDir === undefined) {
      delete process.env.TINGI_LOCAL_STORAGE_DIR;
    } else {
      process.env.TINGI_LOCAL_STORAGE_DIR = originalLocalStorageDir;
    }
  });

  it('BK-API-00: Sample fixtures & extractBookkeepingArtifact cover all 11 categories cleanly in sandbox mode', async () => {
    const samples = buildBookkeepingSampleFiles('2026-11-30');
    expect(samples).toHaveLength(7);
    for (const s of samples) {
      const ab = await s.file.arrayBuffer();
      expect(verifyMagicBytes(new Uint8Array(ab), s.mimeType)).toBe(true);
    }

    for (const cat of DOCUMENT_CATEGORY_CATALOG) {
      const res = await extractBookkeepingArtifact({
        artifact: {
          id: crypto.randomUUID(),
          user_id: USER_A,
          workspace_id: crypto.randomUUID(),
          job_id: null,
          storage_path: 'test/doc.jpg',
          original_filename: `test-${cat.code.toLowerCase()}.jpg`,
          mime_type: 'image/jpeg',
          byte_size: 128,
          page_count: 1,
          sha256_hash: 'a'.repeat(64),
        },
        bytes: makeValidJpeg(9),
        category: cat.code,
        taxRegime: 'VAT_12',
        referenceDate: '2026-11-30',
      });
      expect(res.raw_unreadable_reason).toBeNull();
      expect(res.document_category).toBe(cat.code);
      if (cat.code === 'BANK_EWALLET_STATEMENT') {
        expect(res.bank_lines.length).toBeGreaterThan(0);
      } else {
        expect(res.entries.length).toBe(1);
        const entry = res.entries[0];
        expect(entry.transaction_date).toBe('2026-11-30');
        expect(validateBookkeepingEntryMath(entry).math_mismatch).toBe(false);
        expect(entry.notes ?? '').not.toMatch(/\b(needs_review|math_mismatch|duplicate_suspect)\b/);
      }
    }
  });

  it('BK-API-01: Upload signing allows 30 files, blocks 31 files (413), >15 PDF pages (413), and .heic/.svg (415)', async () => {
    const twentyFiveFiles = Array.from({ length: 25 }, (_, i) => ({
      filename: `doc-${i + 1}.jpg`,
      mime_type: 'image/jpeg',
      byte_size: 512,
      page_count: 1,
      sha256: `${String(i).padStart(2, '0')}${'a'.repeat(62)}`,
    }));
    const okRes = await signUploadPost(
      new NextRequest('http://localhost:3000/api/uploads/sign', {
        method: 'POST',
        body: JSON.stringify({ agent_code: 'accountant', files: twentyFiveFiles }),
      }),
    );
    expect(okRes.status).toBe(200);

    const thirtyOneFiles = Array.from({ length: 31 }, (_, i) => ({
      filename: `doc-${i + 1}.jpg`,
      mime_type: 'image/jpeg',
      byte_size: 512,
      page_count: 1,
      sha256: `${String(i).padStart(2, '0')}${'b'.repeat(62)}`,
    }));
    const capRes = await signUploadPost(
      new NextRequest('http://localhost:3000/api/uploads/sign', {
        method: 'POST',
        body: JSON.stringify({ agent_code: 'accountant', files: thirtyOneFiles }),
      }),
    );
    expect(capRes.status).toBe(413);
    const capJson = (await capRes.json()) as { error: { code: string } };
    expect(capJson.error.code).toBe('BATCH_LIMIT_EXCEEDED');

    const overPagesRes = await signUploadPost(
      new NextRequest('http://localhost:3000/api/uploads/sign', {
        method: 'POST',
        body: JSON.stringify({
          agent_code: 'accountant',
          files: [
            { filename: 'a.pdf', mime_type: 'application/pdf', byte_size: 1000, page_count: 8, sha256: 'c'.repeat(64) },
            { filename: 'b.pdf', mime_type: 'application/pdf', byte_size: 1000, page_count: 8, sha256: 'd'.repeat(64) },
          ],
        }),
      }),
    );
    expect(overPagesRes.status).toBe(413);

    for (const bad of [
      { filename: 'photo.heic', mime_type: 'image/heic' },
      { filename: 'vector.svg', mime_type: 'image/svg+xml' },
    ]) {
      const badRes = await signUploadPost(
        new NextRequest('http://localhost:3000/api/uploads/sign', {
          method: 'POST',
          body: JSON.stringify({
            agent_code: 'accountant',
            files: [{ ...bad, byte_size: 256, page_count: 1, sha256: 'e'.repeat(64) }],
          }),
        }),
      );
      expect(badRes.status).toBe(415);
    }
  });

  it('BK-API-02: Pre-reservation rejects MZ spoof (415), encrypted PDF (422), >1000-row CSV (413), and missing Idempotency-Key (400) at 0 credits', async () => {
    const mzUp = await uploadArtifacts([
      {
        filename: 'spoof.jpg',
        mimeType: 'image/jpeg',
        bytes: Buffer.from('MZ\x90\x00\x03\x00\x00\x00'),
        category: 'EXPENSE_RECEIPT',
      },
    ]);
    const mzRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: mzUp.workspaceId,
          checked_categories: ['EXPENSE_RECEIPT'],
          items: mzUp.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(mzRes.status).toBe(415);

    const encUp = await uploadArtifacts([
      {
        filename: 'locked.pdf',
        mimeType: 'application/pdf',
        bytes: makeEncryptedPdfBytes(),
        category: 'BANK_EWALLET_STATEMENT',
      },
    ]);
    const encRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: encUp.workspaceId,
          checked_categories: ['BANK_EWALLET_STATEMENT'],
          items: encUp.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(encRes.status).toBe(422);

    const hugeRows = Array.from({ length: 5001 }, (_, i) => [
      '2026-11-01',
      `Row ${i + 1}`,
      `REF-${i + 1}`,
      '10.00',
      '0.00',
      '1000.00',
    ]);
    const csvUp = await uploadArtifacts([
      {
        filename: 'too-many.csv',
        mimeType: 'text/csv',
        bytes: makeCsvBytes(hugeRows),
        category: 'BANK_EWALLET_STATEMENT',
      },
    ]);
    const csvRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: csvUp.workspaceId,
          checked_categories: ['BANK_EWALLET_STATEMENT'],
          items: csvUp.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(csvRes.status).toBe(413);

    const validUp = await uploadArtifacts([
      {
        filename: 'valid-for-nokey.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(8),
        category: 'EXPENSE_RECEIPT',
      },
    ]);
    const noKeyRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: validUp.workspaceId,
          checked_categories: ['EXPENSE_RECEIPT'],
          items: validUp.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(noKeyRes.status).toBe(400);

    const walletRes = await walletGet();
    const walletJson = (await walletRes.json()) as { balances: { accountant: number } };
    expect(walletJson.balances.accountant).toBe(60);
  });

  it('BK-API-03: 1-click multi-category close (image + 2-page PDF + MARKETPLACE_PAYOUT CSV + BANK CSV) charges per-unit credits and returns balanced deliverables', async () => {
    const twoPagePdf = await makeValidPdf(2);
    const mktCsv = makeCsvBytes([
      ['2026-11-10', 'Shopee Seller Settlement', 'SHP-100', '0.00', '22400.00', '22400.00'],
      ['2026-11-12', 'Supplier Inventory Restock', 'SUP-101', '5600.00', '0.00', '16800.00'],
    ]);
    const bankCsv = makeCsvBytes([
      ['2026-11-10', 'Walk-in Retail Sales Deposit', 'SI-SAMPLE1', '0.00', '11200.00', '31200.00'],
      ['2026-11-12', 'InstaPay Fee', 'FEE-1', '15.00', '0.00', '31185.00'],
    ]);

    const up = await uploadArtifacts([
      { filename: 'sample-sales-invoice.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(1), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'supplier-2p.pdf', mimeType: 'application/pdf', bytes: twoPagePdf, category: 'SUPPLIER_BILL_INVOICE', pageCount: 2 },
      { filename: 'shopee.csv', mimeType: 'text/csv', bytes: mktCsv, category: 'MARKETPLACE_PAYOUT' },
      { filename: 'bpi.csv', mimeType: 'text/csv', bytes: bankCsv, category: 'BANK_EWALLET_STATEMENT' },
    ]);

    const runRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: [
            'SALES_SERVICE_INVOICE',
            'SUPPLIER_BILL_INVOICE',
            'MARKETPLACE_PAYOUT',
            'BANK_EWALLET_STATEMENT',
          ],
          items: up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as {
      status: string;
      credits_reserved: number;
      credits_committed: number;
      credits_refunded: number;
      bank_transactions: Array<{ matched_receipt_id: string | null }>;
      deliverables: {
        trial_balance: { unadjusted: { is_balanced: boolean }; adjusted: { is_balanced: boolean } };
        financial_statements: { balance_sheet: { is_balanced: boolean } };
        bank_reconciliation: { lines: Array<unknown> };
      };
    };

    // 1 (img) + 2 (2-page PDF) + 1 (mkt CSV) + 1 (bank CSV) = 5 credits
    expect(runJson.status).toBe('COMPLETED');
    expect(runJson.credits_reserved).toBe(5);
    expect(runJson.credits_committed).toBe(5);
    expect(runJson.credits_refunded).toBe(0);
    expect(runJson.deliverables.trial_balance.unadjusted.is_balanced).toBe(true);
    expect(runJson.deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(runJson.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(runJson.bank_transactions).toHaveLength(2);
    expect(runJson.bank_transactions.every((t) => t.matched_receipt_id === null)).toBe(true);
    expect(runJson.deliverables.bank_reconciliation.lines).toHaveLength(2);

    const wsRes = await workspaceGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(wsRes.status).toBe(200);
    const wsJson = (await wsRes.json()) as {
      bookkeeping_entries: Array<unknown>;
      bookkeeping_runs: Array<unknown>;
      bank_transactions: Array<unknown>;
    };
    expect(wsJson.bookkeeping_entries.length).toBeGreaterThanOrEqual(4);
    expect(wsJson.bookkeeping_runs).toHaveLength(1);
    expect(wsJson.bank_transactions).toHaveLength(2);
  });

  it('BK-API-04: Unreadable item triggers PARTIAL atomic refund; 100% unreadable refunds all credits with 503', async () => {
    const upPartial = await uploadArtifacts([
      { filename: 'valid-sales-invoice.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(10), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'unreadable-corrupted-receipt.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(11), category: 'EXPENSE_RECEIPT' },
    ]);

    const partialRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upPartial.workspaceId,
          checked_categories: ['SALES_SERVICE_INVOICE', 'EXPENSE_RECEIPT'],
          items: upPartial.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(partialRes.status).toBe(200);
    const partialJson = (await partialRes.json()) as {
      status: string;
      credits_reserved: number;
      credits_committed: number;
      credits_refunded: number;
    };
    expect(partialJson.status).toBe('PARTIAL');
    expect(partialJson.credits_reserved).toBe(2);
    expect(partialJson.credits_committed).toBe(1);
    expect(partialJson.credits_refunded).toBe(1);

    // 100% unreadable batch -> 503 AI_PROVIDER_UNAVAILABLE and 0 credits deducted
    const upFail = await uploadArtifacts([
      { filename: 'unreadable-blur-doc.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(12), category: 'EXPENSE_RECEIPT' },
    ]);
    const failRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upFail.workspaceId,
          checked_categories: ['EXPENSE_RECEIPT'],
          items: upFail.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(failRes.status).toBe(503);

    const walletJson = (await (await walletGet()).json()) as { balances: { accountant: number } };
    expect(walletJson.balances.accountant).toBe(59);
  });

  it('BK-API-05: Duplicate Idempotency-Key replays safely without double credit charge or double YTD rollforward', async () => {
    const up = await uploadArtifacts([
      { filename: 'idem-sales.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(21), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'idem-exp.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(22), category: 'EXPENSE_RECEIPT' },
    ]);
    const idemKey = crypto.randomUUID();
    const payload = {
      workspace_id: up.workspaceId,
      period_start: '2026-11-01',
      period_end: '2026-11-30',
      checked_categories: ['SALES_SERVICE_INVOICE', 'EXPENSE_RECEIPT'],
      items: up.items,
    };

    const res1 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': idemKey },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as { run_id: string; credits_committed: number };
    const prof1 = (await (await profileGet()).json()) as {
      profile: { ytd_gross_sales_centavos: number; ytd_expenses_centavos: number };
    };

    const res2 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': idemKey },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(res2.status).toBe(200);
    const json2 = (await res2.json()) as { idempotent_replay: boolean; run_id: string };
    expect(json2.idempotent_replay).toBe(true);
    expect(json2.run_id).toBe(json1.run_id);

    const walletJson = (await (await walletGet()).json()) as { balances: { accountant: number } };
    expect(walletJson.balances.accountant).toBe(60 - json1.credits_committed);

    const prof2 = (await (await profileGet()).json()) as {
      profile: { ytd_gross_sales_centavos: number; ytd_expenses_centavos: number };
    };
    expect(prof2.profile.ytd_gross_sales_centavos).toBe(prof1.profile.ytd_gross_sales_centavos);
    expect(prof2.profile.ytd_expenses_centavos).toBe(prof1.profile.ytd_expenses_centavos);
  });

  it('BK-API-06: 0-credit inline edit rescales VAT on gross edit, recomputes deliverables, and updates profile incrementally', async () => {
    const up = await uploadArtifacts([
      { filename: 'edit-sales.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(31), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'edit-bank.csv', mimeType: 'text/csv', bytes: makeCsvBytes([['2026-11-15', 'Bank Fee', 'BF-1', '50.00', '0.00', '9950.00']]), category: 'BANK_EWALLET_STATEMENT' },
    ]);

    const runRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: ['SALES_SERVICE_INVOICE', 'BANK_EWALLET_STATEMENT'],
          items: up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as {
      entries: Array<{ id: string; gross_centavos: number }>;
      bank_transactions: Array<{ id: string }>;
    };

    const entryId = runJson.entries[0].id;
    const patchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: entryId,
          patch: {
            merchant_or_counterparty: 'Updated Retail Client Corp',
            gross_centavos: 2_240_000,
          },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      row: { merchant_or_counterparty: string; gross_centavos: number; vatable_sales_centavos: number; vat_amount_centavos: number; math_mismatch: boolean };
      recalculated_summary: { headline_metrics: { gross_sales_centavos: number } };
      deliverables: {
        trial_balance: { adjusted: { is_balanced: boolean } };
        financial_statements: { balance_sheet: { is_balanced: boolean } };
      };
    };
    expect(patchJson.row.merchant_or_counterparty).toBe('Updated Retail Client Corp');
    expect(patchJson.row.gross_centavos).toBe(2_240_000);
    expect(patchJson.row.vatable_sales_centavos).toBe(2_000_000);
    expect(patchJson.row.vat_amount_centavos).toBe(240_000);
    expect(patchJson.row.math_mismatch).toBe(false);
    expect(patchJson.deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(patchJson.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(patchJson.recalculated_summary.headline_metrics.gross_sales_centavos).toBe(2_000_000);

    // Also patch bank_transactions at 0 credits
    const bankPatchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bank_transactions',
          row_id: runJson.bank_transactions[0].id,
          patch: { description: 'Verified InstaPay Transfer Fee' },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(bankPatchRes.status).toBe(200);

    const profAfter = (await (await profileGet()).json()) as {
      profile: { ytd_gross_sales_centavos: number };
    };
    expect(profAfter.profile.ytd_gross_sales_centavos).toBe(2_000_000);

    const walletAfter = (await (await walletGet()).json()) as { balances: { accountant: number } };
    expect(walletAfter.balances.accountant).toBe(58);
  });

  it('BK-API-07: Multi-period rollforward & ₱3,000,000 VAT threshold alert on NON_VAT_8 profile', async () => {
    const db = await getSandboxDb();
    await db.query(
      `UPDATE public.business_profiles SET tax_regime = 'NON_VAT_8' WHERE user_id = $1::uuid`,
      [USER_A],
    );

    const p1Up = await uploadArtifacts([
      {
        filename: 'p1-mkt.csv',
        mimeType: 'text/csv',
        bytes: makeCsvBytes([['2026-10-15', 'Shopee Oct', 'SHP-P1', '0.00', '1800000.00', '1800000.00']]),
        category: 'MARKETPLACE_PAYOUT',
      },
    ]);
    const p1Res = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: p1Up.workspaceId,
          period_start: '2026-10-01',
          period_end: '2026-10-31',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: p1Up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(p1Res.status).toBe(200);

    const prof1 = (await (await profileGet()).json()) as {
      profile: { ytd_gross_sales_centavos: number; vat_threshold_alert: boolean; last_closed_period: string | null };
    };
    expect(prof1.profile.ytd_gross_sales_centavos).toBe(180_000_000);
    expect(prof1.profile.vat_threshold_alert).toBe(false);
    expect(prof1.profile.last_closed_period).toBe('2026-10-31');

    // Period 2 crosses ₱3M threshold without passing explicit opening_balances
    const p2Up = await uploadArtifacts([
      {
        filename: 'p2-mkt.csv',
        mimeType: 'text/csv',
        bytes: makeCsvBytes([['2026-11-15', 'TikTok Nov', 'TT-P2', '0.00', '1400000.00', '3200000.00']]),
        category: 'MARKETPLACE_PAYOUT',
      },
    ]);
    const p2Res = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: p2Up.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: p2Up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(p2Res.status).toBe(200);

    const prof2 = (await (await profileGet()).json()) as {
      profile: { ytd_gross_sales_centavos: number; vat_threshold_alert: boolean; last_closed_period: string | null };
    };
    expect(prof2.profile.ytd_gross_sales_centavos).toBe(320_000_000);
    expect(prof2.profile.vat_threshold_alert).toBe(true);
    expect(prof2.profile.last_closed_period).toBe('2026-11-30');
  });

  it('BK-API-08: Promo expiry blocks run-bookkeeping (403) while 0-credit edits, sanitized CSV/8-sheet XLSX/PDF exports, and IDOR checks work', async () => {
    const up = await uploadArtifacts([
      { filename: 'exp-sales.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(41), category: 'SALES_SERVICE_INVOICE' },
      {
        filename: 'exp-bank.csv',
        mimeType: 'text/csv',
        bytes: makeCsvBytes([['2026-11-15', "=CMD|'/C calc'!A0", 'FORM-1', '0.00', '1500.00', '1500.00']]),
        category: 'BANK_EWALLET_STATEMENT',
      },
    ]);

    const runRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          checked_categories: ['SALES_SERVICE_INVOICE', 'BANK_EWALLET_STATEMENT'],
          items: up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as { entries: Array<{ id: string }> };

    // Expire accountant promo
    const expRes = await walletPost(
      new NextRequest('http://localhost:3000/api/wallet', {
        method: 'POST',
        body: JSON.stringify({ action: 'expire_now', agent_code: 'accountant' }),
      }),
    );
    expect(expRes.status).toBe(200);

    // Post-expiry run-bookkeeping -> 403 PROMO_EXPIRED
    const up2 = await uploadArtifacts([
      { filename: 'blocked.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(42), category: 'EXPENSE_RECEIPT' },
    ]);
    const blockedRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up2.workspaceId,
          checked_categories: ['EXPENSE_RECEIPT'],
          items: up2.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(blockedRes.status).toBe(403);
    const blockedErr = (await blockedRes.json()) as { error: { code: string } };
    expect(blockedErr.error.code).toBe('PROMO_EXPIRED');

    // Post-expiry 0-credit PATCH with formula payload
    const patchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: runJson.entries[0].id,
          patch: { merchant_or_counterparty: '+1+1EvilMerchant' },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(patchRes.status).toBe(200);

    // Post-expiry exports: CSV, 8-sheet XLSX, %PDF-
    const csvRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=csv`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("'+1+1EvilMerchant");

    const xlsxRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=xlsx`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(xlsxRes.status).toBe(200);
    const wb = XLSX.read(Buffer.from(await xlsxRes.arrayBuffer()), { type: 'buffer' });
    expect(wb.SheetNames).toEqual([
      'Executive Report',
      'Journals',
      'General Ledger',
      'Trial Balance',
      'Financial Statements',
      'Bank Reconciliation',
      'BIR RA 11976 Tax',
      'Document Entries',
    ]);
    const entryCells = XLSX.utils
      .sheet_to_json<Array<string | number>>(wb.Sheets['Document Entries'], { header: 1 })
      .flat()
      .map(String);
    expect(entryCells).toContain("'+1+1EvilMerchant");

    const pdfRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=pdf`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(pdfRes.status).toBe(200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(500);

    // IDOR enforcement (USER_B -> 403)
    currentCookieUid = USER_B;
    const idorWs = await workspaceGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(idorWs.status).toBe(403);

    const idorPatch = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: runJson.entries[0].id,
          patch: { merchant_or_counterparty: 'Hijack' },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(idorPatch.status).toBe(403);

    const idorExport = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=pdf`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(idorExport.status).toBe(403);
  });

  it('BK-API-09: Legacy scan-receipts, receipt_rows PATCH, CSV export, and socmed cards remain backward-compatible', async () => {
    const up = await uploadArtifacts([
      { filename: 'legacy-sm.jpg', mimeType: 'image/jpeg', bytes: makeValidJpeg(51), category: 'EXPENSE_RECEIPT' },
    ]);

    const scanRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/scan-receipts', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          artifact_ids: [up.items[0].artifact_id],
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'scan-receipts' }) },
    );
    expect(scanRes.status).toBe(200);
    const scanJson = (await scanRes.json()) as { rows: Array<{ id: string }> };
    expect(scanJson.rows).toHaveLength(1);

    const patchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'receipt_rows',
          row_id: scanJson.rows[0].id,
          patch: { merchant_name: 'Legacy SM Edit' },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(patchRes.status).toBe(200);

    const csvRes = await exportGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/export?format=csv`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(csvRes.status).toBe(200);
    expect(await csvRes.text()).toContain('Legacy SM Edit');

    await seedSachet(USER_A, 30, 'AiSocMed50');
    const socmedRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/socmed/promo-ad-hooks', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          promo_mechanic: 'Payday Buy 1 Take 1',
          product_brief: 'Cold Brew Coffee Bottle',
        }),
      }),
      { params: Promise.resolve({ agent: 'socmed', card: 'promo-ad-hooks' }) },
    );
    expect(socmedRes.status).toBe(200);
  });

  it('BK-API-10: MARKETPLACE_PAYOUT image preserves marketplace_fee_centavos (280,000) and ewallet balance (4,200,000) across benign PATCH /rows', async () => {
    const up = await uploadArtifacts([
      {
        filename: 'shopee-payout.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(61),
        category: 'MARKETPLACE_PAYOUT',
      },
    ]);

    const runRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as {
      entries: Array<{ id: string; gross_centavos: number; marketplace_fee_centavos?: number }>;
      deliverables: {
        financial_statements: {
          income_statement: { total_operating_expenses_centavos: number };
        };
        profile_rollforward: { ewallet_balance_centavos: number };
      };
    };
    expect(runJson.entries).toHaveLength(1);
    expect(runJson.entries[0].gross_centavos).toBe(4_480_000);
    expect(runJson.entries[0].marketplace_fee_centavos).toBe(280_000);
    expect(runJson.deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(280_000);
    expect(runJson.deliverables.profile_rollforward.ewallet_balance_centavos).toBe(4_200_000);

    // Benign PATCH changing only merchant_or_counterparty must hydrate and preserve marketplace_fee_centavos
    const patchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: runJson.entries[0].id,
          patch: { merchant_or_counterparty: 'Shopee PH Verified Settlement' },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      row: { merchant_or_counterparty: string; marketplace_fee_centavos?: number };
      deliverables: {
        trial_balance: { adjusted: { is_balanced: boolean } };
        financial_statements: {
          income_statement: { total_operating_expenses_centavos: number };
          balance_sheet: { is_balanced: boolean };
        };
        profile_rollforward: { ewallet_balance_centavos: number };
      };
    };
    expect(patchJson.row.merchant_or_counterparty).toBe('Shopee PH Verified Settlement');
    expect(patchJson.row.marketplace_fee_centavos).toBe(280_000);
    expect(patchJson.deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(patchJson.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(patchJson.deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(280_000);
    expect(patchJson.deliverables.profile_rollforward.ewallet_balance_centavos).toBe(4_200_000);

    const profJson = (await (await profileGet()).json()) as {
      profile: { ytd_expenses_centavos: number; ewallet_balance_centavos: number };
    };
    expect(profJson.profile.ytd_expenses_centavos).toBe(280_000);
    expect(profJson.profile.ewallet_balance_centavos).toBe(4_200_000);

    const wsRes = await workspaceGet(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}`),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(wsRes.status).toBe(200);
    const wsJson = (await wsRes.json()) as {
      bookkeeping_entries: Array<{ marketplace_fee_centavos?: number }>;
    };
    expect(wsJson.bookkeeping_entries[0].marketplace_fee_centavos).toBe(280_000);

    // Explicit PATCH updating marketplace_fee_centavos also persists and recomputes
    const feePatchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: runJson.entries[0].id,
          patch: { marketplace_fee_centavos: 180_000 },
        }),
      }),
      { params: Promise.resolve({ id: up.workspaceId }) },
    );
    expect(feePatchRes.status).toBe(200);
    const feePatchJson = (await feePatchRes.json()) as {
      row: { marketplace_fee_centavos?: number };
      deliverables: {
        financial_statements: {
          income_statement: { total_operating_expenses_centavos: number };
        };
        profile_rollforward: { ewallet_balance_centavos: number };
      };
    };
    expect(feePatchJson.row.marketplace_fee_centavos).toBe(180_000);
    expect(feePatchJson.deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(180_000);
    expect(feePatchJson.deliverables.profile_rollforward.ewallet_balance_centavos).toBe(4_300_000);
  });

  it('BK-API-11: Malformed PATCH /rows returns 400 BAD_REQUEST instead of leaking PostgreSQL 500 errors', async () => {
    const up = await uploadArtifacts([
      {
        filename: 'val-sales.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(71),
        category: 'SALES_SERVICE_INVOICE',
      },
      {
        filename: 'val-bank.csv',
        mimeType: 'text/csv',
        bytes: makeCsvBytes([['2026-11-15', 'BPI Deposit', 'DEP-1', '0.00', '1000.00', '1000.00']]),
        category: 'BANK_EWALLET_STATEMENT',
      },
    ]);

    const runRes = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up.workspaceId,
          checked_categories: ['SALES_SERVICE_INVOICE', 'BANK_EWALLET_STATEMENT'],
          items: up.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as {
      entries: Array<{ id: string }>;
      bank_transactions: Array<{ id: string }>;
    };

    const invalidEntryPatches: Array<Record<string, unknown>> = [
      { coa_code: '9999' },
      { transaction_date: 'not-a-date' },
      { transaction_date: '2026-02-31' },
      { payment_channel: 'BITCOIN' },
      { document_category: 'UNKNOWN_CAT' },
      { flow_direction: 'SIDEWAYS' },
      { gross_centavos: -100 },
    ];

    for (const patch of invalidEntryPatches) {
      const res = await rowsPatch(
        new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
          method: 'PATCH',
          body: JSON.stringify({
            table: 'bookkeeping_entries',
            row_id: runJson.entries[0].id,
            patch,
          }),
        }),
        { params: Promise.resolve({ id: up.workspaceId }) },
      );
      expect(res.status, `Expected 400 for patch ${JSON.stringify(patch)}`).toBe(400);
      const errJson = (await res.json()) as { error: { code: string } };
      expect(errJson.error.code).toBe('BAD_REQUEST');
    }

    for (const patch of [
      { transaction_date: '2026-02-31' },
      { match_status: 'INVALID_STATUS' },
    ]) {
      const res = await rowsPatch(
        new NextRequest(`http://localhost:3000/api/workspaces/${up.workspaceId}/rows`, {
          method: 'PATCH',
          body: JSON.stringify({
            table: 'bank_transactions',
            row_id: runJson.bank_transactions[0].id,
            patch,
          }),
        }),
        { params: Promise.resolve({ id: up.workspaceId }) },
      );
      expect(res.status).toBe(400);
      const errJson = (await res.json()) as { error: { code: string } };
      expect(errJson.error.code).toBe('BAD_REQUEST');
    }
  });

  it('BK-API-12: Repeat run-bookkeeping into the same workspace_id avoids double/triple-counting in deliverables, profile YTD, and subsequent PATCH /rows', async () => {
    const up1 = await uploadArtifacts([
      {
        filename: 'shopee-payout-r1.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(81),
        category: 'MARKETPLACE_PAYOUT',
      },
    ]);

    const run1Res = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up1.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: up1.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(run1Res.status).toBe(200);
    const run1Json = (await run1Res.json()) as {
      entries: Array<{ id: string }>;
      deliverables: {
        financial_statements: {
          income_statement: { net_sales_centavos: number; total_operating_expenses_centavos: number };
        };
        profile_rollforward: { ewallet_balance_centavos: number };
      };
    };
    expect(run1Json.deliverables.financial_statements.income_statement.net_sales_centavos).toBe(4_000_000);
    expect(run1Json.deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(280_000);
    expect(run1Json.deliverables.profile_rollforward.ewallet_balance_centavos).toBe(4_200_000);

    // 2nd run-bookkeeping into the SAME workspace_id
    const up2 = await uploadArtifacts(
      [
        {
          filename: 'lazada-payout-r2.jpg',
          mimeType: 'image/jpeg',
          bytes: makeValidJpeg(82),
          category: 'MARKETPLACE_PAYOUT',
        },
      ],
      up1.workspaceId,
    );
    expect(up2.workspaceId).toBe(up1.workspaceId);

    const run2Res = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: up1.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: up2.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(run2Res.status).toBe(200);
    const run2Json = (await run2Res.json()) as {
      entries: Array<{ id: string; marketplace_fee_centavos?: number }>;
      deliverables: {
        trial_balance: { adjusted: { is_balanced: boolean } };
        financial_statements: {
          income_statement: { net_sales_centavos: number; total_operating_expenses_centavos: number };
          balance_sheet: { is_balanced: boolean };
        };
        profile_rollforward: { ewallet_balance_centavos: number };
      };
    };
    expect(run2Json.deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(run2Json.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(run2Json.deliverables.financial_statements.income_statement.net_sales_centavos).toBe(8_000_000);
    expect(run2Json.deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(560_000);
    expect(run2Json.deliverables.profile_rollforward.ewallet_balance_centavos).toBe(8_400_000);

    const profAfterRun2 = (await (await profileGet()).json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        ewallet_balance_centavos: number;
      };
    };
    expect(profAfterRun2.profile.ytd_gross_sales_centavos).toBe(8_000_000);
    expect(profAfterRun2.profile.ytd_expenses_centavos).toBe(560_000);
    expect(profAfterRun2.profile.ewallet_balance_centavos).toBe(8_400_000);

    // 0-credit PATCH on Run 2's entry must adjust by exact incremental delta without losing Entry 1's fee
    const patchRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${up1.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: run2Json.entries[0].id,
          patch: { marketplace_fee_centavos: 180_000 },
        }),
      }),
      { params: Promise.resolve({ id: up1.workspaceId }) },
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      deliverables: {
        trial_balance: { adjusted: { is_balanced: boolean } };
        financial_statements: {
          income_statement: { net_sales_centavos: number; total_operating_expenses_centavos: number };
          balance_sheet: { is_balanced: boolean };
        };
        profile_rollforward: { ewallet_balance_centavos: number };
      };
    };
    expect(patchJson.deliverables.trial_balance.adjusted.is_balanced).toBe(true);
    expect(patchJson.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);
    expect(patchJson.deliverables.financial_statements.income_statement.net_sales_centavos).toBe(8_000_000);
    expect(patchJson.deliverables.financial_statements.income_statement.total_operating_expenses_centavos).toBe(460_000);
    expect(patchJson.deliverables.profile_rollforward.ewallet_balance_centavos).toBe(8_500_000);

    const profAfterPatch = (await (await profileGet()).json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        ewallet_balance_centavos: number;
      };
    };
    expect(profAfterPatch.profile.ytd_gross_sales_centavos).toBe(8_000_000);
    expect(profAfterPatch.profile.ytd_expenses_centavos).toBe(460_000);
    expect(profAfterPatch.profile.ewallet_balance_centavos).toBe(8_500_000);
  });

  it('BK-API-13: Interleaved multi-workspace repeat runs (A1 -> B1 -> A2 -> C1) and subsequent PATCH /rows preserve balances, last_closed_period, prior_ytd, and carried_forward_balances', async () => {
    // A1 [Oct, MARKETPLACE_PAYOUT -> e-wallet 4.2M, sales 4.0M, opex 280k]
    const upA1 = await uploadArtifacts([
      {
        filename: 'wsA-oct-r1.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(91),
        category: 'MARKETPLACE_PAYOUT',
      },
    ]);
    const resA1 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upA1.workspaceId,
          period_start: '2026-10-01',
          period_end: '2026-10-31',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: upA1.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(resA1.status).toBe(200);

    // B1 [Nov, POS_Z_READING -> cash 2.24M, sales 2.0M, opex 0]
    const upB1 = await uploadArtifacts([
      {
        filename: 'wsB-nov-pos.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(92),
        category: 'POS_Z_READING',
      },
    ]);
    const resB1 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upB1.workspaceId,
          period_start: '2026-11-01',
          period_end: '2026-11-30',
          checked_categories: ['POS_Z_READING'],
          items: upB1.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(resB1.status).toBe(200);

    // A2 [Oct repeat in Workspace A -> e-wallet +4.2M, sales +4.0M, opex +280k]
    const upA2 = await uploadArtifacts(
      [
        {
          filename: 'wsA-oct-r2.jpg',
          mimeType: 'image/jpeg',
          bytes: makeValidJpeg(93),
          category: 'MARKETPLACE_PAYOUT',
        },
      ],
      upA1.workspaceId,
    );
    expect(upA2.workspaceId).toBe(upA1.workspaceId);

    const resA2 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upA1.workspaceId,
          period_start: '2026-10-01',
          period_end: '2026-10-31',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: upA2.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(resA2.status).toBe(200);
    const jsonA2 = (await resA2.json()) as {
      deliverables: {
        bir_tax_compliance: {
          income_tax_summary: { prior_ytd_gross_sales_centavos: number };
        };
        profile_rollforward: { ytd_gross_sales_centavos: number };
      };
    };
    expect(jsonA2.deliverables.bir_tax_compliance.income_tax_summary.prior_ytd_gross_sales_centavos).toBe(2_000_000);
    expect(jsonA2.deliverables.profile_rollforward.ytd_gross_sales_centavos).toBe(10_000_000);

    const profAfterA2 = (await (await profileGet()).json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        cash_on_hand_centavos: number;
        ewallet_balance_centavos: number;
        last_closed_period: string | null;
        carried_forward_balances: {
          ytd_gross_sales_centavos?: number;
          ytd_expenses_centavos?: number;
          ytd_net_income_centavos?: number;
          cash_on_hand_centavos?: number;
          ewallet_balance_centavos?: number;
          last_period_end?: string | null;
        };
      };
    };
    expect(profAfterA2.profile.ytd_gross_sales_centavos).toBe(10_000_000);
    expect(profAfterA2.profile.ytd_expenses_centavos).toBe(560_000);
    expect(profAfterA2.profile.cash_on_hand_centavos).toBe(2_240_000);
    expect(profAfterA2.profile.ewallet_balance_centavos).toBe(8_400_000);
    expect(profAfterA2.profile.last_closed_period).toBe('2026-11-30');
    expect(profAfterA2.profile.carried_forward_balances.ytd_gross_sales_centavos).toBe(10_000_000);
    expect(profAfterA2.profile.carried_forward_balances.ytd_expenses_centavos).toBe(560_000);
    expect(profAfterA2.profile.carried_forward_balances.ytd_net_income_centavos).toBe(9_440_000);
    expect(profAfterA2.profile.carried_forward_balances.cash_on_hand_centavos).toBe(2_240_000);
    expect(profAfterA2.profile.carried_forward_balances.ewallet_balance_centavos).toBe(8_400_000);
    expect(profAfterA2.profile.carried_forward_balances.last_period_end).toBe('2026-11-30');

    // C1 [Dec, MARKETPLACE_PAYOUT -> e-wallet +4.2M, sales +4.0M, opex +280k]
    const upC1 = await uploadArtifacts([
      {
        filename: 'wsC-dec-r1.jpg',
        mimeType: 'image/jpeg',
        bytes: makeValidJpeg(94),
        category: 'MARKETPLACE_PAYOUT',
      },
    ]);
    const resC1 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upC1.workspaceId,
          period_start: '2026-12-01',
          period_end: '2026-12-31',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: upC1.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(resC1.status).toBe(200);
    const jsonC1 = (await resC1.json()) as {
      deliverables: {
        bir_tax_compliance: {
          income_tax_summary: { prior_ytd_gross_sales_centavos: number };
        };
        profile_rollforward: { ytd_gross_sales_centavos: number };
        financial_statements: { balance_sheet: { is_balanced: boolean } };
      };
    };
    expect(jsonC1.deliverables.bir_tax_compliance.income_tax_summary.prior_ytd_gross_sales_centavos).toBe(10_000_000);
    expect(jsonC1.deliverables.profile_rollforward.ytd_gross_sales_centavos).toBe(14_000_000);
    expect(jsonC1.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);

    const profAfterC1 = (await (await profileGet()).json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        cash_on_hand_centavos: number;
        ewallet_balance_centavos: number;
        last_closed_period: string | null;
      };
    };
    expect(profAfterC1.profile.ytd_gross_sales_centavos).toBe(14_000_000);
    expect(profAfterC1.profile.cash_on_hand_centavos).toBe(2_240_000);
    expect(profAfterC1.profile.ewallet_balance_centavos).toBe(12_600_000);
    expect(profAfterC1.profile.last_closed_period).toBe('2026-12-31');

    // A3 + PATCH /rows on Workspace A after C1 verifies offset preservation across subsequent repeats and edits
    const upA3 = await uploadArtifacts(
      [
        {
          filename: 'wsA-oct-r3.jpg',
          mimeType: 'image/jpeg',
          bytes: makeValidJpeg(95),
          category: 'MARKETPLACE_PAYOUT',
        },
      ],
      upA1.workspaceId,
    );
    const resA3 = await agentCardPost(
      new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          workspace_id: upA1.workspaceId,
          period_start: '2026-10-01',
          period_end: '2026-10-31',
          checked_categories: ['MARKETPLACE_PAYOUT'],
          items: upA3.items,
        }),
      }),
      { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
    );
    expect(resA3.status).toBe(200);
    const jsonA3 = (await resA3.json()) as { entries: Array<{ id: string }> };

    const patchA3Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${upA1.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: jsonA3.entries[0].id,
          patch: { marketplace_fee_centavos: 180_000 },
        }),
      }),
      { params: Promise.resolve({ id: upA1.workspaceId }) },
    );
    expect(patchA3Res.status).toBe(200);

    const profAfterPatchA3 = (await (await profileGet()).json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        cash_on_hand_centavos: number;
        ewallet_balance_centavos: number;
        last_closed_period: string | null;
        carried_forward_balances: {
          cash_on_hand_centavos?: number;
          ewallet_balance_centavos?: number;
          ytd_gross_sales_centavos?: number;
          last_period_end?: string | null;
        };
      };
    };
    expect(profAfterPatchA3.profile.ytd_gross_sales_centavos).toBe(18_000_000);
    expect(profAfterPatchA3.profile.ytd_expenses_centavos).toBe(1_020_000);
    expect(profAfterPatchA3.profile.cash_on_hand_centavos).toBe(2_240_000);
    expect(profAfterPatchA3.profile.ewallet_balance_centavos).toBe(16_900_000);
    expect(profAfterPatchA3.profile.last_closed_period).toBe('2026-12-31');
    expect(profAfterPatchA3.profile.carried_forward_balances.cash_on_hand_centavos).toBe(2_240_000);
    expect(profAfterPatchA3.profile.carried_forward_balances.ewallet_balance_centavos).toBe(16_900_000);
    expect(profAfterPatchA3.profile.carried_forward_balances.ytd_gross_sales_centavos).toBe(18_000_000);
    expect(profAfterPatchA3.profile.carried_forward_balances.last_period_end).toBe('2026-12-31');
  });

  it('BK-API-14: Regression suite for BUG-5B (prior_ytd_* preserved on PATCH), BUG-5A (non-latest PATCH syncs profile & carried_forward_balances), and BUG-6 (same-period non-cash offsets)', async () => {
    const resetScenario = async () => {
      resetRateLimitStoreForTests();
      await resetSandboxDbForTests();
      const db = await getSandboxDb();
      await ensureAuthUser(db, USER_A, DEFAULT_SANDBOX_EMAIL);
      await ensureAuthUser(db, USER_B, 'userb@tingi.test');
      await db.query(
        `INSERT INTO public.business_profiles (user_id, business_name, tin, tax_regime)
         VALUES ($1::uuid, 'Palod Demo Trading Corp', '123-456-789-000', 'VAT_12')`,
        [USER_A],
      );
      await seedSachet(USER_A, 60, 'AiAccountant50');
    };

    const runPeriod = async (params: {
      filename: string;
      salt: number;
      category: DocumentCategoryCode;
      periodStart: string;
      periodEnd: string;
      workspaceId?: string;
    }) => {
      const up = await uploadArtifacts(
        [
          {
            filename: params.filename,
            mimeType: 'image/jpeg',
            bytes: makeValidJpeg(params.salt),
            category: params.category,
          },
        ],
        params.workspaceId,
      );
      const res = await agentCardPost(
        new NextRequest('http://localhost:3000/api/agents/accountant/run-bookkeeping', {
          method: 'POST',
          headers: { 'idempotency-key': crypto.randomUUID() },
          body: JSON.stringify({
            workspace_id: up.workspaceId,
            period_start: params.periodStart,
            period_end: params.periodEnd,
            checked_categories: [params.category],
            items: up.items,
          }),
        }),
        { params: Promise.resolve({ agent: 'accountant', card: 'run-bookkeeping' }) },
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        run_id: string;
        entries: Array<{ id: string }>;
        deliverables: {
          bir_tax_compliance: {
            income_tax_summary: { prior_ytd_gross_sales_centavos: number };
          };
          profile_rollforward: {
            ytd_gross_sales_centavos: number;
            cash_on_hand_centavos: number;
            ewallet_balance_centavos: number;
          };
          financial_statements: { balance_sheet: { is_balanced: boolean } };
        };
      };
      return { workspaceId: up.workspaceId, json };
    };

    // -------------------------------------------------------------------------
    // 1. BUG-5B: Sequential A1 (4.0M) -> B1 (2.0M) -> PATCH B1 (+1.0M) preserves prior_ytd_gross_sales_centavos = 4_000_000
    // -------------------------------------------------------------------------
    await runPeriod({
      filename: 'b5b-a1.jpg',
      salt: 101,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    const b1Seq = await runPeriod({
      filename: 'b5b-b1.jpg',
      salt: 102,
      category: 'POS_Z_READING',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });
    const patchB1SeqRes = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${b1Seq.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: b1Seq.json.entries[0].id,
          patch: {
            gross_centavos: 3_360_000,
            vatable_sales_centavos: 3_000_000,
            vat_amount_centavos: 360_000,
          },
        }),
      }),
      { params: Promise.resolve({ id: b1Seq.workspaceId }) },
    );
    expect(patchB1SeqRes.status).toBe(200);
    const patchB1SeqJson = (await patchB1SeqRes.json()) as {
      deliverables: {
        bir_tax_compliance: {
          income_tax_summary: { prior_ytd_gross_sales_centavos: number };
        };
        profile_rollforward: {
          ytd_gross_sales_centavos: number;
          cash_on_hand_centavos: number;
        };
      };
    };
    expect(
      patchB1SeqJson.deliverables.bir_tax_compliance.income_tax_summary.prior_ytd_gross_sales_centavos,
    ).toBe(4_000_000);
    expect(patchB1SeqJson.deliverables.profile_rollforward.ytd_gross_sales_centavos).toBe(7_000_000);
    expect(patchB1SeqJson.deliverables.profile_rollforward.cash_on_hand_centavos).toBe(3_360_000);

    // -------------------------------------------------------------------------
    // 2. BUG-5A: Interleaved A1 -> B1 [POS cash 2.24M] -> A2 -> PATCH B1 (+1.0M sales, +1.12M cash) -> C1
    //            and subsequent PATCH A2 after C1 (fee 280k -> 180k)
    // -------------------------------------------------------------------------
    await resetScenario();
    const wsA = await runPeriod({
      filename: 'b5a-a1.jpg',
      salt: 111,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    const wsB = await runPeriod({
      filename: 'b5a-b1.jpg',
      salt: 112,
      category: 'POS_Z_READING',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });
    const wsA2 = await runPeriod({
      filename: 'b5a-a2.jpg',
      salt: 113,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      workspaceId: wsA.workspaceId,
    });

    // PATCH non-latest workspace B1 (+1.0M sales, +1.12M cash) while profile.last_bookkeeping_run_id === A2
    const patchB1Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${wsB.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: wsB.json.entries[0].id,
          patch: {
            gross_centavos: 3_360_000,
            vatable_sales_centavos: 3_000_000,
            vat_amount_centavos: 360_000,
          },
        }),
      }),
      { params: Promise.resolve({ id: wsB.workspaceId }) },
    );
    expect(patchB1Res.status).toBe(200);

    const profAfterPatchB1 = (await (await profileGet()).json()) as {
      profile: {
        cash_on_hand_centavos: number;
        ewallet_balance_centavos: number;
        ytd_gross_sales_centavos: number;
        last_closed_period: string | null;
        carried_forward_balances: {
          cash_on_hand_centavos?: number;
          ewallet_balance_centavos?: number;
          ytd_gross_sales_centavos?: number;
          last_period_end?: string | null;
        };
      };
    };
    expect(profAfterPatchB1.profile.cash_on_hand_centavos).toBe(3_360_000);
    expect(profAfterPatchB1.profile.ewallet_balance_centavos).toBe(8_400_000);
    expect(profAfterPatchB1.profile.ytd_gross_sales_centavos).toBe(11_000_000);
    expect(profAfterPatchB1.profile.last_closed_period).toBe('2026-11-30');
    expect(profAfterPatchB1.profile.carried_forward_balances.cash_on_hand_centavos).toBe(3_360_000);
    expect(profAfterPatchB1.profile.carried_forward_balances.ytd_gross_sales_centavos).toBe(11_000_000);
    expect(profAfterPatchB1.profile.carried_forward_balances.last_period_end).toBe('2026-11-30');

    // Subsequent C1 inherits updated prior_ytd (11.0M) and cash (3.36M)
    const wsC = await runPeriod({
      filename: 'b5a-c1.jpg',
      salt: 114,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
    });
    expect(wsC.json.deliverables.bir_tax_compliance.income_tax_summary.prior_ytd_gross_sales_centavos).toBe(
      11_000_000,
    );
    expect(wsC.json.deliverables.profile_rollforward.ytd_gross_sales_centavos).toBe(15_000_000);
    expect(wsC.json.deliverables.profile_rollforward.cash_on_hand_centavos).toBe(3_360_000);
    expect(wsC.json.deliverables.financial_statements.balance_sheet.is_balanced).toBe(true);

    // PATCH non-latest A2 after C1 (marketplace fee 280k -> 180k, opex -100k, ewallet +100k)
    const patchA2Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${wsA.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: wsA2.json.entries[0].id,
          patch: { marketplace_fee_centavos: 180_000 },
        }),
      }),
      { params: Promise.resolve({ id: wsA.workspaceId }) },
    );
    expect(patchA2Res.status).toBe(200);
    const profAfterPatchA2 = (await (await profileGet()).json()) as {
      profile: {
        ytd_expenses_centavos: number;
        ewallet_balance_centavos: number;
        cash_on_hand_centavos: number;
        last_closed_period: string | null;
        carried_forward_balances: {
          ytd_expenses_centavos?: number;
          ewallet_balance_centavos?: number;
          cash_on_hand_centavos?: number;
        };
      };
    };
    expect(profAfterPatchA2.profile.ytd_expenses_centavos).toBe(740_000);
    expect(profAfterPatchA2.profile.ewallet_balance_centavos).toBe(12_700_000);
    expect(profAfterPatchA2.profile.cash_on_hand_centavos).toBe(3_360_000);
    expect(profAfterPatchA2.profile.last_closed_period).toBe('2026-12-31');
    expect(profAfterPatchA2.profile.carried_forward_balances.ytd_expenses_centavos).toBe(740_000);
    expect(profAfterPatchA2.profile.carried_forward_balances.ewallet_balance_centavos).toBe(12_700_000);
    expect(profAfterPatchA2.profile.carried_forward_balances.cash_on_hand_centavos).toBe(3_360_000);

    // -------------------------------------------------------------------------
    // 3. BUG-6: Same-period non-cash A1 [Oct] -> B1 [Oct, INVENTORY_FIXED_ASSET] -> A2 [Oct] -> A3 [Oct]
    // -------------------------------------------------------------------------
    await resetScenario();
    const b6A1 = await runPeriod({
      filename: 'b6-a1.jpg',
      salt: 121,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    await runPeriod({
      filename: 'b6-b1-depreciation.jpg',
      salt: 122,
      category: 'INVENTORY_FIXED_ASSET',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    await runPeriod({
      filename: 'b6-a2.jpg',
      salt: 123,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      workspaceId: b6A1.workspaceId,
    });
    await runPeriod({
      filename: 'b6-a3.jpg',
      salt: 124,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      workspaceId: b6A1.workspaceId,
    });

    const profAfterB6A3 = (await (await profileGet()).json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        ewallet_balance_centavos: number;
        carried_forward_balances: {
          accumulated_depreciation_centavos?: number;
          ewallet_balance_centavos?: number;
          ytd_gross_sales_centavos?: number;
          ytd_expenses_centavos?: number;
        };
      };
    };
    expect(profAfterB6A3.profile.ytd_gross_sales_centavos).toBe(12_000_000);
    expect(profAfterB6A3.profile.ytd_expenses_centavos).toBe(1_090_000);
    expect(profAfterB6A3.profile.ewallet_balance_centavos).toBe(12_600_000);
    expect(profAfterB6A3.profile.carried_forward_balances.accumulated_depreciation_centavos).toBe(
      250_000,
    );
    expect(profAfterB6A3.profile.carried_forward_balances.ewallet_balance_centavos).toBe(12_600_000);
    expect(profAfterB6A3.profile.carried_forward_balances.ytd_gross_sales_centavos).toBe(12_000_000);
    expect(profAfterB6A3.profile.carried_forward_balances.ytd_expenses_centavos).toBe(1_090_000);

    // -------------------------------------------------------------------------
    // 4. BUG-5A Follow-up (Finding 1): A1 -> B1 -> PATCH A1 (non-latest) -> PATCH B1 (latest)
    //    preserves PATCH A1's ewallet balance update on top-level profile and carried_forward_balances
    // -------------------------------------------------------------------------
    await resetScenario();
    const f1A1 = await runPeriod({
      filename: 'f1-a1.jpg',
      salt: 131,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    const f1B1 = await runPeriod({
      filename: 'f1-b1.jpg',
      salt: 132,
      category: 'POS_Z_READING',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });

    // PATCH non-latest A1 (marketplace_fee 280k -> 180k, ewallet +100k -> 4_300_000)
    const f1PatchA1Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${f1A1.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: f1A1.json.entries[0].id,
          patch: { marketplace_fee_centavos: 180_000 },
        }),
      }),
      { params: Promise.resolve({ id: f1A1.workspaceId }) },
    );
    expect(f1PatchA1Res.status).toBe(200);

    // PATCH latest B1 (gross 2.24M -> 3.36M, cash +1.12M -> 3_360_000, sales +1.0M)
    const f1PatchB1Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${f1B1.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: f1B1.json.entries[0].id,
          patch: {
            gross_centavos: 3_360_000,
            vatable_sales_centavos: 3_000_000,
            vat_amount_centavos: 360_000,
          },
        }),
      }),
      { params: Promise.resolve({ id: f1B1.workspaceId }) },
    );
    expect(f1PatchB1Res.status).toBe(200);

    const profAfterF1PatchB1 = (await (await profileGet()).json()) as {
      profile: {
        cash_on_hand_centavos: number;
        ewallet_balance_centavos: number;
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        last_closed_period: string | null;
        carried_forward_balances: {
          cash_on_hand_centavos?: number;
          ewallet_balance_centavos?: number;
          ytd_gross_sales_centavos?: number;
          ytd_expenses_centavos?: number;
          last_period_end?: string | null;
        };
      };
    };
    expect(profAfterF1PatchB1.profile.ewallet_balance_centavos).toBe(4_300_000);
    expect(profAfterF1PatchB1.profile.carried_forward_balances.ewallet_balance_centavos).toBe(
      4_300_000,
    );
    expect(profAfterF1PatchB1.profile.cash_on_hand_centavos).toBe(3_360_000);
    expect(profAfterF1PatchB1.profile.carried_forward_balances.cash_on_hand_centavos).toBe(
      3_360_000,
    );
    expect(profAfterF1PatchB1.profile.ytd_gross_sales_centavos).toBe(7_000_000);
    expect(profAfterF1PatchB1.profile.ytd_expenses_centavos).toBe(180_000);
    expect(profAfterF1PatchB1.profile.carried_forward_balances.ytd_gross_sales_centavos).toBe(
      7_000_000,
    );
    expect(profAfterF1PatchB1.profile.carried_forward_balances.ytd_expenses_centavos).toBe(
      180_000,
    );
    expect(profAfterF1PatchB1.profile.last_closed_period).toBe('2026-11-30');

    // -------------------------------------------------------------------------
    // 5. BUG-5A Follow-up (Interleaved): A1 -> B1 -> A2 -> PATCH B1 (non-latest) -> PATCH A2 (latest)
    //    preserves PATCH B1's cash update while updating A2's ewallet balance
    // -------------------------------------------------------------------------
    await resetScenario();
    const f1iWsA = await runPeriod({
      filename: 'f1i-a1.jpg',
      salt: 141,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    const f1iWsB = await runPeriod({
      filename: 'f1i-b1.jpg',
      salt: 142,
      category: 'POS_Z_READING',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });
    const f1iWsA2 = await runPeriod({
      filename: 'f1i-a2.jpg',
      salt: 143,
      category: 'MARKETPLACE_PAYOUT',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      workspaceId: f1iWsA.workspaceId,
    });

    // PATCH non-latest B1 (cash 2.24M -> 3.36M, sales +1.0M)
    const f1iPatchB1Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${f1iWsB.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: f1iWsB.json.entries[0].id,
          patch: {
            gross_centavos: 3_360_000,
            vatable_sales_centavos: 3_000_000,
            vat_amount_centavos: 360_000,
          },
        }),
      }),
      { params: Promise.resolve({ id: f1iWsB.workspaceId }) },
    );
    expect(f1iPatchB1Res.status).toBe(200);

    // PATCH latest A2 (marketplace_fee 280k -> 180k, ewallet +100k -> 8_500_000)
    const f1iPatchA2Res = await rowsPatch(
      new NextRequest(`http://localhost:3000/api/workspaces/${f1iWsA.workspaceId}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          table: 'bookkeeping_entries',
          row_id: f1iWsA2.json.entries[0].id,
          patch: { marketplace_fee_centavos: 180_000 },
        }),
      }),
      { params: Promise.resolve({ id: f1iWsA.workspaceId }) },
    );
    expect(f1iPatchA2Res.status).toBe(200);

    const profAfterF1iPatchA2 = (await (await profileGet()).json()) as {
      profile: {
        cash_on_hand_centavos: number;
        ewallet_balance_centavos: number;
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        last_closed_period: string | null;
        carried_forward_balances: {
          cash_on_hand_centavos?: number;
          ewallet_balance_centavos?: number;
          ytd_gross_sales_centavos?: number;
          ytd_expenses_centavos?: number;
          last_period_end?: string | null;
        };
      };
    };
    expect(profAfterF1iPatchA2.profile.cash_on_hand_centavos).toBe(3_360_000);
    expect(profAfterF1iPatchA2.profile.carried_forward_balances.cash_on_hand_centavos).toBe(
      3_360_000,
    );
    expect(profAfterF1iPatchA2.profile.ewallet_balance_centavos).toBe(8_500_000);
    expect(profAfterF1iPatchA2.profile.carried_forward_balances.ewallet_balance_centavos).toBe(
      8_500_000,
    );
    expect(profAfterF1iPatchA2.profile.ytd_gross_sales_centavos).toBe(11_000_000);
    expect(profAfterF1iPatchA2.profile.ytd_expenses_centavos).toBe(460_000);
    expect(profAfterF1iPatchA2.profile.last_closed_period).toBe('2026-11-30');
    expect(profAfterF1iPatchA2.profile.carried_forward_balances.last_period_end).toBe(
      '2026-11-30',
    );
  });
});
