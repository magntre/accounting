import { signal } from '@angular/core';
import { ApiError, type Api, type Session } from './api.ts';

export type SessionState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'signed-in'; readonly session: Session }
  | { readonly kind: 'signed-out'; readonly ended: boolean }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class SessionStore {
  readonly #api: Api;
  readonly #state = signal<SessionState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #loading: Promise<SessionState> | undefined;

  constructor(api: Api) {
    this.#api = api;
    api.onUnauthorized = () => {
      if (this.#state().kind === 'signed-in') this.#become({ kind: 'signed-out', ended: true });
    };
  }

  load(): Promise<SessionState> {
    this.#loading ??= this.#read();
    return this.#loading;
  }

  async signOut(): Promise<void> {
    try {
      await this.#api.signOut();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    this.#become({ kind: 'signed-out', ended: false });
  }

  async #read(): Promise<SessionState> {
    try {
      return this.#become({ kind: 'signed-in', session: await this.#api.session() });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return this.#become(error.status === 401 ? { kind: 'signed-out', ended: false } : { kind: 'failed', error });
    }
  }

  #become(state: SessionState): SessionState {
    this.#state.set(state);
    this.#loading = Promise.resolve(state);
    return state;
  }
}
