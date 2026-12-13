import { NextRequest, NextResponse } from 'next/server';
import { withCreditBouncer } from '@/lib/bouncer/credit-bouncer';
import {
  applyRollforwardToTarget,
  resolveBookkeepingTarget,
} from '@/lib/bouncer/bookkeeping-run-service';
import { requireAuthenticatedUser } from '@/lib/bouncer/data-adapter';
import { errorJsonResponse, TingiApiError } from '@/lib/bouncer/errors';
import { getWorkspaceDetail, updateWorkspaceMetadata } from '@/lib/bouncer/workspace-repo';

export const runtime = 'nodejs';

/**
 * Unlocks a 0-Credit Watermarked Kaliwaan Preview workspace using atomic FIFO credit reservation.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser();
    const { id: workspaceId } = await context.params;
    const idempotencyKey = req.headers.get('idempotency-key') ?? '';

    const detail = await getWorkspaceDetail(user.id, workspaceId);
    const meta = detail.workspace.metadata as {
      watermark_locked?: boolean;
      watermark_unlock_credits?: number;
      client_profile_id?: string | null;
    };

    if (!meta?.watermark_locked) {
      return NextResponse.json({
        workspace_id: workspaceId,
        watermark_locked: false,
        credits_committed: 0,
        detail,
      });
    }

    const requiredCredits = Math.max(1, Math.trunc(Number(meta.watermark_unlock_credits ?? 1)));

    const bounced = await withCreditBouncer({
      userId: user.id,
      workspaceId,
      agentCode: 'accountant',
      actionCard: 'unlock-kaliwaan-preview',
      requiredCredits,
      idempotencyKey,
      onIdempotentReplay: async () => getWorkspaceDetail(user.id, workspaceId),
      execute: async () => {
        const latestRun = detail.bookkeeping_runs[0];
        if (latestRun && !latestRun.applied_to_profile) {
          const clientProfileId =
            latestRun.client_profile_id ?? detail.workspace.client_profile_id ?? meta.client_profile_id ?? null;
          const target = await resolveBookkeepingTarget(user.id, clientProfileId);
          await applyRollforwardToTarget({
            userId: user.id,
            workspaceId,
            runId: latestRun.id,
            target,
            detailBefore: {
              ...detail,
              bookkeeping_runs: detail.bookkeeping_runs.slice(1),
            },
            deliverables: latestRun.deliverables,
          });
        }

        await updateWorkspaceMetadata(user.id, workspaceId, {
          ...detail.workspace.metadata,
          watermark_locked: false,
          watermark_unlocked_at: new Date().toISOString(),
        });

        const unlockedDetail = await getWorkspaceDetail(user.id, workspaceId);
        return { payload: unlockedDetail };
      },
    });

    if (!bounced.data) {
      throw new TingiApiError('BAD_REQUEST', 'Unable to unlock workspace.');
    }

    return NextResponse.json({
      ...bounced,
      watermark_locked: false,
      detail: bounced.data,
    });
  } catch (err) {
    return errorJsonResponse(err);
  }
}
