import type { ServerResponse } from 'node:http';
import { ApiError, codeFor, errorBody, errors } from './errors.ts';

export type Response = ServerResponse & { locals: { requestId: string; nonce?: string; error?: { class: string; code: string; cause?: string } } };

function causeOf(error: unknown): string | undefined {
  const { cause, code } = (error ?? {}) as { cause?: unknown; code?: unknown };
  if (cause) return causeOf(cause);
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) && !(error instanceof ApiError) ? code : undefined;
}

export function sendError(response: Response, error: unknown): void {
  const code = codeFor(error);
  response.locals.error = { class: error instanceof Error ? error.constructor.name : 'unknown', code, cause: causeOf(error) };
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.statusCode = errors[code].status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(errorBody(code, response.locals.requestId)));
}
