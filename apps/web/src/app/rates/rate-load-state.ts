import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { loadRates, type RatesImported } from './rates-api.ts';

export type Loading =
  | { readonly kind: 'idle' | 'checking' | 'loading' }
  | { readonly kind: 'checked'; readonly file: Blob; readonly confirmed: boolean; readonly result: RatesImported }
  | { readonly kind: 'loaded'; readonly result: RatesImported }
  | { readonly kind: 'failed'; readonly step: 'check' | 'load'; readonly file: Blob; readonly error: ApiError };

export class RateLoadStore {
  readonly #api: Api;
  readonly #state = signal<Loading>({ kind: 'idle' });
  readonly state = this.#state.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  forget(): void {
    this.#turn++;
    this.#state.set({ kind: 'idle' });
  }

  async check(file: Blob, confirmed = false): Promise<void> {
    const turn = ++this.#turn;
    this.#state.set({ kind: 'checking' });
    try {
      const result = await loadRates(this.#api, file, { dryRun: true, confirmed });
      if (turn === this.#turn) this.#state.set({ kind: 'checked', file, confirmed, result });
    } catch (error) {
      this.#failed(turn, 'check', file, error);
    }
  }

  async load(): Promise<void> {
    const checked = this.#state();
    if (checked.kind !== 'checked') return;
    const { file, confirmed } = checked;
    const turn = ++this.#turn;
    this.#state.set({ kind: 'loading' });
    try {
      const result = await loadRates(this.#api, file, { dryRun: false, confirmed });
      if (turn === this.#turn) this.#state.set({ kind: 'loaded', result });
    } catch (error) {
      this.#failed(turn, 'load', file, error);
    }
  }

  #failed(turn: number, step: 'check' | 'load', file: Blob, error: unknown): void {
    const current = turn === this.#turn;
    if (!(error instanceof ApiError)) {
      if (current) this.#state.set({ kind: 'idle' });
      throw error;
    }
    if (current) this.#state.set({ kind: 'failed', step, file, error });
  }
}
