import type { ErrorBody, ErrorDetail } from './errors.ts';
import { signInRoutes, type Providers, type SignInStart } from './routes.ts';

export type Provider = Providers['providers'][number];

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string;

  readonly details: readonly ErrorDetail[];

  constructor(status: number, code: string, requestId: string, details: readonly ErrorDetail[] = []) {
    super(code);
    this.details = details;
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }

  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export type Send = (path: string, init: RequestInit) => Promise<Response>;

const patience = 15_000;
const uploading = 60_000;

export const badAnswer = () => new ApiError(502, 'bad_answer', '');

export class Api {
  readonly #send: Send;
  onUnauthorized: () => void = () => undefined;

  constructor(send: Send) {
    this.#send = send;
  }

  get(path: string): Promise<unknown> {
    return this.call('GET', path);
  }

  post(path: string, body: object): Promise<unknown> {
    return this.call('POST', path, body);
  }

  async providers(): Promise<readonly Provider[]> {
    const body = (await this.call('GET', `/${signInRoutes.providers}`)) as Partial<Providers> | undefined;
    if (!Array.isArray(body?.providers)) throw badAnswer();
    return body.providers;
  }

  async startSignIn(provider: string, code: string, page?: string): Promise<string> {
    const asked = { provider, ...(code === '' ? {} : { code }), ...(page ? { page } : {}) };
    const body = (await this.call('POST', `/${signInRoutes.signIn}`, asked)) as Partial<SignInStart> | undefined;
    if (typeof body?.redirect !== 'string') throw badAnswer();
    if (!body.redirect.startsWith('https://')) throw new ApiError(0, 'bad_redirect', '');
    return body.redirect;
  }

  async signOut(): Promise<void> {
    await this.call('DELETE', `/${signInRoutes.session}`);
  }

  async file(path: string, wait: number): Promise<Blob> {
    const response = await this.#reach(path, { method: 'GET' }, wait);
    if (!response.ok) throw this.#failure(response.status, await response.json().catch(() => undefined));
    return response.blob().catch(() => {
      throw new ApiError(0, 'unreachable', '');
    });
  }

  async #reach(path: string, init: RequestInit, wait: number): Promise<Response> {
    try {
      return await this.#send(path, { ...init, credentials: 'same-origin', signal: AbortSignal.timeout(wait) });
    } catch {
      throw new ApiError(0, 'unreachable', '');
    }
  }

  #failure(status: number, value: unknown): ApiError {
    if (status === 401) this.onUnauthorized();
    const error = (value as Partial<ErrorBody> | undefined)?.error;
    return new ApiError(status, error?.code ?? 'unknown', error?.requestId ?? '', Array.isArray(error?.details) ? error.details : []);
  }

  protected async call(method: string, path: string, body?: object | Blob, extra: Record<string, string> = {}, wait?: number): Promise<unknown> {
    const file = body instanceof Blob;
    const headers: Record<string, string> = method === 'GET' ? {} : { 'Content-Type': file ? 'text/csv' : 'application/json', ...extra };
    const sent = { method, headers, body: file ? body : body && JSON.stringify(body) };
    const response = await this.#reach(path, sent, wait ?? (file ? uploading : patience));
    const value: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (response.ok && response.status === 204) return undefined;
    if (response.ok && typeof value === 'object' && value !== null) return value;
    if (response.ok) throw badAnswer();
    throw this.#failure(response.status, value);
  }
}
