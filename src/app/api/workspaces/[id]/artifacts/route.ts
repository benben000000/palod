import { NextRequest, NextResponse } from 'next/server';
import {
  purgeWorkspaceRawArtifacts,
  requireAuthenticatedUser,
} from '@/lib/bouncer/data-adapter';
import { errorJsonResponse } from '@/lib/bouncer/errors';

export const runtime = 'nodejs';

/**
 * RA 10173 Data Privacy — 1-Click Purge of Raw Uploaded Files After Export (0 Credits).
 * Deletes raw images/PDFs/CSVs from storage while keeping structured ledger rows + Purge Certificate.
 */
export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser();
    const { id: workspaceId } = await context.params;
    const certificate = await purgeWorkspaceRawArtifacts(user.id, workspaceId);
    return NextResponse.json({ ok: true, certificate });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
