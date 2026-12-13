import crypto from 'node:crypto';
import fs from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { runStaticHygieneChecks } from './static-hygiene';

const ALL_DOCUMENT_CATEGORIES = [
  'SALES_SERVICE_INVOICE',
  'OFFICIAL_COLLECTION_RECEIPT',
  'POS_Z_READING',
  'MARKETPLACE_PAYOUT',
  'SUPPLIER_BILL_INVOICE',
  'EXPENSE_RECEIPT',
  'UTILITY_RENT_TELECOM',
  'PAYROLL_STATUTORY_PROOF',
  'BANK_EWALLET_STATEMENT',
  'INVENTORY_FIXED_ASSET',
  'PRIOR_TAX_OPENING_BALANCE',
] as const;

type DocumentCategoryCode = (typeof ALL_DOCUMENT_CATEGORIES)[number];

const EXPECTED_XLSX_SHEETS = [
  'Executive Report',
  'Journals',
  'General Ledger',
  'Trial Balance',
  'Financial Statements',
  'Bank Reconciliation',
  'BIR RA 11976 Tax',
  'Document Entries',
] as const;

const DELIVERABLE_TABS = [
  'deliverable-tab-executive',
  'deliverable-tab-journals',
  'deliverable-tab-ledger',
  'deliverable-tab-statements',
  'deliverable-tab-recon',
  'deliverable-tab-tax',
  'deliverable-tab-entries',
] as const;

const MINIMAL_JPEG_BASE = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
  0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

function makeValidJpeg(saltByte: number): Buffer {
  const prefix = MINIMAL_JPEG_BASE.subarray(0, MINIMAL_JPEG_BASE.length - 2);
  return Buffer.concat([prefix, Buffer.from([0xff, 0xfe, 0x00, 0x03, saltByte & 0xff, 0xff, 0xd9])]);
}

async function makeValidPdf(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    doc.addPage([300, 400]);
  }
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

function makeEncryptedPdfBytes(): Buffer {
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

function makeCsvBuffer(rows: Array<[string, string, string, string, string, string]>): Buffer {
  const header = 'transaction_date,description,reference_no,debit_php,credit_php,running_balance_php';
  const lines = [header, ...rows.map((r) => r.join(','))];
  return Buffer.from(lines.join('\n'), 'utf8');
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow at ${contextLabel}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

async function assertBoxInsideMobileViewport(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} boundingBox missing`).toBeTruthy();
  expect(box!.x, `${label} x < 0`).toBeGreaterThanOrEqual(0);
  expect(box!.y, `${label} y < 0`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} overflows right edge 375px`).toBeLessThanOrEqual(375);
  expect(box!.y + box!.height, `${label} overflows bottom edge 812px`).toBeLessThanOrEqual(812);
}

async function ensureCategoryChecked(page: Page, category: DocumentCategoryCode) {
  const checkbox = page.getByTestId(`doc-check-${category}`);
  await expect(checkbox).toBeVisible();
  const ariaChecked = await checkbox.getAttribute('aria-checked');
  if (ariaChecked === 'true') return;
  if (ariaChecked === null) {
    const isChecked = await checkbox.isChecked().catch(() => false);
    if (isChecked) return;
  }
  await checkbox.click();
}

function getFirstEntryTextInput(page: Page): Locator {
  const notSearch = ':not([placeholder*="search" i]):not([aria-label*="search" i]):not([type="search"])';
  const explicit = page.locator(
    '[data-testid^="entry-merchant-"], [data-testid^="entry-counterparty-"], [data-testid^="bookkeeping-merchant-"], [data-testid^="receipt-merchant-"]',
  );
  const scopedEntries = page.locator(
    [
      `main [data-testid^="entry-"] input[type="text"]${notSearch}`,
      `main [data-testid^="entry-"] input:not([type])${notSearch}`,
      `main [data-testid^="bookkeeping-"] input[type="text"]${notSearch}`,
      `main [data-testid^="bookkeeping-"] input:not([type])${notSearch}`,
      `main [role="tabpanel"][data-state="active"] table input[type="text"]${notSearch}`,
      `main [role="tabpanel"][data-state="active"] table input:not([type])${notSearch}`,
      `main [role="tabpanel"][data-state="active"] .cattleya-sheet input[type="text"]${notSearch}`,
      `main [role="tabpanel"][data-state="active"] .cattleya-sheet input:not([type])${notSearch}`,
      `main table input[type="text"]${notSearch}`,
      `main table input:not([type])${notSearch}`,
      `main [role="tabpanel"][data-state="active"] input[type="text"]${notSearch}`,
      `main [role="tabpanel"][data-state="active"] input:not([type])${notSearch}`,
    ].join(', '),
  );
  return explicit.or(scopedEntries).first();
}

function getFirstEntryNumberInput(page: Page): Locator {
  const explicit = page.locator(
    '[data-testid^="entry-gross-"], [data-testid^="bookkeeping-gross-"], [data-testid^="receipt-gross-"]',
  );
  const scoped = page.locator(
    [
      'main [data-testid^="entry-"] input[type="number"]',
      'main [data-testid^="bookkeeping-"] input[type="number"]',
      'main [role="tabpanel"][data-state="active"] input[type="number"]',
      'main table input[type="number"]',
      'main .cattleya-sheet input[type="number"]',
    ].join(', '),
  );
  return explicit.or(scoped).first();
}

async function expectCreditEstimate(page: Page, expectedCredits?: number): Promise<number> {
  const runBtn = page.getByTestId('run-bookkeeping-btn');
  await expect(runBtn).toBeEnabled();

  const previewBar = page.getByTestId('credit-preview-bar');
  if ((await previewBar.count()) > 0 && (await previewBar.first().isVisible())) {
    const text = await previewBar.first().innerText();
    if (expectedCredits !== undefined) {
      expect(text).toMatch(new RegExp(`\\b${expectedCredits}\\s*(?:Credits?|cr)\\b`, 'i'));
      return expectedCredits;
    }
    const match = text.match(/\b(\d+)\s*(?:Credits?|cr)\b/i);
    expect(match, `Expected credit estimate in credit-preview-bar, got: ${text}`).toBeTruthy();
    return Number(match![1]);
  }

  if (expectedCredits !== undefined) {
    await expect(page.locator('main')).toContainText(
      new RegExp(`\\b${expectedCredits}\\s*(?:Credits?|cr)\\b`, 'i'),
    );
    return expectedCredits;
  }

  const btnText = await runBtn.innerText();
  const btnMatch = btnText.match(/\b(\d+)\s*(?:Credits?|cr)\b/i);
  if (btnMatch) return Number(btnMatch[1]);

  const mainText = await page.locator('main').innerText();
  const estMatch = mainText.match(
    /(?:est(?:imated)?(?:\s*cost)?|total|process\b[^\n]*?)[^\d\n]{0,20}(\d+)\s*(?:Credits?|cr)\b/i,
  );
  expect(estMatch, `Expected live credit estimate in main, got: ${mainText.slice(0, 300)}`).toBeTruthy();
  return Number(estMatch![1]);
}

function parseCsvCells(csvText: string): string[] {
  const cells: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(field);
      field = '';
    } else if (ch === '\r') {
      if (csvText[i + 1] === '\n') {
        i += 1;
      }
      cells.push(field);
      field = '';
    } else if (ch === '\n') {
      cells.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || csvText.endsWith(',')) {
    cells.push(field);
  }
  return cells;
}

interface SessionSetupOptions {
  tag: string;
  businessName: string;
  taxRegime?: 'VAT_12' | 'NON_VAT_8' | 'NON_VAT_PERCENTAGE';
  tin?: string | null;
  industry?: string;
  sachetsToBuy?: number;
}

async function createFreshMsmeSession(page: Page, opts: SessionSetupOptions): Promise<{ email: string; userId: string }> {
  const uniqueEmail = `e2e-${opts.tag}-${Date.now()}-${Math.floor(Math.random() * 100_000)}@tingi.test`;

  const signupRes = await page.request.post('/api/auth/sandbox-login', {
    data: {
      mode: 'signup',
      email: uniqueEmail,
      password: 'palod-e2e-password',
      full_name: opts.businessName,
    },
  });
  expect(signupRes.ok(), `Sandbox signup failed: ${signupRes.status()} ${await signupRes.text()}`).toBe(true);
  const signupJson = (await signupRes.json()) as { user_id: string };

  const profileRes = await page.request.post('/api/profile', {
    data: {
      business_name: opts.businessName,
      tin: opts.tin ?? '123-456-789-000',
      industry: opts.industry ?? 'retail_sarisari',
      tax_regime: opts.taxRegime ?? 'NON_VAT_8',
      pay_frequency: 'SEMI_MONTHLY',
      statutory_split_mode: 'HALF_ON_15TH_30TH',
      brand_voice: 'TAGLISH_FRIENDLY',
      target_audience: 'Filipino value-conscious shoppers',
      primary_platform: 'FACEBOOK',
    },
  });
  expect(profileRes.ok(), `Profile setup failed: ${profileRes.status()} ${await profileRes.text()}`).toBe(true);

  const sachets = opts.sachetsToBuy ?? 1;
  for (let i = 0; i < sachets; i += 1) {
    const checkoutRes = await page.request.post('/api/payments/checkout', {
      data: {
        promo_code: 'AiAccountant50',
        return_agent: 'accountant',
      },
    });
    expect(checkoutRes.ok(), `Checkout failed: ${checkoutRes.status()} ${await checkoutRes.text()}`).toBe(true);
    const checkoutJson = (await checkoutRes.json()) as { payment_intent_id: string };

    const completeRes = await page.request.post('/api/payments/sandbox-complete', {
      data: { payment_intent_id: checkoutJson.payment_intent_id },
    });
    expect(completeRes.ok(), `Sandbox payment failed: ${completeRes.status()} ${await completeRes.text()}`).toBe(true);
  }

  return { email: uniqueEmail, userId: signupJson.user_id };
}

