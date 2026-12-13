import { NextRequest, NextResponse } from 'next/server';
import { errorJsonResponse } from '@/lib/bouncer/errors';
import { type AgentCode, requireAuthenticatedUser } from '@/lib/bouncer/data-adapter';
import { listWorkspacesForUser } from '@/lib/bouncer/workspace-repo';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser();
    const agent = req.nextUrl.searchParams.get('agent') as AgentCode | null;
    const clientProfileId = req.nextUrl.searchParams.get('client_profile_id');
    const workspaces = await listWorkspacesForUser(user.id, agent ?? undefined, clientProfileId);
    return NextResponse.json({ workspaces });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
