import { NextResponse } from 'next/server';

export type TingiErrorCode =
  | 'UNAUTHORIZED'
  | 'INSUFFICIENT_CREDITS'
  | 'PROMO_EXPIRED'
  | 'FORBIDDEN'
  | 'IDEMPOTENCY_CONFLICT'
  | 'BATCH_LIMIT_EXCEEDED'
  | 'INVALID_FILE_TYPE'
  | 'ENCRYPTED_PDF_UNSUPPORTED'
  | 'UNRESOLVED_DTR_FLAGS'
  | 'PROFILE_INCOMPLETE'
  | 'RATE_LIMITED'
  | 'AI_PROVIDER_UNAVAILABLE'
  | 'BAD_REQUEST';

const STATUS_MAP: Record<TingiErrorCode, number> = {
  UNAUTHORIZED: 401,
  INSUFFICIENT_CREDITS: 402,
  PROMO_EXPIRED: 403,
  FORBIDDEN: 403,
  IDEMPOTENCY_CONFLICT: 409,
  BATCH_LIMIT_EXCEEDED: 413,
  INVALID_FILE_TYPE: 415,
  ENCRYPTED_PDF_UNSUPPORTED: 422,
  UNRESOLVED_DTR_FLAGS: 422,
  PROFILE_INCOMPLETE: 428,
  RATE_LIMITED: 429,
  AI_PROVIDER_UNAVAILABLE: 503,
  BAD_REQUEST: 400,
};

export class TingiApiError extends Error {
  readonly code: TingiErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;
  readonly retryable: boolean;

  constructor(
    code: TingiErrorCode,
    message: string,
    details?: Record<string, unknown>,
    retryable = false,
  ) {
    super(message);
    this.code = code;
    this.status = STATUS_MAP[code];
    this.details = details;
    this.retryable = retryable;
  }
}

export function errorJsonResponse(err: unknown) {
  if (err instanceof TingiApiError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          retryable: err.retryable,
        },
      },
      { status: err.status },
    );
  }
  const rawMessage = err instanceof Error ? err.message : 'Unexpected server error';
  console.error('[Palod Server Error]', rawMessage);
  return NextResponse.json(
    {
      error: {
        code: 'AI_PROVIDER_UNAVAILABLE',
        message: 'Service temporarily unavailable. Your credits are safe — please try again.',
        retryable: true,
      },
    },
    { status: 500 },
  );
}