interface SignedUploadSpec {
  filename: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf' | 'text/csv';
  buffer: Buffer;
  pageCount?: number;
  category: DocumentCategoryCode;
}

async function uploadArtifactsViaApi(
  page: Page,
  items: SignedUploadSpec[],
  workspaceId?: string,
): Promise<{
  workspaceId: string;
  mappedItems: Array<{ artifact_id: string; category: DocumentCategoryCode }>;
}> {
  const signRes = await page.request.post('/api/uploads/sign', {
    data: {
      workspace_id: workspaceId,
      agent_code: 'accountant',
      files: items.map((item) => ({
        filename: item.filename,
        mime_type: item.mimeType,
        byte_size: item.buffer.byteLength,
        page_count: item.pageCount ?? 1,
        sha256: sha256Hex(item.buffer),
      })),
    },
  });
  expect(signRes.ok(), `Upload sign failed: ${signRes.status()} ${await signRes.text()}`).toBe(true);
  const signJson = (await signRes.json()) as {
    workspace_id: string;
    uploads: Array<{ artifact_id: string; signed_upload_url: string }>;
  };

  for (let i = 0; i < items.length; i += 1) {
    const putRes = await page.request.put(signJson.uploads[i].signed_upload_url, {
      headers: { 'Content-Type': items[i].mimeType },
      data: items[i].buffer,
    });
    expect(putRes.ok(), `Local PUT upload failed for ${items[i].filename}: ${putRes.status()}`).toBe(true);
  }

  return {
    workspaceId: signJson.workspace_id,
    mappedItems: signJson.uploads.map((u, idx) => ({
      artifact_id: u.artifact_id,
      category: items[idx].category,
    })),
  };
}

function assertBookkeepingDeliverablesBalanced(runPayload: Record<string, unknown>) {
  const dataObj = runPayload.data as Record<string, unknown> | undefined;
  const summaryObj = runPayload.summary as Record<string, unknown> | undefined;
  const deliverables = (runPayload.deliverables ??
    dataObj?.deliverables ??
    summaryObj?.deliverables ??
    runPayload) as Record<string, unknown> | undefined;

  expect(deliverables, 'deliverables object missing from bookkeeping payload').toBeTruthy();
  expect(typeof deliverables).toBe('object');

  // 1. Trial Balance (both unadjusted & adjusted snapshots must exist and balance)
  const trialBalance = deliverables!.trial_balance as Record<string, unknown> | undefined;
  expect(trialBalance, 'deliverables.trial_balance missing').toBeTruthy();
  for (const snapKey of ['unadjusted', 'adjusted'] as const) {
    const snap = trialBalance![snapKey] as Record<string, unknown> | undefined;
    expect(snap, `trial_balance.${snapKey} missing`).toBeTruthy();
    expect(snap!.is_balanced, `trial_balance.${snapKey}.is_balanced must be true`).toBe(true);
    expect(typeof snap!.total_debits_centavos, `trial_balance.${snapKey}.total_debits_centavos must be number`).toBe(
      'number',
    );
    expect(typeof snap!.total_credits_centavos, `trial_balance.${snapKey}.total_credits_centavos must be number`).toBe(
      'number',
    );
    expect(snap!.total_debits_centavos).toBe(snap!.total_credits_centavos);
    expect(Number(snap!.total_debits_centavos)).toBeGreaterThan(0);
  }

  // 2. Journals (all entries across Special & General Journals must balance)
  const rawJournals = deliverables!.journals;
  expect(rawJournals, 'deliverables.journals missing').toBeTruthy();
  expect(typeof rawJournals).toBe('object');
  const allJournalEntries = Array.isArray(rawJournals)
    ? (rawJournals as Array<Record<string, unknown>>)
    : Object.values(rawJournals as Record<string, unknown>).flatMap((arr) =>
        Array.isArray(arr) ? (arr as Array<Record<string, unknown>>) : [],
      );
  expect(allJournalEntries.length, 'Expected at least 1 journal entry in deliverables.journals').toBeGreaterThan(0);
  for (const je of allJournalEntries) {
    expect(typeof je.total_debit_centavos).toBe('number');
    expect(typeof je.total_credit_centavos).toBe('number');
    expect(je.total_debit_centavos).toBe(je.total_credit_centavos);
    if (typeof je.is_balanced === 'boolean') {
      expect(je.is_balanced).toBe(true);
    }
  }

  // 3. Balance Sheet (Assets === Liabilities + Equity)
  const statements = deliverables!.financial_statements as Record<string, unknown> | undefined;
  expect(statements, 'deliverables.financial_statements missing').toBeTruthy();
  const balanceSheet = statements!.balance_sheet as Record<string, unknown> | undefined;
  expect(balanceSheet, 'financial_statements.balance_sheet missing').toBeTruthy();
  expect(balanceSheet!.is_balanced, 'balance_sheet.is_balanced must be true').toBe(true);
  const assets = balanceSheet!.assets as Record<string, unknown> | undefined;
  expect(assets, 'balance_sheet.assets missing').toBeTruthy();
  expect(typeof assets!.total_assets_centavos).toBe('number');
  expect(typeof balanceSheet!.total_liabilities_and_equity_centavos).toBe('number');
  expect(assets!.total_assets_centavos).toBe(balanceSheet!.total_liabilities_and_equity_centavos);
}

