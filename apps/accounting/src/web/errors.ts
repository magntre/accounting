import { errors, type ErrorBody, type ErrorCode } from '../../../../libs/api/src/errors.ts';

export { errors, type ErrorCode };

export class ApiError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, options?: ErrorOptions) {
    super(errors[code].message, options);
    this.code = code;
  }
}

export function codeFor(error: unknown): ErrorCode {
  if (error instanceof ApiError) return error.code;
  const status = (error as { status?: unknown; getStatus?: () => unknown }) ?? {};
  const given = typeof status.getStatus === 'function' ? status.getStatus() : status.status;
  const known = Object.entries(errors).find(([, entry]) => entry.status === given);
  if (known) return known[0] as ErrorCode;
  return typeof given === 'number' && given >= 400 && given < 500 ? 'bad_request' : 'internal';
}

export function errorBody(code: ErrorCode, requestId: string): ErrorBody {
  return { error: { code, message: errors[code].message, requestId } };
}
