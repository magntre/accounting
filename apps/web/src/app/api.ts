import type { ErrorBody, ErrorDetail } from '../../../../libs/api/src/errors.ts';
import { routes, type Providers, type SessionView, type SignInStart } from '../../../../libs/api/src/routes.ts';

export type Provider = Providers['providers'][number];

export type Session = Pick<SessionView, 'user' | 'businessName' | 'currency' | 'decimals' | 'timeZone'>;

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

const badAnswer = () => new ApiError(502, 'bad_answer', '');

export class Api {
  readonly #send: Send;
  onUnauthorized: () => void = () => undefined;

  constructor(send: Send) {
    this.#send = send;
  }

  async session(): Promise<Session> {
    const body = (await this.#call('GET', `/${routes.session}`)) as Partial<Session> | undefined;
    if (typeof body?.user?.name !== 'string' || ![0, 1, 2, 3, 4].includes(body.decimals as number) || typeof body.timeZone !== 'string' || typeof body.currency !== 'string') throw badAnswer();
    return body as Session;
  }

  get(path: string): Promise<unknown> {
    return this.#call('GET', path);
  }

  post(path: string, body: object): Promise<unknown> {
    return this.#call('POST', path, body);
  }

  postCsv(path: string, file: Blob): Promise<unknown> {
    return this.#call('POST', path, file);
  }

  async providers(): Promise<readonly Provider[]> {
    const body = (await this.#call('GET', `/${routes.providers}`)) as Partial<Providers> | undefined;
    if (!Array.isArray(body?.providers)) throw badAnswer();
    return body.providers;
  }

  async startSignIn(provider: string, code: string): Promise<string> {
    const body = (await this.#call('POST', `/${routes.signIn}`, code === '' ? { provider } : { provider, code })) as Partial<SignInStart> | undefined;
    if (typeof body?.redirect !== 'string') throw badAnswer();
    if (!body.redirect.startsWith('https://')) throw new ApiError(0, 'bad_redirect', '');
    return body.redirect;
  }

  async signOut(): Promise<void> {
    await this.#call('DELETE', `/${routes.session}`);
  }

  async #call(method: string, path: string, body?: object | Blob): Promise<unknown> {
    const file = body instanceof Blob;
    const headers: Record<string, string> = method === 'GET' ? {} : { 'Content-Type': file ? 'text/csv' : 'application/json' };
    let response: Response;
    try {
      response = await this.#send(path, { method, headers, body: file ? body : body && JSON.stringify(body), credentials: 'same-origin', signal: AbortSignal.timeout(file ? uploading : patience) });
    } catch {
      throw new ApiError(0, 'unreachable', '');
    }
    const value: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (response.ok && response.status === 204) return undefined;
    if (response.ok && typeof value === 'object' && value !== null) return value;
    if (response.ok) throw badAnswer();
    if (response.status === 401) this.onUnauthorized();
    const error = (value as Partial<ErrorBody> | undefined)?.error;
    throw new ApiError(response.status, error?.code ?? 'unknown', error?.requestId ?? '', Array.isArray(error?.details) ? error.details : []);
  }
}
