import 'server-only';
import { createClient } from '@supabase/supabase-js';

export function isSandboxMode(): boolean {
  if (process.env.TINGI_SANDBOX_MODE === 'true') return true;
  if (process.env.TINGI_SANDBOX_MODE === 'false') return false;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const isPlaceholder =
    !url ||
    url.includes('your-project-ref.supabase.co') ||
    !serviceKey ||
    serviceKey.includes('dummy_service_role_key');
  if (isPlaceholder && process.env.PAYMONGO_MODE !== 'live') {
    return true;
  }
  return false;
}

export function createSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL');
  }
  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