test.describe('Tier 1 — Feature Coverage (375x812)', () => {
  test('E2E-T1-01: 11-category PH MSME checklist renders descriptions, reveals mapped uploaders, and stays overflow-free', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't1-01',
      businessName: 'Tindahan ni Aling Nena',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await expect(page.getByTestId('wallet-balance')).toHaveText('60 cr');
    await assertNoHorizontalOverflow(page, '/agents/accountant initial checklist');

    // Verify all 11 canonical categories render with descriptions/rationales and reveal mapped file inputs when checked
    for (const cat of ALL_DOCUMENT_CATEGORIES) {
      const checkbox = page.getByTestId(`doc-check-${cat}`);
      await expect(checkbox, `Missing checklist checkbox for ${cat}`).toBeVisible();
      const categoryContainerText = await checkbox.evaluate((el) => {
        let curr: HTMLElement | null = el.parentElement;
        let best = '';
        while (curr && curr.tagName !== 'MAIN' && curr.tagName !== 'BODY') {
          const checksInside = curr.querySelectorAll('[data-testid^="doc-check-"]').length;
          if (checksInside === 1) {
            best = (curr.innerText || '').trim();
            curr = curr.parentElement;
          } else {
            break;
          }
        }
        return best;
      });
      expect(
        categoryContainerText.length,
        `Category ${cat} must render descriptive text/rationale alongside doc-check-${cat}`,
      ).toBeGreaterThan(25);

      await ensureCategoryChecked(page, cat);
      const uploader = page.getByTestId(`doc-upload-${cat}`);
      await expect(uploader, `Checking ${cat} did not expose doc-upload-${cat}`).toBeAttached();
    }

    // Ensure Incoming, Outgoing, and Treasury/Assets/Prior groupings are clearly explained
    const bodyText = await page.locator('main').innerText();
    expect(bodyText.length).toBeGreaterThan(200);
    await assertNoHorizontalOverflow(page, '/agents/accountant all 11 categories checked');
  });

  test('E2E-T1-02: Mapped JPG/PDF/CSV uploads and 1-click sample bundle compute live credit preview', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't1-02',
      businessName: 'Carlo Freelance Studio',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');

    const twoPagePdf = await makeValidPdf(2);
    const bankCsv = makeCsvBuffer([
      ['2026-11-15', 'GCash Merchant Sales', 'GC-001', '0.00', '4500.00', '14500.00'],
      ['2026-11-16', 'Meralco Electric Bill', 'MER-002', '2800.00', '0.00', '11700.00'],
    ]);

    await ensureCategoryChecked(page, 'SALES_SERVICE_INVOICE');
    await ensureCategoryChecked(page, 'SUPPLIER_BILL_INVOICE');
    await ensureCategoryChecked(page, 'BANK_EWALLET_STATEMENT');

    // 1 image (1 cr) + 2-page PDF (2 cr) + 2-row CSV (1 cr) = 4 Credits
    await page.getByTestId('doc-upload-SALES_SERVICE_INVOICE').setInputFiles([
      { name: 'sales-invoice-01.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(11) },
    ]);
    await page.getByTestId('doc-upload-SUPPLIER_BILL_INVOICE').setInputFiles([
      { name: 'supplier-bill-2pages.pdf', mimeType: 'application/pdf', buffer: twoPagePdf },
    ]);
    await page.getByTestId('doc-upload-BANK_EWALLET_STATEMENT').setInputFiles([
      { name: 'gcash-nov.csv', mimeType: 'text/csv', buffer: bankCsv },
    ]);

    await expectCreditEstimate(page, 4);

    // Now test 1-click sample bundle button populates realistic PH MSME bundle with positive credit estimate
    await page.reload();
    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const sampleEstimated = await expectCreditEstimate(page);
    expect(sampleEstimated).toBeGreaterThanOrEqual(3);
    await assertNoHorizontalOverflow(page, '/agents/accountant sample loaded');
  });

  test('E2E-T1-03: 1-click batch processing commits credits and renders Executive Report + all 6 balanced deliverables', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't1-03',
      businessName: 'Bea Online Retail PH',
      taxRegime: 'VAT_12',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const estCredits = await expectCreditEstimate(page);
    expect(estCredits).toBeGreaterThan(0);

    const [runRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST',
      ),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    const runBodyText = await runRes.text();
    expect(runRes.ok(), `run-bookkeeping failed: ${runRes.status()} ${runBodyText}`).toBe(true);
    const runJson = JSON.parse(runBodyText) as Record<string, unknown>;
    const committed = Number(runJson.credits_committed ?? 0);
    expect(committed).toBeGreaterThan(0);

    await expect(page.getByTestId('agent-success-banner')).toBeVisible();
    await expect(page.getByTestId('wallet-balance')).toHaveText(`${60 - committed} cr`);
    assertBookkeepingDeliverablesBalanced(runJson);

    // Inspect each deliverable tab on 375x812
    for (const tabId of DELIVERABLE_TABS) {
      await page.getByTestId(tabId).click();
      await assertNoHorizontalOverflow(page, `deliverable ${tabId}`);
    }

    // Verify Executive Report highlights & RA 11976 compliance tab content
    await page.getByTestId('deliverable-tab-executive').click();
    const execText = await page.locator('main').innerText();
    expect(execText).toMatch(/PHP|₱/);

    await page.getByTestId('deliverable-tab-ledger').click();
    const ledgerText = await page.locator('main').innerText();
    expect(ledgerText).toMatch(/Trial Balance|Balanced|Debit|Credit/i);

    await page.getByTestId('deliverable-tab-tax').click();
    const taxText = await page.locator('main').innerText();
    expect(taxText).toMatch(/RA\s*11976|VAT|Invoice/i);
  });

  test('E2E-T1-04: 0-credit inline editing persists across reload, recomputes deliverables, and renders zero raw snake_case flags', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't1-04',
      businessName: 'Manila Quick Mart',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as { workspace_id: string; credits_committed: number };
    const expectedBalance = `${60 - runJson.credits_committed} cr`;
    await expect(page.getByTestId('wallet-balance')).toHaveText(expectedBalance);

    // Switch to Document Entries FIRST, then verify zero raw snake_case flag identifiers appear anywhere in rendered text
    await page.getByTestId('deliverable-tab-entries').click();
    const entriesTextBefore = await page.locator('main').innerText();
    expect(entriesTextBefore).not.toMatch(/\b(needs_review|math_mismatch|duplicate_suspect)\b/);

    const firstCounterparty = getFirstEntryTextInput(page);
    await expect(firstCounterparty).toBeVisible();
    const inputBox = await firstCounterparty.boundingBox();
    expect(inputBox).toBeTruthy();
    expect(inputBox!.width).toBeGreaterThanOrEqual(260);

    const [patchRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/workspaces/') && r.url().endsWith('/rows') && r.request().method() === 'PATCH',
      ),
      firstCounterparty.fill('Puregold Price Club Makati'),
    ]);
    expect(patchRes.ok(), `PATCH rows failed: ${patchRes.status()} ${await patchRes.text()}`).toBe(true);
    const patchJson1 = (await patchRes.json()) as Record<string, unknown>;
    expect(patchJson1.recalculated_summary || patchJson1.deliverables).toBeTruthy();
    if (patchJson1.deliverables) {
      assertBookkeepingDeliverablesBalanced(patchJson1);
    }
    await expect(page.getByText('Saved (0 Credits)')).toBeVisible({ timeout: 10_000 });

    // Capture Executive Report baseline, then perform numeric or include_in_books edit at 0 Credits
    await page.getByTestId('deliverable-tab-executive').click();
    const execBeforeText = await page.locator('main').innerText();

    await page.getByTestId('deliverable-tab-entries').click();
    const firstGrossInput = getFirstEntryNumberInput(page);
    const firstSwitch = page.locator('main [role="switch"]').first();
    let patchJson2: Record<string, unknown>;
    let expectedUpdatedGross: string | null = null;
    if ((await firstGrossInput.count()) > 0 && (await firstGrossInput.isVisible())) {
      const oldVal = Number(await firstGrossInput.inputValue());
      const newVal = (Number.isFinite(oldVal) ? oldVal + 1120 : 2240).toFixed(2);
      expectedUpdatedGross = newVal;
      const [numRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(`/api/workspaces/${runJson.workspace_id}/rows`) && r.request().method() === 'PATCH',
        ),
        firstGrossInput.fill(newVal),
      ]);
      expect(numRes.ok(), `Numeric PATCH failed: ${numRes.status()} ${await numRes.text()}`).toBe(true);
      patchJson2 = (await numRes.json()) as Record<string, unknown>;
    } else {
      await expect(firstSwitch).toBeVisible();
      const [swRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(`/api/workspaces/${runJson.workspace_id}/rows`) && r.request().method() === 'PATCH',
        ),
        firstSwitch.click(),
      ]);
      expect(swRes.ok(), `Include switch PATCH failed: ${swRes.status()} ${await swRes.text()}`).toBe(true);
      patchJson2 = (await swRes.json()) as Record<string, unknown>;
    }
    expect(patchJson2.recalculated_summary || patchJson2.deliverables).toBeTruthy();
    if (patchJson2.deliverables) {
      assertBookkeepingDeliverablesBalanced(patchJson2);
    }
    await expect(page.getByText('Saved (0 Credits)')).toBeVisible({ timeout: 10_000 });

    await page.getByTestId('deliverable-tab-executive').click();
    const execAfterText = await page.locator('main').innerText();
    expect(execAfterText).not.toBe(execBeforeText);

    await page.reload();
    await expect(page.getByTestId('wallet-balance')).toHaveText(expectedBalance);
    await page.getByTestId('deliverable-tab-entries').click();
    await expect(page.locator('main')).not.toContainText(/\b(needs_review|math_mismatch|duplicate_suspect)\b/);
    await expect(getFirstEntryTextInput(page)).toHaveValue('Puregold Price Club Makati');
    if (expectedUpdatedGross !== null) {
      expect(Number(await getFirstEntryNumberInput(page).inputValue())).toBeCloseTo(Number(expectedUpdatedGross), 2);
    }
    await assertNoHorizontalOverflow(page, 'after 0-credit inline edit reload');
  });

  test('E2E-T1-05: Forever-free exports produce valid UTF-8 .CSV, 8-sheet .XLSX, and %PDF- report at 0 credits', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't1-05',
      businessName: 'Export Check Enterprise',
      taxRegime: 'VAT_12',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as { credits_committed: number };
    const expectedBalance = `${60 - runJson.credits_committed} cr`;

    // 1. Export CSV
    const csvPromise = page.waitForEvent('download');
    await page.getByTestId('export-csv-btn').click();
    const csvDownload = await csvPromise;
    expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/i);
    const csvPath = await csvDownload.path();
    expect(csvPath).toBeTruthy();
    const csvContent = fs.readFileSync(csvPath!, 'utf8');
    expect(csvContent.length).toBeGreaterThan(30);
    expect(csvContent).toContain(',');

    // 2. Export XLSX and verify all 8 sheets
    const xlsxPromise = page.waitForEvent('download');
    await page.getByTestId('export-xlsx-btn').click();
    const xlsxDownload = await xlsxPromise;
    expect(xlsxDownload.suggestedFilename()).toMatch(/\.xlsx$/i);
    const xlsxPath = await xlsxDownload.path();
    expect(xlsxPath).toBeTruthy();
    const workbook = XLSX.read(fs.readFileSync(xlsxPath!), { type: 'buffer' });
    for (const sheetName of EXPECTED_XLSX_SHEETS) {
      expect(workbook.SheetNames, `Missing XLSX sheet "${sheetName}"`).toContain(sheetName);
    }

    // 3. Export PDF and verify %PDF- header
    const pdfPromise = page.waitForEvent('download');
    await page.getByTestId('export-pdf-btn').click();
    const pdfDownload = await pdfPromise;
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i);
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).toBeTruthy();
    const pdfBytes = fs.readFileSync(pdfPath!);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(500);

    // 0 credits spent across all 3 exports
    await expect(page.getByTestId('wallet-balance')).toHaveText(expectedBalance);
  });

  test('E2E-T1-06: Cumulative bookkeeping metrics roll forward to business profile (/onboarding) and persist', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't1-06',
      businessName: 'Rollforward Bakery & Cafe',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);

    // Navigate to /onboarding (Business Profile) and verify cumulative bookkeeping summary card
    await page.goto('/onboarding');
    await assertNoHorizontalOverflow(page, '/onboarding with bookkeeping summary');

    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    await expect(page.getByTestId('profile-ytd-gross-sales')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ytd-expenses')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ytd-net-income')).toContainText(/₱/);
    await expect(page.getByTestId('profile-cash-bank-ewallet')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ar-ap')).toContainText(/₱/);
    const lastPeriodText = await page.getByTestId('profile-last-closed-period').innerText();
    expect(lastPeriodText.trim().length).toBeGreaterThan(0);

    // Reload and verify GET /api/profile persistence
    await page.reload();
    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    const profRes = await page.request.get('/api/profile');
    expect(profRes.ok()).toBe(true);
    const profJson = (await profRes.json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        last_closed_period: string | null;
      };
    };
    expect(profJson.profile.ytd_gross_sales_centavos).toBeGreaterThan(0);
    expect(profJson.profile.ytd_expenses_centavos).toBeGreaterThan(0);
    expect(profJson.profile.last_closed_period).toBeTruthy();
  });
});

