import { errors, type ErrorBody, type ErrorCode, type ErrorDetail } from '../../../api/src/errors.ts';
import { SignInError } from '../flow.ts';

export { errors, type ErrorCode, type ErrorDetail };

export class ApiError extends Error {
  readonly code: ErrorCode;

  readonly details?: ErrorDetail[];

  constructor(code: ErrorCode, options?: ErrorOptions & { details?: ErrorDetail[] }) {
    super(errors[code].message, options);
    this.code = code;
    this.details = options?.details;
  }
}

export function codeFor(error: unknown): ErrorCode {
  if (error instanceof ApiError || error instanceof SignInError) return error.code;
  if ((error as { code?: unknown } | null)?.code === '55P03') return 'busy';
  const status = (error as { status?: unknown; getStatus?: () => unknown }) ?? {};
  const given = typeof status.getStatus === 'function' ? status.getStatus() : status.status;
  const known = Object.entries(errors).find(([, entry]) => entry.status === given);
  if (known) return known[0] as ErrorCode;
  return typeof given === 'number' && given >= 400 && given < 500 ? 'bad_request' : 'internal';
}

export function errorBody(code: ErrorCode, requestId: string, details?: ErrorDetail[]): ErrorBody {
  return { error: { code, message: errors[code].message, requestId, ...(details && { details }) } };
}
