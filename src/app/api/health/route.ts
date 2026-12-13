import { NextResponse } from 'next/server';
import { isSandboxMode } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function GET() {
  return NextResponse.json({
    ok: true,
    mode: isSandboxMode() ? 'sandbox' : 'live',
    timezone: 'Asia/Manila',
  });
}
