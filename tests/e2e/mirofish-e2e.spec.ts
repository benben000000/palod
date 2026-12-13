import fs from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import * as XLSX from 'xlsx';

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow at ${label}: ${metrics.scrollWidth} > ${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

async function assertBoxInsideMobileViewport(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} boundingBox missing`).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} overflows 375px width`).toBeLessThanOrEqual(375);
  expect(box!.y + box!.height, `${label} overflows 812px height`).toBeLessThanOrEqual(812);
}

test.describe('Milestone M5 Mobile 375x812 — Client TIN Folder, Kaliwaan Preview, QR Ph Unlock & RA 10173 Purge', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('E2E-M5-01: Client TIN -> 0-Credit Kaliwaan Preview -> 7-Day QR Ph Top-Up -> Unlock -> Palengke Cash -> RA 10173 Purge -> XLSX', async ({
    page,
  }) => {
    const email = `e2e-m5-${Date.now()}-${Math.floor(Math.random() * 10000)}@tingi.test`;
    const signupRes = await page.request.post('/api/auth/sandbox-login', {
      data: {
        mode: 'signup',
        email,
        password: 'palod-e2e-password',
        full_name: 'Ate Nena E-Commerce',
      },
    });
    expect(signupRes.ok()).toBe(true);

    const profileRes = await page.request.post('/api/profile', {
      data: {
        business_name: 'Ate Nena E-Commerce',
        tin: '123-456-789-000',
        industry: 'ecommerce_seller',
        tax_regime: 'NON_VAT_8',
        pay_frequency: 'SEMI_MONTHLY',
        statutory_split_mode: 'HALF_ON_15TH_30TH',
        brand_voice: 'TAGLISH_FRIENDLY',
        target_audience: 'PH Online Buyers',
        primary_platform: 'FACEBOOK',
      },
    });
    expect(profileRes.ok()).toBe(true);

    await page.goto('/agents/accountant', { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'accountant-initial');

    // 1. P1-1 Multi-TIN Client Folder creation
    await page.getByTestId('new-client-folder-btn').click();
    await page.getByTestId('client-name-input').fill('Tindahan ni Mang Jose');
    await page.getByTestId('client-tin-input').fill('222-333-444-001');
    await page.getByTestId('save-client-folder-btn').click();
    await expect(page.getByTestId('agent-success-banner')).toContainText('Tindahan ni Mang Jose');

    // 2. Upload Shopee Income CSV + Outgoing Restock CSV under MARKETPLACE_PAYOUT (deterministic CSV-only Kaliwaan Preview at 0 credits)
    await page.getByTestId('doc-check-MARKETPLACE_PAYOUT').click();

    const shopeeCsv = Buffer.from(
      [
        'Order ID,Payout Completed Date,Username Buyer,Merchandise Subtotal,Total Released Amount,Commission Fee,Service Fee,Actual Shipping Fee,Buyer Paid Shipping Fee,Withholding Tax',
        'SHP-M5-01,2026-11-20,mareng_sally,1500.00,1220.00,-120.00,-60.00,100.00,50.00,-50.00',
      ].join('\n'),
      'utf8',
    );
    const expenseCsv = Buffer.from(
      [
        'transaction_date,description,reference_no,debit_php,credit_php,running_balance_php',
        '2026-11-20,Palengke Supplier Restock Note,NOTE-55,350.00,0.00,9650.00',
      ].join('\n'),
      'utf8',
    );

    await page.getByTestId('doc-upload-MARKETPLACE_PAYOUT').setInputFiles([
      {
        name: 'shopee-income.csv',
        mimeType: 'text/csv',
        buffer: shopeeCsv,
      },
      {
        name: 'palengke-restock.csv',
        mimeType: 'text/csv',
        buffer: expenseCsv,
      },
    ]);

    // 3. P0-2 Click 0-Credit Kaliwaan Preview
    const previewBtn = page.getByTestId('preview-kaliwaan-btn');
    await expect(previewBtn).toBeEnabled();
    await previewBtn.click();

    await expect(page.getByTestId('kaliwaan-watermark-banner')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('non-cas-banner')).toBeVisible();
    await expect(page.getByTestId('payout-leak-card')).toBeVisible();
    await expect(page.getByTestId('payout-leak-card')).toContainText('1,500.00');
    await assertNoHorizontalOverflow(page, 'kaliwaan-preview');

    // Grab workspace URL (?ws=...) so we return directly after QR Ph checkout
    const wsUrl = page.url();

    // 4. Click Unlock -> opens TopUpModal -> choose 7-Day Rollover -> pay via QR Ph
    await page.getByTestId('unlock-kaliwaan-btn').click();
    const modal = page.getByTestId('topup-modal');
    await expect(modal).toBeVisible();
    await assertBoxInsideMobileViewport(modal, 'TopUpModal');

    await page.getByTestId('topup-tier-select').click();
    await page.getByRole('option', { name: /7-Day Rollover/i }).click();
    await page.getByTestId('paymongo-checkout-btn').click();

    await page.waitForURL(/\/sandbox-checkout/);
    await assertNoHorizontalOverflow(page, 'sandbox-checkout');
    await expect(page.getByTestId('sandbox-confirm-pay-btn')).toContainText('QR Ph');
    await page.getByTestId('sandbox-confirm-pay-btn').click();

    await page.waitForURL(/\/wallet/);
    await page.goto(wsUrl, { waitUntil: 'networkidle' });

    await expect(page.getByTestId('unlock-kaliwaan-btn')).toBeVisible();
    await page.getByTestId('unlock-kaliwaan-btn').click();
    await expect(page.getByTestId('kaliwaan-watermark-banner')).toHaveCount(0, { timeout: 15000 });
    await expect(page.getByTestId('agent-success-banner')).toContainText('unlocked');

    // 5. P1-3 1-Tap Palengke Cash on Document Entries tab
    await page.getByTestId('deliverable-tab-entries').click();
    const palengkeBtn = page.locator('[data-testid^="palengke-cash-btn-"]').first();
    await expect(palengkeBtn).toBeVisible();
    const patchPromise = page.waitForResponse(
      (res) => res.url().includes('/rows') && res.request().method() === 'PATCH',
    );
    await palengkeBtn.click();
    const patchRes = await patchPromise;
    expect(patchRes.status()).toBe(200);

    // 6. P0-3 RA 10173 Delete Raw Uploaded Files
    await page.getByTestId('ra10173-purge-btn').click();
    await expect(page.getByTestId('ra10173-cert-badge')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('ra10173-cert-badge')).toContainText('RA10173-');

    // 7. Download .XLSX (0 credits) and verify Provenance & Digest inside workbook
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-xlsx-btn').click(),
    ]);
    const dlPath = await dl.path();
    expect(dlPath).toBeTruthy();
    const wb = XLSX.read(fs.readFileSync(dlPath!), { type: 'buffer' });
    expect(wb.SheetNames).toContain('Executive Report');
    expect(wb.SheetNames).toContain('Document Entries');
    const execText = XLSX.utils.sheet_to_csv(wb.Sheets['Executive Report']);
    expect(execText).toContain('Ledger SHA-256 Digest');
    expect(execText).toContain('RA 10173 Purge Certificate');

    await assertNoHorizontalOverflow(page, 'accountant-m5-final');
  });
});
