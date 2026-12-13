import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse } from '@/lib/bouncer/errors';
import { requireAuthenticatedUser } from '@/lib/bouncer/data-adapter';
import { getWorkspaceDetail, maskWorkspaceDetailIfWatermarked } from '@/lib/bouncer/workspace-repo';

export const runtime = 'nodejs';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser();
    const { id } = await context.params;
    const detail = await getWorkspaceDetail(user.id, id);
    return NextResponse.json(maskWorkspaceDetailIfWatermarked(detail));
  } catch (err) {
    return errorJsonResponse(err);
  }
}
