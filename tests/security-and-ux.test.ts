import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let currentCookieUid: string | undefined = '11111111-1111-4111-8111-111111111111';

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'tingi_sandbox_uid' && currentCookieUid ? { value: currentCookieUid } : undefined,
    getAll: () => [],
  }),
}));

import { getSandboxDb, resetSandboxDbForTests } from '@/lib/bouncer/data-adapter';
import { errorJsonResponse } from '@/lib/bouncer/errors';
import { resetRateLimitStoreForTests } from '@/lib/bouncer/rate-limit';
import { sanitizeRedirectPath } from '@/lib/security/redirect';
import { ensureAuthUser } from '@/lib/supabase/pglite-harness';
import { proxy } from '@/proxy';
import { GET as authCallbackGet } from '@/app/auth/callback/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { POST as sandboxLoginPost } from '@/app/api/auth/sandbox-login/route';
import { GET as sessionGet } from '@/app/api/auth/session/route';
import { runStaticHygieneChecks } from './e2e/static-hygiene';

describe('Milestone M6 — Security Hardening, Auth Invalidation & Anti-Open-Redirect', () => {
  beforeEach(async () => {
    currentCookieUid = '11111111-1111-4111-8111-111111111111';
    resetRateLimitStoreForTests();
    await resetSandboxDbForTests();
    const db = await getSandboxDb();
    await ensureAuthUser(db, currentCookieUid, 'sec-owner@palod.test');
  });

  it('SEC-M6-01: sanitizes open redirects across sanitizeRedirectPath and /auth/callback', async () => {
    expect(sanitizeRedirectPath('https://evil.com/phish')).toBe('/');
    expect(sanitizeRedirectPath('//evil.com')).toBe('/');
    expect(sanitizeRedirectPath('/\\evil.com')).toBe('/');
    expect(sanitizeRedirectPath('javascript:alert(1)')).toBe('/');
    expect(sanitizeRedirectPath('/agents/accountant\r\nX-Injected: 1')).toBe('/');
    expect(sanitizeRedirectPath('/agents/accountant?ws=abc-123')).toBe('/agents/accountant?ws=abc-123');

    const cbRes = await authCallbackGet(
      new NextRequest('http://localhost:3000/auth/callback?next=https://evil.com/steal'),
    );
    expect(cbRes.status).toBe(307);
    expect(cbRes.headers.get('location')).toBe('http://localhost:3000/');
  });

  it('SEC-M6-02: proxy blocks cross-origin CSRF mutations, allows webhooks, and gates unauthenticated pages with no-store', async () => {
    const csrfBlocked = proxy(
      new NextRequest('http://localhost:3000/api/clients', {
        method: 'POST',
        headers: {
          origin: 'https://evil.example',
          host: 'localhost:3000',
        },
      }),
    );
    expect(csrfBlocked.status).toBe(403);
    expect(csrfBlocked.headers.get('cache-control')).toContain('no-store');

    const sameOriginAllowed = proxy(
      new NextRequest('http://localhost:3000/api/clients', {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          host: 'localhost:3000',
          'sec-fetch-site': 'same-origin',
        },
      }),
    );
    expect(sameOriginAllowed.status).toBe(200);

    const webhookAllowed = proxy(
      new NextRequest('http://localhost:3000/api/payments/webhook/paymongo', {
        method: 'POST',
        headers: {
          origin: 'https://api.paymongo.com',
          host: 'localhost:3000',
          'sec-fetch-site': 'cross-site',
        },
      }),
    );
    expect(webhookAllowed.status).toBe(200);

    for (const protectedRoute of [
      '/agents/accountant?ws=abc',
      '/wallet',
      '/onboarding',
      '/sandbox-checkout',
    ]) {
      const res = proxy(new NextRequest(`http://localhost:3000${protectedRoute}`));
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toContain('/login?next=');
      expect(res.headers.get('cache-control')).toContain('no-store');
    }

    const authedPass = proxy(
      new NextRequest('http://localhost:3000/agents/accountant', {
        headers: { cookie: `tingi_sandbox_uid=${currentCookieUid}` },
      }),
    );
    expect(authedPass.status).toBe(200);
    expect(authedPass.headers.get('cache-control')).toContain('no-store');
  });

  it('SEC-M6-03: logout expires session cookie & /api/auth/session rejects unauthenticated probes', async () => {
    const okSession = await sessionGet();
    expect(okSession.status).toBe(200);
    expect(okSession.headers.get('cache-control')).toContain('no-store');

    const outRes = await logoutPost(
      new NextRequest('http://localhost:3000/api/auth/logout', { method: 'POST' }),
    );
    expect(outRes.status).toBe(200);
    expect(outRes.headers.get('cache-control')).toContain('no-store');
    expect(outRes.headers.get('clear-site-data')).toBe('"cache"');
    const setCookie = outRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('tingi_sandbox_uid=');
    expect(setCookie).toContain('Max-Age=0');

    currentCookieUid = undefined;
    const unauthSession = await sessionGet();
    expect(unauthSession.status).toBe(401);
    expect(unauthSession.headers.get('cache-control')).toContain('no-store');
  });

  it('SEC-M6-04: throttles repeated wrong sign-in passwords (429), bounds password length, and sanitizes 500 errors', async () => {
    const signupRes = await sandboxLoginPost(
      new NextRequest('http://localhost:3000/api/auth/sandbox-login', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'signup',
          email: 'brute@palod.test',
          password: 'correct-password-123',
        }),
      }),
    );
    expect(signupRes.status).toBe(200);

    // Oversized password rejected before scrypt
    const longRes = await sandboxLoginPost(
      new NextRequest('http://localhost:3000/api/auth/sandbox-login', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'signin',
          email: 'brute@palod.test',
          password: 'A'.repeat(200),
        }),
      }),
    );
    expect(longRes.status).toBe(400);

    // 5 failed sign-ins allowed -> 6th returns 429 RATE_LIMITED
    for (let i = 0; i < 5; i += 1) {
      const failRes = await sandboxLoginPost(
        new NextRequest('http://localhost:3000/api/auth/sandbox-login', {
          method: 'POST',
          headers: { 'x-forwarded-for': '203.0.113.42' },
          body: JSON.stringify({
            mode: 'signin',
            email: 'brute@palod.test',
            password: `wrong-${i}`,
          }),
        }),
      );
      expect(failRes.status).toBe(401);
    }

    const blockedRes = await sandboxLoginPost(
      new NextRequest('http://localhost:3000/api/auth/sandbox-login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.42' },
        body: JSON.stringify({
          mode: 'signin',
          email: 'brute@palod.test',
          password: 'correct-password-123',
        }),
      }),
    );
    expect(blockedRes.status).toBe(429);
    expect(Number(blockedRes.headers.get('retry-after'))).toBeGreaterThan(0);

    // Unexpected 500 error never leaks SQL or stack details
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const leakCheck = errorJsonResponse(new Error('SELECT * FROM internal_secret_table WHERE id=1'));
    expect(leakCheck.status).toBe(500);
    const leakBody = await leakCheck.text();
    expect(leakBody).not.toContain('internal_secret_table');
    expect(leakBody).not.toContain('SELECT *');
    errSpy.mockRestore();

    // Ensure static hygiene stays spotless across all new security/error/loader components
    expect(runStaticHygieneChecks(process.cwd())).toEqual([]);
  });
});
