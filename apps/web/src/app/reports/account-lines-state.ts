import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import type { AccountLinesPage } from '../../../../../libs/api/src/routes.ts';
import { accountLines, type LinesAsked } from './reports-api.ts';

type Ready = { readonly kind: 'ready'; readonly page: AccountLinesPage; readonly more: 'idle' | 'loading' | ApiError };

export type AccountLinesState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly error: ApiError } | Ready;

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class AccountLinesStore {
  readonly #api: Api;
  readonly #state = signal<AccountLinesState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #asked: LinesAsked | undefined;
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(asked: LinesAsked): Promise<void> {
    const turn = ++this.#turn;
    this.#asked = asked;
    this.#state.set({ kind: 'loading' });
    try {
      const page = await accountLines(this.#api, asked);
      if (turn === this.#turn) this.#state.set({ kind: 'ready', page, more: 'idle' });
    } catch (error) {
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error: failure(error) });
    }
  }

  async more(): Promise<void> {
    const shown = this.#state();
    if (shown.kind !== 'ready' || shown.page.next === null || shown.more === 'loading') return;
    const turn = this.#turn;
    this.#state.set({ ...shown, more: 'loading' });
    try {
      const { lines, next } = await accountLines(this.#api, this.#asked!, shown.page.next);
      if (turn === this.#turn) this.#state.set({ kind: 'ready', page: { ...shown.page, lines: [...shown.page.lines, ...lines], next }, more: 'idle' });
    } catch (error) {
      if (turn === this.#turn) this.#state.set({ ...shown, more: failure(error) });
    }
  }
}
