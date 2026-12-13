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
  const email = `sec-${tag}-${Date.now()}-${Math.floor(Math.random() * 10000)}@palod.test`;
  await page.goto('/login?mode=signup');
  await page.getByTestId('signup-name-input').fill('Ate Luz');
  await page.getByTestId('signup-email-input').fill(email);
  await page.getByTestId('signup-password-input').fill('palod1234');
  await page.getByTestId('signup-submit-btn').click();
  await page.waitForURL('**/onboarding');

  await page.getByTestId('onboarding-business-name').fill(`Luz Sari-Sari ${tag}`);
  await page.getByTestId('save-onboarding-btn').click();
  await page.waitForURL('**/');
  await expect(page.getByText(`Kumusta, Luz Sari-Sari ${tag}`)).toBeVisible();
  return email;
}

test.describe('Milestone M6 Mobile 375x812 — Logout, Anti-Back Session Guard, 404 & Security Headers', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('E2E-SEC-01: Sign-out directly from home dashboard cleanly ends session & renders landing page', async ({
    page,
  }) => {
    await signUpAndOnboard(page, 'home-out');

    await page.getByTestId('sign-out-btn').click();
    await expect(page.getByTestId('landing-page')).toBeVisible({ timeout: 10000 });
    await assertNoHorizontalOverflow(page, 'landing-after-signout');

    const sessionRes = await page.request.get('/api/auth/session');
    expect(sessionRes.status()).toBe(401);
  });

  test('E2E-SEC-02: Post-logout Browser Back button and direct protected URLs never restore authenticated session', async ({
    page,
  }) => {
    await signUpAndOnboard(page, 'anti-back');

    await page.goto('/agents/accountant', { waitUntil: 'networkidle' });
    await page.goto('/wallet', { waitUntil: 'networkidle' });
    await expect(page.getByText('Credit Ledger')).toBeVisible();

    await page.getByTestId('sign-out-btn').click();
    await expect(page.getByTestId('landing-page')).toBeVisible({ timeout: 10000 });

    // Attempting Browser Back after sign-out must NOT grant access to /wallet
    await page.goBack();
    await expect(page).toHaveURL(/\/login\?next=/, { timeout: 10000 });

    // Direct navigation to protected routes redirects cleanly with ?next= and honors return path after login
    await page.goto('/agents/accountant');
    await expect(page).toHaveURL(/\/login\?next=%2Fagents%2Faccountant/);

    await page.getByTestId('demo-login-btn').click();
    await expect(page).toHaveURL(/\/(onboarding|agents\/accountant)/, { timeout: 10000 });
  });

  test('E2E-SEC-03: Branded 404 page renders cleanly on unknown paths & invalid agent slugs', async ({
    page,
  }) => {
    const missingRes = await page.goto('/missing-ledger-404');
    expect(missingRes?.status()).toBe(404);
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'not-found-404');

    await page.getByTestId('not-found-home-btn').click();
    await page.waitForURL('**/');
    await expect(page.getByTestId('landing-page')).toBeVisible();

    // Authenticated user hitting invalid agent slug gets custom 404
    await signUpAndOnboard(page, 'bad-agent');
    await page.goto('/agents/unknown-agent-slug');
    await expect(page.getByTestId('not-found-page')).toBeVisible({ timeout: 10000 });
  });

  test('E2E-SEC-04: Security headers (CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, no-store) present on responses', async ({
    page,
  }) => {
    const res = await page.request.get('/');
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['permissions-policy']).toContain('camera=(self)');
    expect(headers['cache-control']).toContain('no-store');
    expect(headers['x-powered-by']).toBeUndefined();
  });
});