test.describe('Tier 2 — Boundary & Corner Cases (375x812)', () => {
  test('E2E-T2-01: Unreadable/corrupted file in batch triggers PARTIAL completion and atomic partial credit refund', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't2-01',
      businessName: 'Partial Refund Sari-Sari',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await expect(page.getByTestId('wallet-balance')).toHaveText('60 cr');

    await ensureCategoryChecked(page, 'SALES_SERVICE_INVOICE');
    await ensureCategoryChecked(page, 'EXPENSE_RECEIPT');

    await page.getByTestId('doc-upload-SALES_SERVICE_INVOICE').setInputFiles([
      { name: 'valid-sales-invoice.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(21) },
    ]);
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'unreadable-corrupted-receipt.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(22) },
    ]);

    await expectCreditEstimate(page, 2);

    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    const bodyText = await runRes.text();
    expect(runRes.ok(), `Partial batch failed: ${runRes.status()} ${bodyText}`).toBe(true);
    const json = JSON.parse(bodyText) as {
      status: string;
      credits_reserved: number;
      credits_committed: number;
      credits_refunded: number;
    };

    expect(json.status).toBe('PARTIAL');
    expect(json.credits_reserved).toBe(2);
    expect(json.credits_committed).toBe(1);
    expect(json.credits_refunded).toBe(1);
    await expect(page.getByTestId('wallet-balance')).toHaveText('59 cr');
    await expect(page.getByTestId('agent-success-banner')).toContainText(/refund/i);
  });

  test('E2E-T2-02: Expired sachet blocks new AI run (403 PROMO_EXPIRED) while allowing 0-credit edit & free exports', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't2-02',
      businessName: 'Expired Sachet Store',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as { workspace_id: string };

    // Expire active accountant sachet via sandbox wallet API
    const expRes = await page.request.post('/api/wallet', {
      data: { action: 'expire_now', agent_code: 'accountant' },
    });
    expect(expRes.ok()).toBe(true);
    await page.reload();
    await expect(page.getByTestId('sachet-pill')).toContainText('Expired');

    // Attempt new AI run -> must receive 403 PROMO_EXPIRED and open TopUpModal inside 375x812
    await ensureCategoryChecked(page, 'EXPENSE_RECEIPT');
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'post-expiry-receipt.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(31) },
    ]);
    const [expiredRunRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(expiredRunRes.status()).toBe(403);
    const expiredErr = (await expiredRunRes.json()) as { error?: { code?: string } };
    expect(expiredErr.error?.code).toBe('PROMO_EXPIRED');

    await expect(page.getByTestId('topup-modal')).toBeVisible();
    await assertBoxInsideMobileViewport(page.getByTestId('topup-modal'), 'topup-modal');
    await assertBoxInsideMobileViewport(page.getByTestId('paymongo-checkout-btn'), 'paymongo-checkout-btn');
    await page.getByRole('button', { name: 'Close' }).click();

    // 0-credit inline edit still succeeds post-expiry
    await page.getByTestId('deliverable-tab-entries').click();
    const firstInput = getFirstEntryTextInput(page);
    const [patchRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/workspaces/${runJson.workspace_id}/rows`)),
      firstInput.fill('Post-Expiry Edited Supplier'),
    ]);
    expect(patchRes.status()).toBe(200);
    await expect(page.getByText('Saved (0 Credits)')).toBeVisible({ timeout: 10_000 });

    // Forever-free .CSV, .XLSX, .PDF exports still succeed post-expiry
    for (const btnId of ['export-csv-btn', 'export-xlsx-btn', 'export-pdf-btn'] as const) {
      const dlPromise = page.waitForEvent('download');
      await page.getByTestId(btnId).click();
      const dl = await dlPromise;
      const dlPath = await dl.path();
      expect(dlPath).toBeTruthy();
      expect(fs.readFileSync(dlPath!).byteLength).toBeGreaterThan(20);
    }
  });

  test('E2E-T2-03: Insufficient credits (402 INSUFFICIENT_CREDITS) opens topup-modal and preserves queued files', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't2-03',
      businessName: 'Zero Load Store',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 0,
    });

    await page.goto('/agents/accountant');
    await expect(page.getByTestId('wallet-balance')).toHaveText('0 cr');

    await ensureCategoryChecked(page, 'SALES_SERVICE_INVOICE');
    await page.getByTestId('doc-upload-SALES_SERVICE_INVOICE').setInputFiles([
      { name: 'queued-sales-invoice.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(41) },
    ]);
    await expect(page.getByText('queued-sales-invoice.jpg')).toBeVisible();

    const [res402] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(res402.status()).toBe(402);
    const err402 = (await res402.json()) as { error?: { code?: string } };
    expect(err402.error?.code).toBe('INSUFFICIENT_CREDITS');

    await expect(page.getByTestId('topup-modal')).toBeVisible();
    await assertBoxInsideMobileViewport(page.getByTestId('topup-modal'), 'topup-modal 402');
    await page.getByRole('button', { name: 'Close' }).click();

    // Queued file remains preserved after 402
    await expect(page.getByText('queued-sales-invoice.jpg')).toBeVisible();
  });

  test('E2E-T2-04: Upload security & batch limits reject .heic, .svg, spoofed MZ, encrypted PDF, and >15p/>30 files at 0 credits', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't2-04',
      businessName: 'Security Guardrail Mart',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await ensureCategoryChecked(page, 'EXPENSE_RECEIPT');

    // UI pre-flight rejects .heic inside [role="alert"]
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'iphone-receipt.heic', mimeType: 'image/heic', buffer: Buffer.from('ftypheic') },
    ]);
    await expect(page.locator('main [role="alert"]').filter({ hasText: /HEIC/i }).first()).toBeVisible();

    // UI pre-flight rejects encrypted PDF inside [role="alert"]
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'locked-statement.pdf', mimeType: 'application/pdf', buffer: makeEncryptedPdfBytes() },
    ]);
    await expect(
      page.locator('main [role="alert"]').filter({ hasText: /password|encrypted|valid PDF/i }).first(),
    ).toBeVisible();

    // UI pre-flight rejects >15 page PDF inside [role="alert"]
    const sixteenPagePdf = await makeValidPdf(16);
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'too-many-pages.pdf', mimeType: 'application/pdf', buffer: sixteenPagePdf },
    ]);
    await expect(
      page
        .locator('main [role="alert"]')
        .filter({ hasText: /15\s*(?:PDF\s*)?pages|max(?:imum)?\s*15/i })
        .first(),
    ).toBeVisible();

    // Server API rejects .heic, .svg (415), >15 pages / >30 files (413)
    const heicSign = await page.request.post('/api/uploads/sign', {
      data: {
        agent_code: 'accountant',
        files: [{ filename: 'receipt.heic', mime_type: 'image/heic', byte_size: 128, page_count: 1, sha256: 'a'.repeat(64) }],
      },
    });
    expect(heicSign.status()).toBe(415);

    const svgSign = await page.request.post('/api/uploads/sign', {
      data: {
        agent_code: 'accountant',
        files: [{ filename: 'xss.svg', mime_type: 'image/svg+xml', byte_size: 128, page_count: 1, sha256: 'b'.repeat(64) }],
      },
    });
    expect(svgSign.status()).toBe(415);

    const thirtyOneFiles = Array.from({ length: 31 }, (_, i) => ({
      filename: `receipt-${i + 1}.jpg`,
      mime_type: 'image/jpeg',
      byte_size: 256,
      page_count: 1,
      sha256: `${String(i).padStart(2, '0')}${'c'.repeat(62)}`,
    }));
    const batch31Res = await page.request.post('/api/uploads/sign', {
      data: { agent_code: 'accountant', files: thirtyOneFiles },
    });
    expect(batch31Res.status()).toBe(413);

    // Spoofed MZ executable disguised as .jpg -> rejected before committing credits
    const mzBytes = Buffer.from('MZ\x90\x00\x03\x00\x00\x00This program cannot be run in DOS mode');
    const spoofed = await uploadArtifactsViaApi(page, [
      { filename: 'spoofed.jpg', mimeType: 'image/jpeg', buffer: mzBytes, category: 'EXPENSE_RECEIPT' },
    ]);
    const spoofRunRes = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: spoofed.workspaceId,
        checked_categories: ['EXPENSE_RECEIPT'],
        items: spoofed.mappedItems,
      },
    });
    expect([400, 415, 422]).toContain(spoofRunRes.status());

    // Encrypted PDF uploaded directly -> rejected with 422
    const encPdfBytes = makeEncryptedPdfBytes();
    const encUpload = await uploadArtifactsViaApi(page, [
      { filename: 'locked.pdf', mimeType: 'application/pdf', buffer: encPdfBytes, category: 'BANK_EWALLET_STATEMENT' },
    ]);
    const encRunRes = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: encUpload.workspaceId,
        checked_categories: ['BANK_EWALLET_STATEMENT'],
        items: encUpload.mappedItems,
      },
    });
    expect([400, 415, 422]).toContain(encRunRes.status());

    // Credits remain 60 cr untouched
    const walletRes = await page.request.get('/api/wallet');
    const walletJson = (await walletRes.json()) as { balances: { accountant: number } };
    expect(walletJson.balances.accountant).toBe(60);
  });

  test('E2E-T2-05: Formula-injection payloads (=, +, -, @, \\t, \\r) are neutralized in .CSV and .XLSX exports', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't2-05',
      businessName: 'Formula Safety Trading',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    const bankCsvWithFormula = makeCsvBuffer([
      ['2026-11-15', "=CMD|'/C calc'!A0", 'FORM-1', '0.00', '1500.00', '1500.00'],
      ['2026-11-16', '+1+1 Bank Fee', 'FORM-2', '100.00', '0.00', '1400.00'],
    ]);

    const uploaded = await uploadArtifactsViaApi(page, [
      { filename: 's1.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(51), category: 'SALES_SERVICE_INVOICE' },
      { filename: 's2.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(52), category: 'EXPENSE_RECEIPT' },
      { filename: 's3.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(53), category: 'UTILITY_RENT_TELECOM' },
      { filename: 's4.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(54), category: 'SUPPLIER_BILL_INVOICE' },
      { filename: 's5.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(55), category: 'OFFICIAL_COLLECTION_RECEIPT' },
      { filename: 's6.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(56), category: 'POS_Z_READING' },
      { filename: 's7-bank.csv', mimeType: 'text/csv', buffer: bankCsvWithFormula, category: 'BANK_EWALLET_STATEMENT' },
    ]);

    const runRes = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: uploaded.workspaceId,
        checked_categories: [
          'SALES_SERVICE_INVOICE',
          'EXPENSE_RECEIPT',
          'UTILITY_RENT_TELECOM',
          'SUPPLIER_BILL_INVOICE',
          'OFFICIAL_COLLECTION_RECEIPT',
          'POS_Z_READING',
          'BANK_EWALLET_STATEMENT',
        ],
        items: uploaded.mappedItems,
      },
    });
    expect(runRes.ok()).toBe(true);

    const wsRes = await page.request.get(`/api/workspaces/${uploaded.workspaceId}`);
    expect(wsRes.ok()).toBe(true);
    const wsJson = (await wsRes.json()) as { bookkeeping_entries?: Array<{ id: string }>; receipt_rows?: Array<{ id: string }> };
    const entries = wsJson.bookkeeping_entries ?? [];
    expect(entries.length).toBeGreaterThanOrEqual(6);

    const dangerousPayloads = [
      "=CMD|'/C calc'!A0",
      '+1+1',
      '-2+3',
      '@SUM(1,1)',
      '\tcalc',
      '\revil',
    ];

    for (let i = 0; i < dangerousPayloads.length; i += 1) {
      const patchRes = await page.request.patch(`/api/workspaces/${uploaded.workspaceId}/rows`, {
        data: {
          table: 'bookkeeping_entries',
          row_id: entries[i].id,
          patch: { merchant_or_counterparty: dangerousPayloads[i] },
        },
      });
      expect(patchRes.ok(), `Patch payload ${i} failed: ${await patchRes.text()}`).toBe(true);
    }

    // Export CSV and parse into individual cells: every dangerous payload cell must start with ' and zero non-numeric cells may start unescaped
    const csvRes = await page.request.get(`/api/workspaces/${uploaded.workspaceId}/export?format=csv`);
    expect(csvRes.ok()).toBe(true);
    const csvText = await csvRes.text();
    const csvCells = parseCsvCells(csvText);
    for (const payload of dangerousPayloads) {
      expect(csvCells.some((cell) => cell === `'${payload}`), `CSV missing sanitized cell for ${payload}`).toBe(true);
      expect(csvCells.some((cell) => cell === payload), `CSV contained raw unsanitized ${payload}`).toBe(false);
    }
    const unsafeCsvCells = csvCells.filter(
      (cell) => /^[=+\-@\t\r]/.test(cell) && !/^-\d+(?:\.\d+)?$/.test(cell),
    );
    expect(unsafeCsvCells, `Unsanitized CSV cells detected: ${JSON.stringify(unsafeCsvCells)}`).toEqual([]);

    // Export XLSX and verify Executive Report, Journals, General Ledger, Bank Reconciliation, and Document Entries sheets
    const xlsxRes = await page.request.get(`/api/workspaces/${uploaded.workspaceId}/export?format=xlsx`);
    expect(xlsxRes.ok()).toBe(true);
    const xlsxBuf = await xlsxRes.body();
    const wb = XLSX.read(xlsxBuf, { type: 'buffer' });

    const sheetsToAudit = [
      'Executive Report',
      'Journals',
      'General Ledger',
      'Bank Reconciliation',
      'Document Entries',
    ] as const;

    for (const sheetName of sheetsToAudit) {
      const ws = wb.Sheets[sheetName];
      expect(ws, `Missing XLSX sheet "${sheetName}"`).toBeTruthy();
      const rows = XLSX.utils.sheet_to_json<Array<string | number>>(ws, { header: 1 });
      const rawCells = rows.flat();
      const unsafeStringCells = rawCells.filter(
        (v): v is string => typeof v === 'string' && /^[=+\-@\t\r]/.test(v),
      );
      expect(
        unsafeStringCells,
        `Sheet "${sheetName}" contained unsanitized formula-like string cells: ${JSON.stringify(unsafeStringCells)}`,
      ).toEqual([]);
    }

    const entriesCells = XLSX.utils
      .sheet_to_json<Array<string | number>>(wb.Sheets['Document Entries'], { header: 1 })
      .flat()
      .map((v) => String(v));
    const journalsCells = XLSX.utils
      .sheet_to_json<Array<string | number>>(wb.Sheets['Journals'], { header: 1 })
      .flat()
      .map((v) => String(v));
    const reconCells = XLSX.utils
      .sheet_to_json<Array<string | number>>(wb.Sheets['Bank Reconciliation'], { header: 1 })
      .flat()
      .map((v) => String(v));

    for (const payload of dangerousPayloads) {
      expect(entriesCells.some((cell) => cell === `'${payload}`), `Document Entries missing '${payload}`).toBe(true);
      expect(entriesCells.some((cell) => cell === payload), `Document Entries leaked raw ${payload}`).toBe(false);
      expect(journalsCells.some((cell) => cell === `'${payload}`), `Journals missing '${payload}`).toBe(true);
      expect(journalsCells.some((cell) => cell === payload), `Journals leaked raw ${payload}`).toBe(false);
    }
    expect(reconCells.some((cell) => cell === "'=CMD|'/C calc'!A0")).toBe(true);
    expect(reconCells.some((cell) => cell === "'+1+1 Bank Fee")).toBe(true);
  });

  test('E2E-T2-06: ₱3,000,000 YTD gross sales VAT threshold alert activates on NON_VAT_8 profile', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't2-06',
      businessName: 'High Volume Shop PH',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    // Period 1: High-value marketplace/POS inflow crossing ₱3,000,000 threshold
    const bigSalesCsv = makeCsvBuffer([
      ['2026-11-01', 'Shopee Mega Sale Payout Gross', 'SHP-MEGA-1', '0.00', '1850000.00', '1850000.00'],
      ['2026-11-15', 'Lazada & TikTok Settlement', 'LZD-MEGA-2', '0.00', '1350000.00', '3200000.00'],
      ['2026-11-20', 'Supplier Inventory Restock', 'SUP-BIG-1', '900000.00', '0.00', '2300000.00'],
    ]);

    const uploaded = await uploadArtifactsViaApi(page, [
      { filename: 'mega-sales-payout.csv', mimeType: 'text/csv', buffer: bigSalesCsv, category: 'MARKETPLACE_PAYOUT' },
    ]);

    const runRes = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: uploaded.workspaceId,
        period_start: '2026-11-01',
        period_end: '2026-11-30',
        checked_categories: ['MARKETPLACE_PAYOUT'],
        items: uploaded.mappedItems,
      },
    });
    expect(runRes.ok(), `Threshold run failed: ${runRes.status()} ${await runRes.text()}`).toBe(true);

    // Check API profile state
    const profRes = await page.request.get('/api/profile');
    expect(profRes.ok()).toBe(true);
    const profJson = (await profRes.json()) as {
      profile: { ytd_gross_sales_centavos: number; vat_threshold_alert: boolean };
    };
    expect(profJson.profile.ytd_gross_sales_centavos).toBeGreaterThanOrEqual(300_000_000);
    expect(profJson.profile.vat_threshold_alert).toBe(true);

    // Check /onboarding UI alert & Resibo BIR Tax tab warning
    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-vat-threshold-alert')).toBeVisible();
    await assertNoHorizontalOverflow(page, '/onboarding VAT threshold alert');

    await page.goto(`/agents/accountant?ws=${uploaded.workspaceId}`);
    await page.getByTestId('deliverable-tab-tax').click();
    await expect(page.locator('main')).toContainText(/3,000,000|VAT/i);
  });

  test('E2E-T2-07: Static hygiene gate passes with zero raw HTML controls, UTC slices, secret leaks, or Anti-Slop UI violations', async ({
    page,
  }) => {
    const violations = runStaticHygieneChecks(process.cwd());
    expect(
      violations,
      `Static hygiene violations found:\n${violations.map((v) => `${v.rule} ${v.file}:${v.line} -> ${v.snippet}`).join('\n')}`,
    ).toEqual([]);

    // Also verify unauthenticated landing, /login, /onboarding, and /wallet have 0 horizontal overflow at 375x812
    await page.goto('/');
    await assertNoHorizontalOverflow(page, 'guest landing');
    await page.goto('/login');
    await assertNoHorizontalOverflow(page, '/login');
  });
});

