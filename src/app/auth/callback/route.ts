import { NextRequest, NextResponse } from 'next/server';
import { sanitizeRedirectPath } from '@/lib/security/redirect';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const next = sanitizeRedirectPath(req.nextUrl.searchParams.get('next'), '/');
  if (code) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.exchangeCodeForSession(code);
  }
  return NextResponse.redirect(new URL(next, req.url));
}
