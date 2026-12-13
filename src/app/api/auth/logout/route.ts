import { NextRequest, NextResponse } from 'next/server';
import { SANDBOX_COOKIE_NAME } from '@/lib/bouncer/data-adapter';
import { isSandboxMode } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

async function handleSignOut(req: NextRequest): Promise<NextResponse> {
  if (!isSandboxMode()) {
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    } catch {
      // Clear local cookies even if Supabase revoke fails
    }
  }

  const res = NextResponse.json(
    { ok: true, signed_out: true },
    {
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
        Expires: '0',
        'Clear-Site-Data': '"cache"',
      },
    },
  );

  const isSecure = req.nextUrl.protocol === 'https:';
  res.cookies.set(SANDBOX_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });

  for (const cookie of req.cookies.getAll()) {
    if (cookie.name.startsWith('sb-')) {
      res.cookies.set(cookie.name, '', {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecure,
        path: '/',
        maxAge: 0,
        expires: new Date(0),
      });
    }
  }

  return res;
}

export async function POST(req: NextRequest) {
  return handleSignOut(req);
}

export async function DELETE(req: NextRequest) {
  return handleSignOut(req);
}
