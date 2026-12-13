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

const VALID_JPEG_BUF = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
  0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

test.describe('Teaser Landing Page /demo -> /demo/try (375x812 Mobile — Public, Limited, Real Docs + Reset)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('E2E-DEMO-01: Shows Hero Landing at /demo, redirects via button to /demo/try, runs real doc + sample, hits 3-run limit, and resets cleanly', async ({
    page,
  }) => {
    await page.goto('/demo', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('demo-hero-landing')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'demo-hero-landing');

    // Click Hero CTA button to redirect to /demo/try
    await page.getByTestId('hero-start-demo-btn').click();
    await page.waitForURL('**/demo/try');

    await expect(page.getByTestId('demo-landing-page')).toBeVisible();
    await expect(page.getByTestId('demo-quota-remaining')).toHaveText('3 / 3 left');
    await assertNoHorizontalOverflow(page, 'demo-try-initial');

    // Run 1: Real receipt upload on Resibo & BIR
    await page.getByTestId('demo-file-input').setInputFiles({
      name: 'real-sm-receipt.jpg',
      mimeType: 'image/jpeg',
      buffer: VALID_JPEG_BUF,
    });
    await page.getByTestId('demo-run-real-btn').click();
    await expect(page.getByTestId('demo-result-card')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('demo-quota-remaining')).toHaveText('2 / 3 left');
    await assertNoHorizontalOverflow(page, 'demo-run1-real-doc');

    // Run 2: Sweldo Pro 1-Click Sample
    await page.getByTestId('demo-tab-payroll').click();
    await page.getByTestId('demo-run-sample-btn').click();
    await expect(page.getByTestId('demo-quota-remaining')).toHaveText('1 / 3 left');
    await assertNoHorizontalOverflow(page, 'demo-run2-payroll');

    // Run 3: Presyo & Benta 1-Click Sample -> reaches 0 / 3 left
    await page.getByTestId('demo-tab-socmed').click();
    await page.getByTestId('demo-run-sample-btn').click();
    await expect(page.getByTestId('demo-quota-remaining')).toHaveText('0 / 3 left');
    await expect(page.getByTestId('demo-run-sample-btn')).toBeDisabled();

    // Click Reset -> restores 3 / 3 left and clears result card
    await page.getByTestId('demo-reset-btn').click();
    await expect(page.getByTestId('demo-quota-remaining')).toHaveText('3 / 3 left');
    await expect(page.getByTestId('demo-result-card')).toHaveCount(0);
    await expect(page.getByTestId('demo-run-sample-btn')).toBeEnabled();
    await assertNoHorizontalOverflow(page, 'demo-after-reset');
  });
});