test.describe('Tier 3 — Cross-Feature Combinations (375x812)', () => {
  test('E2E-T3-01: Full cascade — Checklist -> Mixed + Unreadable -> Partial Refund -> Balanced Deliverables -> 0-Credit Recompute -> Profile Rollforward', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't3-01',
      businessName: 'Cascade Trading Corp',
      taxRegime: 'VAT_12',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    const categories: DocumentCategoryCode[] = [
      'SALES_SERVICE_INVOICE',
      'OFFICIAL_COLLECTION_RECEIPT',
      'SUPPLIER_BILL_INVOICE',
      'EXPENSE_RECEIPT',
      'UTILITY_RENT_TELECOM',
      'BANK_EWALLET_STATEMENT',
    ];
    for (const cat of categories) {
      await ensureCategoryChecked(page, cat);
    }

    await page.getByTestId('doc-upload-SALES_SERVICE_INVOICE').setInputFiles([
      { name: 'cascade-sales-si.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(61) },
    ]);
    await page.getByTestId('doc-upload-OFFICIAL_COLLECTION_RECEIPT').setInputFiles([
      { name: 'cascade-or.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(62) },
    ]);
    await page.getByTestId('doc-upload-SUPPLIER_BILL_INVOICE').setInputFiles([
      { name: 'cascade-supplier.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(63) },
    ]);
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'unreadable-corrupted-expense.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(64) },
    ]);
    await page.getByTestId('doc-upload-UTILITY_RENT_TELECOM').setInputFiles([
      { name: 'cascade-meralco.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(65) },
    ]);
    await page.getByTestId('doc-upload-BANK_EWALLET_STATEMENT').setInputFiles([
      {
        name: 'cascade-bank.csv',
        mimeType: 'text/csv',
        buffer: makeCsvBuffer([
          ['2026-11-10', 'Sales Collection Deposit', 'DEP-10', '0.00', '11200.00', '51200.00'],
          ['2026-11-12', 'Meralco Utility Payment', 'MER-12', '4480.00', '0.00', '46720.00'],
        ]),
      },
    ]);

    await expectCreditEstimate(page, 6);

    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as {
      workspace_id: string;
      status: string;
      credits_reserved: number;
      credits_committed: number;
      credits_refunded: number;
    };
    expect(runJson.status).toBe('PARTIAL');
    expect(runJson.credits_reserved).toBe(6);
    expect(runJson.credits_committed).toBe(5);
    expect(runJson.credits_refunded).toBe(1);
    await expect(page.getByTestId('wallet-balance')).toHaveText('55 cr');
    assertBookkeepingDeliverablesBalanced(runJson as unknown as Record<string, unknown>);

    // Capture Executive Report baseline and profile YTD before 0-credit edit
    const execBeforeText = await page.locator('main').innerText();
    const profBefore = (await (await page.request.get('/api/profile')).json()) as {
      profile: { ytd_gross_sales_centavos: number; ytd_expenses_centavos: number };
    };

    // Switch to Document Entries and verify zero raw snake_case flags, then perform 0-credit edits & recompute
    await page.getByTestId('deliverable-tab-entries').click();
    await expect(page.locator('main')).not.toContainText(/\b(needs_review|math_mismatch|duplicate_suspect)\b/);

    const firstInput = getFirstEntryTextInput(page);
    const [patchRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes(`/api/workspaces/${runJson.workspace_id}/rows`) && r.request().method() === 'PATCH',
      ),
      firstInput.fill('Cascade Verified Supplier Inc.'),
    ]);
    expect(patchRes.ok()).toBe(true);
    const patchJson1 = (await patchRes.json()) as Record<string, unknown>;
    expect(patchJson1.recalculated_summary || patchJson1.deliverables).toBeTruthy();
    if (patchJson1.deliverables) {
      assertBookkeepingDeliverablesBalanced(patchJson1);
    }

    // Perform numeric gross or include_in_books toggle edit at 0 Credits and verify deliverable metrics update
    const firstGross = getFirstEntryNumberInput(page);
    const firstSwitch = page.locator('main [role="switch"]').first();
    let patchJson2: Record<string, unknown>;
    if ((await firstGross.count()) > 0 && (await firstGross.isVisible())) {
      const oldVal = Number(await firstGross.inputValue());
      const newVal = (Number.isFinite(oldVal) ? oldVal + 560 : 1680).toFixed(2);
      const [numRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(`/api/workspaces/${runJson.workspace_id}/rows`) && r.request().method() === 'PATCH',
        ),
        firstGross.fill(newVal),
      ]);
      expect(numRes.ok()).toBe(true);
      patchJson2 = (await numRes.json()) as Record<string, unknown>;
    } else {
      await expect(firstSwitch).toBeVisible();
      const [swRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(`/api/workspaces/${runJson.workspace_id}/rows`) && r.request().method() === 'PATCH',
        ),
        firstSwitch.click(),
      ]);
      expect(swRes.ok()).toBe(true);
      patchJson2 = (await swRes.json()) as Record<string, unknown>;
    }
    expect(patchJson2.recalculated_summary || patchJson2.deliverables).toBeTruthy();
    if (patchJson2.deliverables) {
      assertBookkeepingDeliverablesBalanced(patchJson2);
    }
    await expect(page.getByText('Saved (0 Credits)')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('wallet-balance')).toHaveText('55 cr');

    await page.getByTestId('deliverable-tab-executive').click();
    const execAfterText = await page.locator('main').innerText();
    expect(execAfterText).not.toBe(execBeforeText);

    const profAfter = (await (await page.request.get('/api/profile')).json()) as {
      profile: { ytd_gross_sales_centavos: number; ytd_expenses_centavos: number };
    };
    expect(profAfter.profile.ytd_gross_sales_centavos).toBeGreaterThanOrEqual(0);
    expect(profBefore.profile.ytd_gross_sales_centavos).toBeGreaterThan(0);

    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Tier 3 Cascade /onboarding');
  });

  test('E2E-T3-02: Multi-period carry-forward — Period 1 closing balances feed Period 2 and accumulate YTD accurately', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't3-02',
      businessName: 'Carry Forward Trading',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    // Period 1: October 2026
    const p1Upload = await uploadArtifactsViaApi(page, [
      { filename: 'oct-sales.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(71), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'oct-expense.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(72), category: 'EXPENSE_RECEIPT' },
    ]);
    const p1Res = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: p1Upload.workspaceId,
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        checked_categories: ['SALES_SERVICE_INVOICE', 'EXPENSE_RECEIPT'],
        opening_balances: {
          cash_on_hand_centavos: 100_000,
          bank_balance_centavos: 500_000,
          ewallet_balance_centavos: 50_000,
        },
        items: p1Upload.mappedItems,
      },
    });
    expect(p1Res.ok()).toBe(true);
    const p1Json = (await p1Res.json()) as Record<string, unknown>;
    assertBookkeepingDeliverablesBalanced(p1Json);

    const profP1Res = await page.request.get('/api/profile');
    const profP1 = (await profP1Res.json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        ytd_net_income_centavos: number;
        cash_on_hand_centavos: number;
        bank_balance_centavos: number;
        ewallet_balance_centavos: number;
        ar_balance_centavos: number;
        ap_balance_centavos: number;
        last_closed_period: string | null;
      };
    };
    expect(profP1.profile.ytd_gross_sales_centavos).toBeGreaterThan(0);
    expect(profP1.profile.last_closed_period).toBeTruthy();

    // Period 2: November 2026 carrying forward Period 1 ending balances
    const p2Upload = await uploadArtifactsViaApi(page, [
      { filename: 'nov-sales.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(73), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'nov-utility.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(74), category: 'UTILITY_RENT_TELECOM' },
    ]);
    const p2Res = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: p2Upload.workspaceId,
        period_start: '2026-11-01',
        period_end: '2026-11-30',
        checked_categories: ['SALES_SERVICE_INVOICE', 'UTILITY_RENT_TELECOM'],
        opening_balances: {
          cash_on_hand_centavos: profP1.profile.cash_on_hand_centavos,
          bank_balance_centavos: profP1.profile.bank_balance_centavos,
          ewallet_balance_centavos: profP1.profile.ewallet_balance_centavos,
          ar_balance_centavos: profP1.profile.ar_balance_centavos,
          ap_balance_centavos: profP1.profile.ap_balance_centavos,
        },
        items: p2Upload.mappedItems,
      },
    });
    expect(p2Res.ok()).toBe(true);
    const p2Json = (await p2Res.json()) as {
      deliverables?: {
        bir_tax_compliance?: {
          income_tax_summary?: {
            prior_ytd_gross_sales_centavos?: number;
            period_gross_sales_centavos?: number;
            cumulative_ytd_gross_sales_centavos?: number;
          };
        };
        profile_rollforward?: {
          ytd_gross_sales_centavos: number;
          ytd_expenses_centavos: number;
          ytd_net_income_centavos: number;
          cash_on_hand_centavos: number;
          bank_balance_centavos: number;
          ewallet_balance_centavos: number;
          ar_balance_centavos: number;
          ap_balance_centavos: number;
          last_closed_period: string;
        };
      };
    };
    assertBookkeepingDeliverablesBalanced(p2Json as unknown as Record<string, unknown>);

    const p2PeriodSales = Number(
      p2Json.deliverables?.bir_tax_compliance?.income_tax_summary?.period_gross_sales_centavos ?? 0,
    );
    expect(p2PeriodSales).toBeGreaterThan(0);
    const rf2 = p2Json.deliverables?.profile_rollforward;
    expect(rf2, 'Period 2 deliverables.profile_rollforward missing').toBeTruthy();

    const profP2Res = await page.request.get('/api/profile');
    const profP2 = (await profP2Res.json()) as {
      profile: {
        ytd_gross_sales_centavos: number;
        ytd_expenses_centavos: number;
        ytd_net_income_centavos: number;
        cash_on_hand_centavos: number;
        bank_balance_centavos: number;
        ewallet_balance_centavos: number;
        ar_balance_centavos: number;
        ap_balance_centavos: number;
        last_closed_period: string | null;
      };
    };

    expect(profP2.profile.ytd_gross_sales_centavos).toBe(profP1.profile.ytd_gross_sales_centavos + p2PeriodSales);
    expect(profP2.profile.ytd_gross_sales_centavos).toBe(rf2!.ytd_gross_sales_centavos);
    expect(profP2.profile.ytd_expenses_centavos).toBe(rf2!.ytd_expenses_centavos);
    expect(profP2.profile.ytd_net_income_centavos).toBe(rf2!.ytd_net_income_centavos);
    expect(profP2.profile.cash_on_hand_centavos).toBe(rf2!.cash_on_hand_centavos);
    expect(profP2.profile.bank_balance_centavos).toBe(rf2!.bank_balance_centavos);
    expect(profP2.profile.ewallet_balance_centavos).toBe(rf2!.ewallet_balance_centavos);
    expect(profP2.profile.ar_balance_centavos).toBe(rf2!.ar_balance_centavos);
    expect(profP2.profile.ap_balance_centavos).toBe(rf2!.ap_balance_centavos);
    expect(profP2.profile.last_closed_period).toBe(rf2!.last_closed_period);
    expect(profP2.profile.last_closed_period).not.toBe(profP1.profile.last_closed_period);

    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    await expect(page.getByTestId('profile-last-closed-period')).toContainText(/2026|Nov/i);
  });

  test('E2E-T3-03: Duplicate Idempotency-Key replays safely without double credit charge or double YTD rollforward', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't3-03',
      businessName: 'Idempotent Store PH',
      taxRegime: 'NON_VAT_8',
      sachetsToBuy: 1,
    });

    const upload = await uploadArtifactsViaApi(page, [
      { filename: 'idem-sales.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(81), category: 'SALES_SERVICE_INVOICE' },
      { filename: 'idem-expense.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(82), category: 'EXPENSE_RECEIPT' },
    ]);

    const idempotencyKey = crypto.randomUUID();
    const payload = {
      workspace_id: upload.workspaceId,
      period_start: '2026-11-01',
      period_end: '2026-11-30',
      checked_categories: ['SALES_SERVICE_INVOICE', 'EXPENSE_RECEIPT'],
      items: upload.mappedItems,
    };

    const firstRes = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': idempotencyKey },
      data: payload,
    });
    expect(firstRes.ok()).toBe(true);
    const firstJson = (await firstRes.json()) as { credits_committed: number };

    const walletAfterFirst = (await (await page.request.get('/api/wallet')).json()) as {
      balances: { accountant: number };
    };
    const profileAfterFirst = (await (await page.request.get('/api/profile')).json()) as {
      profile: { ytd_gross_sales_centavos: number; ytd_expenses_centavos: number };
    };

    // Replay exact same Idempotency-Key
    const secondRes = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': idempotencyKey },
      data: payload,
    });
    expect([200, 409]).toContain(secondRes.status());

    const walletAfterSecond = (await (await page.request.get('/api/wallet')).json()) as {
      balances: { accountant: number };
    };
    const profileAfterSecond = (await (await page.request.get('/api/profile')).json()) as {
      profile: { ytd_gross_sales_centavos: number; ytd_expenses_centavos: number };
    };

    expect(walletAfterSecond.balances.accountant).toBe(60 - firstJson.credits_committed);
    expect(walletAfterSecond.balances.accountant).toBe(walletAfterFirst.balances.accountant);
    expect(profileAfterSecond.profile.ytd_gross_sales_centavos).toBe(
      profileAfterFirst.profile.ytd_gross_sales_centavos,
    );
    expect(profileAfterSecond.profile.ytd_expenses_centavos).toBe(profileAfterFirst.profile.ytd_expenses_centavos);
  });
});

