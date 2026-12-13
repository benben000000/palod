import fs from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';

// Valid minimal JPEG bytes (SOI + APP0 + EOI) so server magic-byte validation passes cleanly
const VALID_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
  0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

async function ensureCategoryChecked(page: Page, category: string) {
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

function getFirstEntryCounterpartyInput(page: Page): Locator {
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

test.describe('Tier 5 — 375x812 Mobile E2E Journeys', () => {
  test('Full MSME lifecycle: Onboarding -> Buy Sachet -> Scan -> 0-Credit Edit -> Expire -> Free Export -> Payroll Blocker & PDF', async ({
    page,
  }) => {
    // 1. Sandbox Demo Login & 1-Minute Free Business Profile Onboarding
    await page.goto('/login');
    await page.getByTestId('demo-login-btn').click();
    await page.waitForURL('**/onboarding');

    const overflowOnboarding = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflowOnboarding).toBe(false);

    await page.getByTestId('onboarding-business-name').fill('Ate Bea Sari-Sari & TikTok Shop');
    await page.getByTestId('save-onboarding-btn').click();
    await page.waitForURL('**/');

    // 2. Buy ₱50 AiAccountant50 Sachet via Sandbox PayMongo Checkout & verify TopUp modal fits 375x812
    await page.getByTestId('open-agent-accountant').click();
    await page.waitForURL('**/agents/accountant**');
    await page.getByTestId('top-up-btn').click();
    const initialTopUpBox = await page.getByTestId('topup-modal').boundingBox();
    expect(initialTopUpBox).toBeTruthy();
    expect(initialTopUpBox!.x).toBeGreaterThanOrEqual(0);
    expect(initialTopUpBox!.y).toBeGreaterThanOrEqual(0);
    expect(initialTopUpBox!.x + initialTopUpBox!.width).toBeLessThanOrEqual(375);
    expect(initialTopUpBox!.y + initialTopUpBox!.height).toBeLessThanOrEqual(812);

    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL('**/sandbox-checkout**');
    await page.getByTestId('sandbox-confirm-pay-btn').click();
    await page.waitForURL('**/wallet**');

    await expect(page.getByTestId('wallet-balance')).toHaveText('60 cr');
    await page.getByTestId('resume-workspace-btn').click();
    await page.waitForURL('**/agents/accountant**');

    // Verify Sachet Buckets dialog fits cleanly inside 375x812 mobile viewport
    await page.getByTestId('sachet-pill').click();
    const bucketDialog = page.getByRole('dialog');
    await expect(bucketDialog).toBeVisible();
    const bucketBox = await bucketDialog.boundingBox();
    expect(bucketBox).toBeTruthy();
    expect(bucketBox!.x).toBeGreaterThanOrEqual(0);
    expect(bucketBox!.y).toBeGreaterThanOrEqual(0);
    expect(bucketBox!.x + bucketBox!.width).toBeLessThanOrEqual(375);
    expect(bucketBox!.y + bucketBox!.height).toBeLessThanOrEqual(812);
    await page.getByRole('button', { name: 'Close' }).click();

    // 3. Check categories + Upload 3 docs -> Reserve & Commit (57 cr remaining) -> 0-Credit Inline Edit persists
    await ensureCategoryChecked(page, 'SALES_SERVICE_INVOICE');
    await ensureCategoryChecked(page, 'EXPENSE_RECEIPT');
    await ensureCategoryChecked(page, 'UTILITY_RENT_TELECOM');

    await page.getByTestId('doc-upload-SALES_SERVICE_INVOICE').setInputFiles([
      { name: 'sales-invoice-1.jpg', mimeType: 'image/jpeg', buffer: VALID_JPEG_BYTES },
    ]);
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'expense-receipt-2.jpg', mimeType: 'image/jpeg', buffer: VALID_JPEG_BYTES },
    ]);
    await page.getByTestId('doc-upload-UTILITY_RENT_TELECOM').setInputFiles([
      { name: 'meralco-bill-3-mismatch.jpg', mimeType: 'image/jpeg', buffer: VALID_JPEG_BYTES },
    ]);

    await expectCreditEstimate(page, 3);
    const [runRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    expect(runRes.ok(), `Bookkeeping run failed: ${runRes.status()} ${await runRes.text()}`).toBe(true);

    await expect(page.getByTestId('agent-success-banner')).toBeVisible();
    await expect(page.getByTestId('wallet-balance')).toHaveText('57 cr');

    await page.getByTestId('deliverable-tab-entries').click();
    const firstEntryInput = getFirstEntryCounterpartyInput(page);
    await expect(firstEntryInput).toBeVisible();
    const entryInputBox = await firstEntryInput.boundingBox();
    expect(entryInputBox).toBeTruthy();
    expect(entryInputBox!.width).toBeGreaterThanOrEqual(260); // Full-width mobile ledger slip (never snipped!)
    await firstEntryInput.fill('Edited Sari-Sari Supplier');
    await expect(page.getByText('Saved (0 Credits)')).toBeVisible({ timeout: 10000 });
    await page.reload();
    await page.getByTestId('deliverable-tab-entries').click();
    await expect(getFirstEntryCounterpartyInput(page)).toHaveValue('Edited Sari-Sari Supplier');
    await expect(page.getByTestId('wallet-balance')).toHaveText('57 cr');

    const overflowTable = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflowTable).toBe(false);

    // 4. Expire sachet -> Verify new AI run returns 403 PROMO_EXPIRED modal (with HOLD alert fitting 375x812), while Export .XLSX still works (0 Credits)
    const expRes = await page.request.post('/api/wallet', {
      data: { action: 'expire_now', agent_code: 'accountant' },
    });
    expect(expRes.ok()).toBe(true);
    await page.reload();

    await ensureCategoryChecked(page, 'EXPENSE_RECEIPT');
    await page.getByTestId('doc-upload-EXPENSE_RECEIPT').setInputFiles([
      { name: 'receipt-after-expiry.jpg', mimeType: 'image/jpeg', buffer: VALID_JPEG_BYTES },
    ]);
    await page.getByTestId('run-bookkeeping-btn').click();
    await expect(page.getByTestId('topup-modal')).toBeVisible();
    const expiredTopUpBox = await page.getByTestId('topup-modal').boundingBox();
    const expiredCtaBox = await page.getByTestId('paymongo-checkout-btn').boundingBox();
    expect(expiredTopUpBox).toBeTruthy();
    expect(expiredCtaBox).toBeTruthy();
    expect(expiredTopUpBox!.x).toBeGreaterThanOrEqual(0);
    expect(expiredTopUpBox!.y).toBeGreaterThanOrEqual(0);
    expect(expiredTopUpBox!.x + expiredTopUpBox!.width).toBeLessThanOrEqual(375);
    expect(expiredTopUpBox!.y + expiredTopUpBox!.height).toBeLessThanOrEqual(812);
    expect(expiredCtaBox!.y + expiredCtaBox!.height).toBeLessThanOrEqual(812);
    await page.getByRole('button', { name: 'Close' }).click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-xlsx-btn').click();
    const xlsxDownload = await downloadPromise;
    expect(xlsxDownload.suggestedFilename()).toContain('.xlsx');

    // 5. Payroll Flow: Buy AiPayroll50 -> Scan DTR with missing punch -> Blocked 422 -> Fix punch -> Compute -> 2-up PDF Payslip
    await page.goto('/agents/payroll');
    await page.getByTestId('top-up-btn').click();
    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL('**/sandbox-checkout**');
    await page.getByTestId('sandbox-confirm-pay-btn').click();
    await page.waitForURL('**/wallet**');
    await page.getByTestId('resume-workspace-btn').click();

    await page.getByTestId('dropzone-file-input').setInputFiles([
      { name: 'dtr-missing-punch.jpg', mimeType: 'image/jpeg', buffer: VALID_JPEG_BYTES },
    ]);
    await page.getByTestId('run-card1-btn').click();
    await expect(page.getByTestId('wallet-balance')).toHaveText('58 cr');

    await page.getByTestId('tab-card2').click();
    await expect(page.getByTestId('unresolved-dtr-alert')).toBeVisible();
    await page.getByTestId('compute-payroll-btn').click();
    await expect(page.getByTestId('agent-error-banner')).toContainText('time-out');
    await expect(page.getByTestId('wallet-balance')).toHaveText('58 cr'); // 0 credits deducted!

    // Fix missing time_out in 0-credit table
    const missingTimeOutInput = page.locator('[data-testid^="dtr-timeout-"]').first();
    await missingTimeOutInput.fill('17:00');
    await expect(page.getByTestId('unresolved-dtr-alert')).toBeHidden({ timeout: 10000 });

    await page.getByTestId('compute-payroll-btn').click();
    await expect(page.getByTestId('wallet-balance')).toHaveText('53 cr');

    await page.getByTestId('tab-card3').click();
    await page.getByTestId('generate-payslips-btn').click();
    await expect(page.getByTestId('wallet-balance')).toHaveText('51 cr'); // 2 employees = 2 cr

    const pdfDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-pdf-btn').click();
    const pdfDownload = await pdfDownloadPromise;
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).toBeTruthy();
    const pdfBytes = fs.readFileSync(pdfPath!);
    expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  test('Full Interactive Demo Flow: Landing -> Account Signup -> Profile Edit -> Sample Upload & Bank Reconcile -> Timer Controls -> Sign Out', async ({
    page,
  }) => {
    const uniqueEmail = `demo-${Date.now()}@myshop.ph`;

    // 1. Public Landing Page for unauthenticated visitors
    await page.goto('/');
    await expect(page.getByTestId('landing-page')).toBeVisible();
    await page.getByTestId('landing-signup-btn').click();
    await page.waitForURL('**/login?mode=signup');

    // 2. Account Creation -> Profile Setup
    await page.getByTestId('signup-name-input').fill('Kuya Jun');
    await page.getByTestId('signup-email-input').fill(uniqueEmail);
    await page.getByTestId('signup-password-input').fill('palod123');
    await page.getByTestId('signup-submit-btn').click();
    await page.waitForURL('**/onboarding');

    await page.getByTestId('onboarding-business-name').fill('Jun Hardware & Supply');
    await page.getByTestId('save-onboarding-btn').click();
    await page.waitForURL('**/');
    await expect(page.getByText('Kumusta, Jun Hardware & Supply')).toBeVisible();

    // 3. Edit Existing Business Profile (verify pre-fill persistence)
    await page.getByTestId('edit-profile-btn').click();
    await page.waitForURL('**/onboarding');
    await expect(page.getByTestId('onboarding-business-name')).toHaveValue('Jun Hardware & Supply');
    await page.getByTestId('onboarding-business-name').fill('Jun Hardware Trading');
    await page.getByTestId('save-onboarding-btn').click();
    await page.waitForURL('**/');
    await expect(page.getByText('Kumusta, Jun Hardware Trading')).toBeVisible();

    // 4. Pa-Load Resibo & run 1-click Sample Receipts + Sample Bank CSV Reconciliation
    await page.getByTestId('open-agent-accountant').click();
    await page.waitForURL('**/agents/accountant**');
    await page.getByTestId('top-up-btn').click();
    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL('**/sandbox-checkout**');
    await page.getByTestId('sandbox-confirm-pay-btn').click();
    await page.waitForURL('**/wallet**');
    await page.getByTestId('resume-workspace-btn').click();

    await page.getByTestId('load-bookkeeping-sample-btn').click();
    const estimatedCredits = await expectCreditEstimate(page);
    expect(estimatedCredits).toBeGreaterThan(0);

    const startBalText = await page.getByTestId('wallet-balance').innerText();
    const startBal = Number(startBalText.replace(/[^\d]/g, ''));

    const [bookkeepingRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/agents/accountant/run-bookkeeping') && r.request().method() === 'POST'),
      page.getByTestId('run-bookkeeping-btn').click(),
    ]);
    const bookkeepingText = await bookkeepingRes.text();
    expect(bookkeepingRes.ok(), `Bookkeeping run failed: ${bookkeepingRes.status()} ${bookkeepingText}`).toBe(true);
    const bookkeepingJson = JSON.parse(bookkeepingText) as { credits_committed: number };
    expect(bookkeepingJson.credits_committed).toBeGreaterThan(0);

    await expect(page.getByTestId('agent-success-banner')).toBeVisible();
    await expect(page.getByTestId('wallet-balance')).toHaveText(`${startBal - bookkeepingJson.credits_committed} cr`);

    const deliverableTabs = [
      'deliverable-tab-executive',
      'deliverable-tab-journals',
      'deliverable-tab-ledger',
      'deliverable-tab-statements',
      'deliverable-tab-recon',
      'deliverable-tab-tax',
      'deliverable-tab-entries',
    ] as const;
    for (const tabId of deliverableTabs) {
      await page.getByTestId(tabId).click();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `Horizontal overflow on ${tabId}`).toBe(false);
    }

    // 5. Demo Timer Controls (45m low -> Expire -> Sign Out back to Landing Page)
    await page.getByTestId('sachet-pill').click();
    await page.getByTestId('demo-timer-low-btn').click();
    await page.getByTestId('demo-timer-expire-btn').click();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('sachet-pill')).toContainText('Expired');

    await page.getByTestId('sign-out-btn').click();
    await expect(page.getByTestId('landing-page')).toBeVisible();
  });
});
