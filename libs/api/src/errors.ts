import type { ErrorDetail } from '../../web/src/errors.ts';

export const errors = {
  bad_request: { status: 400, message: 'the request could not be read', retryable: false },
  refused: { status: 400, message: 'the request was refused', retryable: false },
  unauthorized: { status: 401, message: 'sign in first', retryable: false },
  forbidden: { status: 403, message: 'you are not allowed to do this', retryable: false },
  locked: { status: 403, message: 'unlock journals with a code first', retryable: false },
  wrong_origin: { status: 403, message: 'the request did not come from this site', retryable: false },
  not_found: { status: 404, message: 'there is nothing here', retryable: false },
  conflict: { status: 409, message: 'it does not fit what the books hold', retryable: false },
  too_large: { status: 413, message: 'the request is too large', retryable: false },
  unsupported_media_type: { status: 415, message: 'send JSON or CSV', retryable: false },
  wrong_host: { status: 421, message: 'this server does not answer for that host', retryable: false },
  too_many_requests: { status: 429, message: 'too many requests, try again shortly', retryable: true },
  internal: { status: 500, message: 'something went wrong', retryable: false },
  unavailable: { status: 503, message: 'the service is not available', retryable: true },
  busy: { status: 503, message: 'try again in a moment', retryable: true },
  reports_not_set_up: { status: 503, message: 'reports are not set up on this server', retryable: false },
  provider_unavailable: { status: 503, message: 'the sign-in provider did not answer, try again shortly', retryable: true },
} as const;

export type ErrorCode = keyof typeof errors;

export const largestAmount = '9999999999999.99';

export type { ErrorDetail };

export type ErrorBody = { error: { code: ErrorCode; message: string; requestId: string; details?: ErrorDetail[] } };
