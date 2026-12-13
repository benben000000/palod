/**
 * Neutralizes open-redirect payloads and validates same-origin mutations.
 * Safe for Next.js Proxy, Route Handlers, and Client Components.
 */
export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = '/',
): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return fallback;

  try {
    const parsed = new URL(trimmed, 'http://palod.local');
    if (parsed.origin !== 'http://palod.local') return fallback;
    if (parsed.pathname.startsWith('//') || parsed.pathname.includes('\\')) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export interface MutationOriginHeaders {
  method: string;
  pathname: string;
  requestHost: string;
  originHeader: string | null;
  secFetchSite: string | null;
  forwardedHostHeader?: string | null;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MACHINE_WEBHOOK_PATHS = new Set([
  '/api/payments/webhook/paymongo',
  '/api/cron/sweep-orphans',
]);

export function verifySameOriginMutation(req: MutationOriginHeaders): boolean {
  if (!MUTATION_METHODS.has(req.method.toUpperCase())) {
    return true;
  }
  if (MACHINE_WEBHOOK_PATHS.has(req.pathname)) {
    return true;
  }
  if (req.secFetchSite === 'cross-site') {
    return false;
  }
  if (req.originHeader) {
    try {
      const originHost = new URL(req.originHeader).host.toLowerCase();
      const rawHost =
        (req.forwardedHostHeader || req.requestHost || '').split(',')[0]?.trim().toLowerCase() ?? '';
      if (!rawHost || originHost !== rawHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}