test.describe('Tier 4 — Real-World PH MSME Monthly Close Scenarios (375x812)', () => {
  test('E2E-T4-01: Aling Nena Sari-Sari Store (NON_VAT_8) monthly close with POS Z-reading, Puregold bills, Meralco, GCash & inventory', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't4-01',
      businessName: 'Aling Nena Sari-Sari Store',
      taxRegime: 'NON_VAT_8',
      industry: 'retail_sarisari',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    const cats: DocumentCategoryCode[] = [
      'POS_Z_READING',
      'OFFICIAL_COLLECTION_RECEIPT',
      'SUPPLIER_BILL_INVOICE',
      'UTILITY_RENT_TELECOM',
      'BANK_EWALLET_STATEMENT',
      'INVENTORY_FIXED_ASSET',
    ];
    for (const c of cats) await ensureCategoryChecked(page, c);

    await page.getByTestId('doc-upload-POS_Z_READING').setInputFiles([
      { name: 'nena-pos-z-reading.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(91) },
    ]);
    await page.getByTestId('doc-upload-OFFICIAL_COLLECTION_RECEIPT').setInputFiles([
      { name: 'nena-collection-receipt.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(92) },
    ]);
    await page.getByTestId('doc-upload-SUPPLIER_BILL_INVOICE').setInputFiles([
      { name: 'puregold-supplier-invoice.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(93) },
    ]);
    await page.getByTestId('doc-upload-UTILITY_RENT_TELECOM').setInputFiles([
      { name: 'meralco-maynilad-bill.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(94) },
    ]);
    await page.getByTestId('doc-upload-BANK_EWALLET_STATEMENT').setInputFiles([
      {
        name: 'nena-gcash.csv',
        mimeType: 'text/csv',
        buffer: makeCsvBuffer([
          ['2026-11-05', 'POS GCash QR Sales', 'GC-NENA-1', '0.00', '18500.00', '28500.00'],
          ['2026-11-10', 'Puregold Wholesale Restock', 'PG-NENA-2', '9800.00', '0.00', '18700.00'],
        ]),
      },
    ]);
    await page.getByTestId('doc-upload-INVENTORY_FIXED_ASSET').setInputFiles([
      { name: 'nena-ending-inventory.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(95) },
    ]);

    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as Record<string, unknown>;
    assertBookkeepingDeliverablesBalanced(runJson);

    await page.getByTestId('deliverable-tab-tax').click();
    await expect(page.locator('main')).toContainText(/8%|250,000|NON_VAT_8|Non-VAT/i);

    const xlsxPromise = page.waitForEvent('download');
    await page.getByTestId('export-xlsx-btn').click();
    const xlsxDl = await xlsxPromise;
    const wb = XLSX.read(fs.readFileSync((await xlsxDl.path())!), { type: 'buffer' });
    expect(wb.SheetNames).toEqual(expect.arrayContaining([...EXPECTED_XLSX_SHEETS]));

    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Tier 4 Aling Nena');
  });

  test('E2E-T4-02: Kuya Carlo Design & IT Services (NON_VAT_8) monthly close with Service Invoices, CRs, BPI & prior balances', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't4-02',
      businessName: 'Kuya Carlo Design & IT Services',
      taxRegime: 'NON_VAT_8',
      industry: 'services_contractor',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    const cats: DocumentCategoryCode[] = [
      'SALES_SERVICE_INVOICE',
      'OFFICIAL_COLLECTION_RECEIPT',
      'UTILITY_RENT_TELECOM',
      'BANK_EWALLET_STATEMENT',
      'PRIOR_TAX_OPENING_BALANCE',
    ];
    for (const c of cats) await ensureCategoryChecked(page, c);

    await page.getByTestId('doc-upload-SALES_SERVICE_INVOICE').setInputFiles([
      { name: 'carlo-service-invoice.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(101) },
    ]);
    await page.getByTestId('doc-upload-OFFICIAL_COLLECTION_RECEIPT').setInputFiles([
      { name: 'carlo-collection-receipt.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(102) },
    ]);
    await page.getByTestId('doc-upload-UTILITY_RENT_TELECOM').setInputFiles([
      { name: 'carlo-pldt-coworking.jpg', mimeType: 'image/jpeg', buffer: makeValidJpeg(103) },
    ]);
    await page.getByTestId('doc-upload-BANK_EWALLET_STATEMENT').setInputFiles([
      {
        name: 'carlo-bpi-statement.csv',
        mimeType: 'text/csv',
        buffer: makeCsvBuffer([
          ['2026-11-12', 'Client Retainer Transfer', 'BPI-901', '0.00', '45000.00', '125000.00'],
          ['2026-11-18', 'PLDT Fiber Business', 'PLDT-902', '2899.00', '0.00', '122101.00'],
        ]),
      },
    ]);
    await page.getByTestId('doc-upload-PRIOR_TAX_OPENING_BALANCE').setInputFiles([
      { name: 'carlo-prior-1701q.pdf', mimeType: 'application/pdf', buffer: await makeValidPdf(1) },
    ]);

    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as Record<string, unknown>;
    assertBookkeepingDeliverablesBalanced(runJson);

    await page.getByTestId('deliverable-tab-tax').click();
    await expect(page.locator('main')).toContainText(/RA\s*11976|Invoice|Supplementary/i);
    await page.getByTestId('deliverable-tab-recon').click();
    await assertNoHorizontalOverflow(page, 'Tier 4 Kuya Carlo recon');

    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-cash-bank-ewallet')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ar-ap')).toContainText(/₱/);
  });

  test('E2E-T4-03: Ate Bea Shopee & TikTok Shop crosses ₱3,000,000 VAT threshold across two periods', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't4-03',
      businessName: 'Ate Bea Shopee & TikTok Shop',
      taxRegime: 'NON_VAT_8',
      industry: 'online_seller',
      sachetsToBuy: 1,
    });

    // Period 1: ₱1,800,000 marketplace payout -> below ₱3M threshold
    const p1Csv = makeCsvBuffer([
      ['2026-10-15', 'Shopee Seller Settlement', 'SHP-P1', '0.00', '1800000.00', '1800000.00'],
      ['2026-10-20', 'Supplier Inventory Purchase', 'SUP-P1', '850000.00', '0.00', '950000.00'],
    ]);
    const p1Up = await uploadArtifactsViaApi(page, [
      { filename: 'bea-oct-payout.csv', mimeType: 'text/csv', buffer: p1Csv, category: 'MARKETPLACE_PAYOUT' },
    ]);
    const p1Run = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: p1Up.workspaceId,
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        checked_categories: ['MARKETPLACE_PAYOUT'],
        items: p1Up.mappedItems,
      },
    });
    expect(p1Run.ok()).toBe(true);

    const prof1 = (await (await page.request.get('/api/profile')).json()) as {
      profile: { ytd_gross_sales_centavos: number; vat_threshold_alert: boolean };
    };
    expect(prof1.profile.ytd_gross_sales_centavos).toBeLessThan(300_000_000);
    expect(prof1.profile.vat_threshold_alert).toBe(false);

    // Period 2: +₱1,400,000 marketplace payout -> cumulative YTD >= ₱3,200,000 -> VAT alert triggers!
    const p2Csv = makeCsvBuffer([
      ['2026-11-15', 'TikTok Shop Settlement', 'TT-P2', '0.00', '1400000.00', '2350000.00'],
      ['2026-11-22', 'J&T / Shipping & Packaging', 'SHP-P2', '120000.00', '0.00', '2230000.00'],
    ]);
    const p2Up = await uploadArtifactsViaApi(page, [
      { filename: 'bea-nov-payout.csv', mimeType: 'text/csv', buffer: p2Csv, category: 'MARKETPLACE_PAYOUT' },
    ]);
    const p2Run = await page.request.post('/api/agents/accountant/run-bookkeeping', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        workspace_id: p2Up.workspaceId,
        period_start: '2026-11-01',
        period_end: '2026-11-30',
        checked_categories: ['MARKETPLACE_PAYOUT'],
        items: p2Up.mappedItems,
      },
    });
    expect(p2Run.ok()).toBe(true);

    const prof2 = (await (await page.request.get('/api/profile')).json()) as {
      profile: { ytd_gross_sales_centavos: number; vat_threshold_alert: boolean };
    };
    expect(prof2.profile.ytd_gross_sales_centavos).toBeGreaterThanOrEqual(300_000_000);
    expect(prof2.profile.vat_threshold_alert).toBe(true);

    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-vat-threshold-alert')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Tier 4 Ate Bea VAT threshold alert');
  });

  test('E2E-T4-04: Makati Dental & Wellness Clinic (VAT_12) full 11-category close with payroll, statutory & VAT', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't4-04',
      businessName: 'Makati Dental & Wellness Clinic',
      taxRegime: 'VAT_12',
      industry: 'clinic_salon',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    for (let i = 0; i < ALL_DOCUMENT_CATEGORIES.length; i += 1) {
      const cat = ALL_DOCUMENT_CATEGORIES[i];
      await ensureCategoryChecked(page, cat);
      if (cat === 'BANK_EWALLET_STATEMENT') {
        await page.getByTestId(`doc-upload-${cat}`).setInputFiles([
          {
            name: 'makati-clinic-bdo.csv',
            mimeType: 'text/csv',
            buffer: makeCsvBuffer([
              ['2026-11-08', 'Patient Billing Credit Card Settlement', 'BDO-1', '0.00', '89600.00', '289600.00'],
              ['2026-11-15', 'SSS PhilHealth Pag-IBIG Remittance', 'GOV-2', '12400.00', '0.00', '277200.00'],
            ]),
          },
        ]);
      } else {
        await page.getByTestId(`doc-upload-${cat}`).setInputFiles([
          { name: `clinic-${cat.toLowerCase()}.jpg`, mimeType: 'image/jpeg', buffer: makeValidJpeg(110 + i) },
        ]);
      }
    }

    await expectCreditEstimate(page, 11);
    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as {
      deliverables?: {
        bir_tax_compliance?: {
          tax_regime: string;
          ra11976_summary: {
            primary_invoice_count: number;
            supplementary_receipt_count: number;
            pos_z_reading_count: number;
            disallowed_input_vat_centavos: number;
          };
          vat_summary: {
            output_vat_centavos: number;
            claimable_input_vat_centavos: number;
            net_vat_payable_centavos: number;
            excess_input_vat_centavos: number;
          };
        };
        bank_reconciliation?: {
          matched_count: number;
          unmatched_expense_count: number;
          unmatched_deposit_count: number;
          lines: Array<unknown>;
        };
      };
    };
    assertBookkeepingDeliverablesBalanced(runJson as unknown as Record<string, unknown>);

    // Verify BIR RA 11976 VAT_12 tax compliance & Bank Reconciliation counts
    const bir = runJson.deliverables?.bir_tax_compliance;
    expect(bir, 'bir_tax_compliance missing').toBeTruthy();
    expect(bir!.tax_regime).toBe('VAT_12');
    expect(bir!.ra11976_summary.primary_invoice_count).toBeGreaterThanOrEqual(2);
    expect(bir!.ra11976_summary.supplementary_receipt_count).toBeGreaterThanOrEqual(1);
    expect(bir!.ra11976_summary.disallowed_input_vat_centavos).toBeGreaterThanOrEqual(0);
    expect(bir!.vat_summary.output_vat_centavos).toBeGreaterThan(0);
    expect(bir!.vat_summary.claimable_input_vat_centavos).toBeGreaterThan(0);
    expect(bir!.vat_summary.output_vat_centavos - bir!.vat_summary.claimable_input_vat_centavos).toBe(
      bir!.vat_summary.net_vat_payable_centavos - bir!.vat_summary.excess_input_vat_centavos,
    );

    const recon = runJson.deliverables?.bank_reconciliation;
    expect(recon, 'bank_reconciliation missing').toBeTruthy();
    expect(recon!.lines.length).toBeGreaterThanOrEqual(2);
    expect(recon!.matched_count + recon!.unmatched_expense_count + recon!.unmatched_deposit_count).toBe(
      recon!.lines.length,
    );

    for (const tabId of DELIVERABLE_TABS) {
      await page.getByTestId(tabId).click();
      await assertNoHorizontalOverflow(page, `Tier 4 Clinic ${tabId}`);
    }

    await page.getByTestId('deliverable-tab-tax').click();
    await expect(page.locator('main')).toContainText(/Output VAT/i);
    await expect(page.locator('main')).toContainText(/Input VAT/i);
    await expect(page.locator('main')).toContainText(/RA\s*11976|Invoice/i);

    await page.getByTestId('deliverable-tab-recon').click();
    await expect(page.locator('main')).toContainText(/Matched|Unmatched|Reconcil/i);

    // Export all 3 formats and confirm valid headers & 8 sheets
    const csvPromise = page.waitForEvent('download');
    await page.getByTestId('export-csv-btn').click();
    expect(fs.readFileSync((await (await csvPromise).path())!, 'utf8').length).toBeGreaterThan(30);

    const xlsxPromise = page.waitForEvent('download');
    await page.getByTestId('export-xlsx-btn').click();
    const wb = XLSX.read(fs.readFileSync((await (await xlsxPromise).path())!), { type: 'buffer' });
    expect(wb.SheetNames).toEqual(expect.arrayContaining([...EXPECTED_XLSX_SHEETS]));

    const pdfPromise = page.waitForEvent('download');
    await page.getByTestId('export-pdf-btn').click();
    const pdfBytes = fs.readFileSync((await (await pdfPromise).path())!);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Verify /onboarding profile rollforward summary reflects the full 11-category close
    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    await expect(page.getByTestId('profile-ytd-gross-sales')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ytd-expenses')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ytd-net-income')).toContainText(/₱/);
    await expect(page.getByTestId('profile-cash-bank-ewallet')).toContainText(/₱/);
    await expect(page.getByTestId('profile-ar-ap')).toContainText(/₱/);
    await expect(page.getByTestId('profile-last-closed-period')).not.toBeEmpty();
    await assertNoHorizontalOverflow(page, 'Tier 4 Clinic /onboarding');
  });

  test('E2E-T4-05: Manila Hardware & Trading (NON_VAT_PERCENTAGE) 3% Percentage Tax close, inline edit & exports', async ({
    page,
  }) => {
    await createFreshMsmeSession(page, {
      tag: 't4-05',
      businessName: 'Manila Hardware & Trading',
      taxRegime: 'NON_VAT_PERCENTAGE',
      industry: 'retail_sarisari',
      sachetsToBuy: 1,
    });

    await page.goto('/agents/accountant');
    await page.getByTestId('load-bookkeeping-sample-btn').click();

    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok()).toBe(true);
    const runJson = (await runRes.json()) as Record<string, unknown>;
    assertBookkeepingDeliverablesBalanced(runJson);

    await page.getByTestId('deliverable-tab-tax').click();
    await expect(page.locator('main')).toContainText(/3%|Percentage/i);

    await page.getByTestId('deliverable-tab-entries').click();
    const firstInput = getFirstEntryTextInput(page);
    await expect(firstInput).toBeVisible();
    await firstInput.fill('Manila Steel & Lumber Co.');
    await expect(page.getByText('Saved (0 Credits)')).toBeVisible({ timeout: 10_000 });

    const pdfPromise = page.waitForEvent('download');
    await page.getByTestId('export-pdf-btn').click();
    const pdfBytes = fs.readFileSync((await (await pdfPromise).path())!);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await page.goto('/onboarding');
    await expect(page.getByTestId('profile-bookkeeping-summary')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Tier 4 Manila Hardware');
  });
});
