import { expect, type Page, test } from '@playwright/test';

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

async function signUpAndOnboard(page: Page, tag: string) {
  const email = `m9-${tag}-${Date.now()}-${Math.floor(Math.random() * 10000)}@palod.test`;
  await page.goto('/login?mode=signup');
  await page.getByTestId('signup-name-input').fill('Negosyo Owner Nena');
  await page.getByTestId('signup-email-input').fill(email);
  await page.getByTestId('signup-password-input').fill('palod1234');
  await page.getByTestId('signup-submit-btn').click();
  await page.waitForURL('**/onboarding');

  await page.getByTestId('onboarding-business-name').fill(`Nena 4Desk ${tag}`);
  await page.getByTestId('save-onboarding-btn').click();
  await page.waitForURL('**/');
  await expect(page.getByText(`Kumusta, Nena 4Desk ${tag}`)).toBeVisible();
}

test.describe('Milestone M9 Mobile 375x812 — All 4 PH Negosyo Desks & Auto-Filled Official Forms', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('E2E-M9-01: Top up All-4-Desks (400 cr) and execute 1-click workflows + form downloads across all 4 Desks without mobile overflow', async ({
    page,
  }) => {
    await signUpAndOnboard(page, 'full');

    // Buy NegosyoAllDesks199_7d (100 cr x All 4 Desks = 400 cr)
    await page.getByTestId('buy-bundle-NegosyoAllDesks199_7d').click();
    await expect(page.getByTestId('topup-modal')).toBeVisible();
    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL(/\/sandbox-checkout/);
    await page.getByTestId('sandbox-confirm-pay-btn').click();
    await page.waitForURL(/\/wallet/);
    await expect(page.getByTestId('reconcile-credits-added')).toContainText('400 credits added');
    await expect(page.getByTestId('wallet-balance-legal')).toHaveText('100 cr');
    await assertNoHorizontalOverflow(page, 'wallet-4desk');

    // DESK 1: Resibo BIR 2307 + CMS + BPLS Shield
    await page.goto('/agents/accountant', { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desk1-accountant');
    await page.getByTestId('run-bir-shield-btn').click();
    await expect(page.getByTestId('bir-shield-results')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('download-bir-forms-pdf-btn')).toBeVisible();
    await expect(page.getByTestId('download-sawt-dat-btn')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desk1-bir-shield-results');

    // DESK 2: Sweldo Pro (BIR 2316 + 1601-C + Backpay)
    await page.goto('/agents/payroll', { waitUntil: 'networkidle' });
    await page.getByTestId('tab-payroll-pro').click();
    await expect(page.getByTestId('payroll-pro-desk')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desk2-payroll-pro');
    await page.getByTestId('run-payroll-pro-btn').click();
    await expect(page.getByTestId('payroll-pro-results')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('download-payroll-statutory-pdf-btn')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desk2-payroll-results');

    // DESK 3: Singil & Kontrata Legal Shield (Zero-TIN Mode)
    await page.goto('/agents/legal', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('legal-shield-desk')).toBeVisible();
    await page.getByTestId('zero-tin-switch').click();
    await assertNoHorizontalOverflow(page, 'desk3-legal');
    await page.getByTestId('run-legal-shield-btn').click();
    await expect(page.getByTestId('legal-shield-results')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('download-legal-forms-pdf-btn')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desk3-legal-results');

    // DESK 4: Presyo & Profit-Locked Benta (BOM + Annex "A" Sworn Declaration)
    await page.goto('/agents/socmed', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('presyo-benta-desk')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desk4-socmed');
    await page.getByTestId('run-presyo-benta-btn').click();
    await expect(page.getByTestId('presyo-results')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('download-annex-a-pdf-btn')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desk4-presyo-results');
  });
});
