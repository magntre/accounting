export const errors = {
  bad_request: { status: 400, message: 'the request could not be read', retryable: false },
  unauthorized: { status: 401, message: 'sign in first', retryable: false },
  wrong_origin: { status: 403, message: 'the request did not come from this site', retryable: false },
  not_found: { status: 404, message: 'there is nothing here', retryable: false },
  too_large: { status: 413, message: 'the request is too large', retryable: false },
  unsupported_media_type: { status: 415, message: 'send JSON or CSV', retryable: false },
  wrong_host: { status: 421, message: 'this server does not answer for that host', retryable: false },
  too_many_requests: { status: 429, message: 'too many requests, try again shortly', retryable: true },
  internal: { status: 500, message: 'something went wrong', retryable: false },
  unavailable: { status: 503, message: 'the service is not available', retryable: true },
  provider_unavailable: { status: 503, message: 'the sign-in provider did not answer, try again shortly', retryable: true },
} as const;

export type ErrorCode = keyof typeof errors;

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

export function errorBody(code: ErrorCode, requestId: string) {
  return { error: { code, message: errors[code].message, requestId } };
}
