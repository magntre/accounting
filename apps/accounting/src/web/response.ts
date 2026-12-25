import type { ServerResponse } from 'node:http';
import { ApiError, codeFor, errorBody, errors } from './errors.ts';

export type Response = ServerResponse & { locals: { requestId: string; nonce?: string; who?: { tenant: string; user: string }; error?: { class: string; code: string; cause?: string } } };

function causeOf(error: unknown): string | undefined {
  const { cause, code } = (error ?? {}) as { cause?: unknown; code?: unknown };
  if (cause) return causeOf(cause);
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) && !(error instanceof ApiError) ? code : undefined;
}

export function download(response: Response, filename: string, body: string): string {
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return body;
}

export function noteFailure(response: Response, code: string, error: unknown): void {
  response.locals.error = { class: error instanceof Error ? error.constructor.name : 'unknown', code, cause: causeOf(error) };
}

export function sendError(response: Response, error: unknown): void {
  const code = codeFor(error);
  noteFailure(response, code, error);
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.statusCode = errors[code].status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  const details = error instanceof ApiError ? error.details : undefined;
  response.end(JSON.stringify(errorBody(code, response.locals.requestId, details)));
}
