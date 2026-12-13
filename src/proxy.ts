import { NextRequest, NextResponse } from 'next/server';
import { sanitizeRedirectPath, verifySameOriginMutation } from '@/lib/security/redirect';

const PROTECTED_PREFIXES = ['/agents', '/wallet', '/onboarding', '/sandbox-checkout'] as const;

function applyNoStoreHeaders(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
  res.headers.set('Pragma', 'no-cache');
  res.headers.set('Expires', '0');
  res.headers.set('Vary', 'Cookie');
  return res;
}

function hasActiveSessionCookie(req: NextRequest): boolean {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const isSandbox =
    process.env.TINGI_SANDBOX_MODE === 'true' ||
    !supabaseUrl ||
    supabaseUrl.includes('your-project-ref.supabase.co');
  if (isSandbox) {
    return Boolean(req.cookies.get('tingi_sandbox_uid')?.value?.trim());
  }
  return req.cookies
    .getAll()
    .some((c) => c.name.startsWith('sb-') && c.name.includes('-auth-token') && Boolean(c.value));
}

export function proxy(req: NextRequest): NextResponse {
  const { pathname, search } = req.nextUrl;

  if (pathname.startsWith('/api/')) {
    const allowed = verifySameOriginMutation({
      method: req.method,
      pathname,
      requestHost: req.nextUrl.host,
      originHeader: req.headers.get('origin'),
      secFetchSite: req.headers.get('sec-fetch-site'),
      forwardedHostHeader: req.headers.get('x-forwarded-host') ?? req.headers.get('host'),
    });
    if (!allowed) {
      return applyNoStoreHeaders(
        NextResponse.json(
          {
            error: {
              code: 'FORBIDDEN',
              message: 'Cross-origin request blocked by CSRF protection.',
            },
          },
          { status: 403 },
        ),
      );
    }
    return applyNoStoreHeaders(NextResponse.next());
  }

  const isProtectedPage = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (isProtectedPage && !hasActiveSessionCookie(req)) {
    const safeNext = sanitizeRedirectPath(`${pathname}${search}`, '/');
    const loginUrl = new URL(`/login?next=${encodeURIComponent(safeNext)}`, req.url);
    return applyNoStoreHeaders(NextResponse.redirect(loginUrl, 307));
  }

  return applyNoStoreHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|icon.svg|favicon.ico|robots.txt|sitemap.xml).*)'],
};
