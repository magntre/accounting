import { signal } from '@angular/core';
import { ApiError } from './api.ts';

export interface SessionSource<Session> {
  onUnauthorized: () => void;
  session(): Promise<Session>;
  signOut(): Promise<void>;
}

export type SessionState<Session = unknown> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'signed-in'; readonly session: Session }
  | { readonly kind: 'signed-out'; readonly ended: boolean }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class SessionStore<Session = unknown> {
  readonly #api: SessionSource<Session>;
  readonly #state = signal<SessionState<Session>>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #loading: Promise<SessionState<Session>> | undefined;

  constructor(api: SessionSource<Session>) {
    this.#api = api;
    api.onUnauthorized = () => {
      if (this.#state().kind === 'signed-in') this.#become({ kind: 'signed-out', ended: true });
    };
  }

  load(): Promise<SessionState<Session>> {
    this.#loading ??= this.#read();
    return this.#loading;
  }

  amend(change: Partial<Session>): void {
    const now = this.#state();
    if (now.kind === 'signed-in') this.#become({ kind: 'signed-in', session: { ...now.session, ...change } });
  }

  async signOut(): Promise<void> {
    try {
      await this.#api.signOut();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    this.#become({ kind: 'signed-out', ended: false });
  }

  async #read(): Promise<SessionState<Session>> {
    try {
      return this.#become({ kind: 'signed-in', session: await this.#api.session() });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return this.#become(error.status === 401 ? { kind: 'signed-out', ended: false } : { kind: 'failed', error });
    }
  }

  #become(state: SessionState<Session>): SessionState<Session> {
    this.#state.set(state);
    this.#loading = Promise.resolve(state);
    return state;
  }
}
