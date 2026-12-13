import { expect, type Locator, type Page, test } from '@playwright/test';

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
  expect(box!.x + box!.width, `${label} overflows 375px`).toBeLessThanOrEqual(375);
  expect(box!.y + box!.height, `${label} overflows 812px`).toBeLessThanOrEqual(812);
}

async function signUpAndOnboard(page: Page, tag: string) {
  const email = `bnd-${tag}-${Date.now()}-${Math.floor(Math.random() * 10000)}@palod.test`;
  await page.goto('/login?mode=signup');
  await page.getByTestId('signup-name-input').fill('Bookkeeper Bea');
  await page.getByTestId('signup-email-input').fill(email);
  await page.getByTestId('signup-password-input').fill('palod1234');
  await page.getByTestId('signup-submit-btn').click();
  await page.waitForURL('**/onboarding');

  await page.getByTestId('onboarding-business-name').fill(`Bea Desk ${tag}`);
  await page.getByTestId('save-onboarding-btn').click();
  await page.waitForURL('**/');
  await expect(page.getByText(`Kumusta, Bea Desk ${tag}`)).toBeVisible();
}

test.describe('Milestone M7 Mobile 375x812 — 1-Tap Bundle Store, All-Desks Combo & Post-Unlock 3-Client Flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('E2E-BND-01: Guest Landing showcases Sachets & Bundles; Home 1-Tap All-3-Desks Combo grants 100 cr across Resibo, Benta & Sweldo', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('landing-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'PALOD' })).toBeVisible();
    await expect(page.getByTestId('landing-teaser-demo-btn')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'landing-bundles');

    await signUpAndOnboard(page, 'alldesks');
    await expect(page.getByTestId('home-bundle-shelf')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'home-bundle-shelf');

    await page.getByTestId('buy-bundle-NegosyoAllDesks199_7d').click();
    const modal = page.getByTestId('topup-modal');
    await expect(modal).toBeVisible();
    await assertBoxInsideMobileViewport(modal, 'TopUpModal All-3-Desks');
    await expect(modal).toContainText('₱199.00');
    await expect(modal).toContainText('100 cr × All 4 Desks');

    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL(/\/sandbox-checkout/);
    await expect(page.getByTestId('sandbox-confirm-pay-btn')).toContainText('₱199.00');
    await page.getByTestId('sandbox-confirm-pay-btn').click();

    await page.waitForURL(/\/wallet/);
    await expect(page.getByTestId('reconcile-credits-added')).toContainText('400 credits added');
    await expect(page.getByTestId('wallet-bundle-shelf')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'wallet-after-alldesks');

    // Verify 100 cr landed in each of the 4 desks
    await page.goto('/agents/accountant', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('wallet-balance')).toHaveText('100 cr');
    await page.goto('/agents/socmed', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('wallet-balance')).toHaveText('100 cr');
    await page.goto('/agents/payroll', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('wallet-balance')).toHaveText('100 cr');
    await page.goto('/agents/legal', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('wallet-balance')).toHaveText('100 cr');
  });

  test('E2E-BND-02: Setup 3 Client Folders in 1 click -> Unlock Client #1 -> Post-Unlock 3-Client Desktop Bundle (₱399 / 450 cr)', async ({
    page,
  }) => {
    await signUpAndOnboard(page, '3client');

    await page.goto('/agents/accountant', { waitUntil: 'networkidle' });
    await page.getByTestId('batch-3-clients-btn').click();
    await expect(page.getByTestId('batch-3-clients-dialog')).toBeVisible();
    await page.getByTestId('batch-client-name-0').fill('Client Uno Shop');
    await page.getByTestId('batch-client-name-1').fill('Client Dos Café');
    await page.getByTestId('batch-client-name-2').fill('Client Tres Hardware');
    await page.getByTestId('save-batch-3-clients-btn').click();
    await expect(page.getByTestId('agent-success-banner')).toContainText('Created 3 client folders');

    // Upload deterministic Shopee CSV & preview at 0 credits
    await page.getByTestId('doc-check-MARKETPLACE_PAYOUT').click();
    const shopeeCsv = Buffer.from(
      [
        'Order ID,Payout Completed Date,Username Buyer,Merchandise Subtotal,Total Released Amount,Commission Fee',
        'SHP-BND-1,2026-11-22,buyer_uno,1000.00,900.00,-100.00',
      ].join('\n'),
      'utf8',
    );
    await page.getByTestId('doc-upload-MARKETPLACE_PAYOUT').setInputFiles({
      name: 'uno-shopee.csv',
      mimeType: 'text/csv',
      buffer: shopeeCsv,
    });
    await page.getByTestId('preview-kaliwaan-btn').click();
    await expect(page.getByTestId('kaliwaan-watermark-banner')).toBeVisible({ timeout: 15000 });

    // Top-up quick-pick 24h Sachet to unlock Client #1, then trigger Post-Unlock 3-Client Bundle Upsell
    await page.getByTestId('unlock-kaliwaan-btn').click();
    const modal = page.getByTestId('topup-modal');
    await expect(modal).toBeVisible();
    await assertBoxInsideMobileViewport(modal, 'TopUpModal Quick-Pick Grid');
    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL(/\/sandbox-checkout/);
    await page.getByTestId('sandbox-confirm-pay-btn').click();
    await page.waitForURL(/\/wallet/);
    await expect(page.getByTestId('reconcile-credits-added')).toContainText('60 credits added');

    await page.getByTestId('resume-workspace-btn').click();
    await page.waitForURL(/\/agents\/accountant/);
    await page.getByTestId('unlock-kaliwaan-btn').click();
    await expect(page.getByTestId('post-unlock-bundle-card')).toBeVisible({ timeout: 15000 });
    await assertNoHorizontalOverflow(page, 'post-unlock-bundle-card');

    // Click 1-tap Load 3-Client Desktop · ₱399
    await page.getByTestId('upsell-3client-btn').click();
    await expect(modal).toBeVisible();
    await assertBoxInsideMobileViewport(modal, 'TopUpModal 3-Client Pre-Selected');
    await expect(modal).toContainText('Bookkeeper3Client399_30d');
    await expect(modal).toContainText('450 credits');

    await page.getByTestId('paymongo-checkout-btn').click();
    await page.waitForURL(/\/sandbox-checkout/);
    await page.getByTestId('sandbox-confirm-pay-btn').click();
    await page.waitForURL(/\/wallet/);
    await expect(page.getByTestId('reconcile-credits-added')).toContainText('450 credits added');
    await page.getByTestId('resume-workspace-btn').click();
    await expect(page.getByTestId('wallet-balance')).toHaveText('509 cr'); // 60 - 1 + 450
  });
});
