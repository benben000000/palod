import 'server-only';
import { TingiApiError } from './errors';
import {
  type AgentCode,
  rpcCommitJob,
  rpcCompletePartialJob,
  rpcRefundJob,
  rpcReserveCredits,
  rpcSweepExpiredReservations,
} from './data-adapter';

export interface BouncerExecutionResult<T> {
  payload: T;
  refundCredits?: number;
  partialReason?: string;
}

export interface BouncedResponse<T> {
  job_id: string;
  workspace_id: string;
  status: 'COMPLETED' | 'PARTIAL';
  credits_reserved: number;
  credits_committed: number;
  credits_refunded: number;
  idempotent_replay: boolean;
  data: T;
}

/**
 * Law 1: Atomic Two-Phase Credit Bouncer
 * 1. Lazy orphan sweep (>180s)
 * 2. Atomic FOR UPDATE FIFO reservation
 * 3. Guaranteed try/catch/finally terminal RPC (commit / complete_partial / refund)
 */
export async function withCreditBouncer<T>(params: {
  userId: string;
  workspaceId: string;
  agentCode: AgentCode;
  actionCard: string;
  requiredCredits: number;
  idempotencyKey: string;
  execute: (jobId: string) => Promise<BouncerExecutionResult<T>>;
  onIdempotentReplay?: (existingJobId: string) => Promise<T>;
}): Promise<BouncedResponse<T>> {
  if (!params.idempotencyKey || params.idempotencyKey.trim().length < 8) {
    throw new TingiApiError('BAD_REQUEST', 'Missing or invalid Idempotency-Key header.');
  }

  await rpcSweepExpiredReservations(params.userId, 180);

  const reserve = await rpcReserveCredits({
    userId: params.userId,
    workspaceId: params.workspaceId,
    agentCode: params.agentCode,
    actionCard: params.actionCard,
    requiredCredits: params.requiredCredits,
    idempotencyKey: params.idempotencyKey.trim(),
  });

  if (!reserve.ok) {
    if (reserve.error_code === 'PROMO_EXPIRED') {
      throw new TingiApiError(
        'PROMO_EXPIRED',
        `Your ${params.agentCode} sachet has expired. Buy a new ₱50 sachet to run AI Action Cards (0-Credit editing and exports remain available).`,
        { agent_code: params.agentCode, required: reserve.required, available: 0 },
      );
    }
    throw new TingiApiError(
      'INSUFFICIENT_CREDITS',
      `You need ${reserve.required} credits for ${params.actionCard}, but only have ${reserve.available ?? 0} left.`,
      {
        agent_code: params.agentCode,
        required: reserve.required ?? params.requiredCredits,
        available: reserve.available ?? 0,
      },
    );
  }

  const jobId = reserve.job_id!;
  if (reserve.idempotent_replay) {
    const replayData = params.onIdempotentReplay
      ? await params.onIdempotentReplay(jobId)
      : ({} as T);
    return {
      job_id: jobId,
      workspace_id: params.workspaceId,
      status: 'COMPLETED',
      credits_reserved: params.requiredCredits,
      credits_committed: params.requiredCredits,
      credits_refunded: 0,
      idempotent_replay: true,
      data: replayData,
    };
  }

  let resolved = false;
  try {
    const result = await params.execute(jobId);
    const refund = Math.max(0, Math.min(params.requiredCredits, Math.trunc(result.refundCredits ?? 0)));

    if (refund === params.requiredCredits) {
      await rpcRefundJob(jobId, result.partialReason ?? 'All items failed validation/extraction');
      resolved = true;
      throw new TingiApiError(
        'AI_PROVIDER_UNAVAILABLE',
        result.partialReason ?? 'Could not extract readable items. 100% of reserved credits were refunded.',
        { job_id: jobId, credits_refunded: refund },
        true,
      );
    }

    if (refund > 0) {
      await rpcCompletePartialJob(jobId, refund, result.partialReason ?? 'Partial batch failure');
      resolved = true;
      return {
        job_id: jobId,
        workspace_id: params.workspaceId,
        status: 'PARTIAL',
        credits_reserved: params.requiredCredits,
        credits_committed: params.requiredCredits - refund,
        credits_refunded: refund,
        idempotent_replay: false,
        data: result.payload,
      };
    }

    await rpcCommitJob(jobId);
    resolved = true;
    return {
      job_id: jobId,
      workspace_id: params.workspaceId,
      status: 'COMPLETED',
      credits_reserved: params.requiredCredits,
      credits_committed: params.requiredCredits,
      credits_refunded: 0,
      idempotent_replay: false,
      data: result.payload,
    };
  } catch (err) {
    console.error('[credit-bouncer]', {
      jobId,
      agentCode: params.agentCode,
      actionCard: params.actionCard,
      err,
    });
    if (!resolved) {
      const reason = err instanceof Error ? err.message.slice(0, 200) : 'Unhandled AI execution failure';
      await rpcRefundJob(jobId, reason);
      resolved = true;
    }
    if (err instanceof TingiApiError) throw err;
    throw new TingiApiError(
      'AI_PROVIDER_UNAVAILABLE',
      'AI execution failed and 100% of reserved credits have been refunded.',
      { job_id: jobId },
      true,
    );
  }
}
