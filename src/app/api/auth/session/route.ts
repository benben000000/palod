import { NextResponse } from 'next/server';
import { requireAuthenticatedUser } from '@/lib/bouncer/data-adapter';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireAuthenticatedUser();
    return NextResponse.json(
      { authenticated: true, user_id: user.id },
      {
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        },
      },
    );
  } catch {
    return NextResponse.json(
      { authenticated: false },
      {
        status: 401,
        headers: {
          'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        },
      },
    );
  }
}
