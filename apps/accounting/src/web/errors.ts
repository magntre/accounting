import { errors, type ErrorBody, type ErrorCode, type ErrorDetail } from '../../../../libs/api/src/errors.ts';
import { SignInError } from '../../../../libs/signin/src/flow.ts';
import type { Refused } from '../refusal.ts';

export { errors, type ErrorCode };

export class ApiError extends Error {
  readonly code: ErrorCode;

  readonly details?: ErrorDetail[];

  constructor(code: ErrorCode, options?: ErrorOptions & { details?: ErrorDetail[] }) {
    super(errors[code].message, options);
    this.code = code;
    this.details = options?.details;
  }
}

const conflicts = ['no_books', 'opening_exists', 'reversal_pending', 'bank_first_date', 'pay_run_date', 'difference', 'coded', 'plan_changed', 'not_coded', 'coding_pending', 'not_held', 'held_changed'];

export function rejected({ refused }: Refused): ApiError {
  const details = refused.map(({ code, row, column, value }) => ({ code, row, column, value }));
  if (refused.some(({ code }) => code === 'too_large')) return new ApiError('too_large', { details });
  const conflict = refused.some(({ code }) => conflicts.includes(code));
  return new ApiError(conflict ? 'conflict' : 'refused', { details });
}

export function codeFor(error: unknown): ErrorCode {
  if (error instanceof ApiError || error instanceof SignInError) return error.code;
  const status = (error as { status?: unknown; getStatus?: () => unknown }) ?? {};
  const given = typeof status.getStatus === 'function' ? status.getStatus() : status.status;
  const known = Object.entries(errors).find(([, entry]) => entry.status === given);
  if (known) return known[0] as ErrorCode;
  return typeof given === 'number' && given >= 400 && given < 500 ? 'bad_request' : 'internal';
}

export function errorBody(code: ErrorCode, requestId: string, details?: ErrorDetail[]): ErrorBody {
  return { error: { code, message: errors[code].message, requestId, ...(details && { details }) } };
}
