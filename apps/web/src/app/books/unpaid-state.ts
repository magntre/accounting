import { signal } from '@angular/core';
import type { Api, ApiError } from '../api.ts';
import { failure, openingItems, readFile, type OpeningItems } from './books-api.ts';

export type UnpaidState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'checked'; readonly file: Blob; readonly result: OpeningItems }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly result: OpeningItems }
  | { readonly kind: 'failed'; readonly step: 'check' | 'save'; readonly error: ApiError };

export class UnpaidStore {
  readonly #api: Api;
  readonly #step = signal<UnpaidState>({ kind: 'idle' });
  readonly step = this.#step.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  forget(): void {
    this.#turn++;
    this.#step.set({ kind: 'idle' });
  }

  async check(chosen: Blob): Promise<void> {
    const turn = ++this.#turn;
    this.#step.set({ kind: 'checking' });
    try {
      const file = await readFile(chosen);
      const result = await openingItems(this.#api, file, true);
      if (turn === this.#turn) this.#step.set({ kind: 'checked', file, result });
    } catch (error) {
      if (turn === this.#turn) this.#step.set({ kind: 'failed', step: 'check', error: failure(error) });
    }
  }

  async save(): Promise<void> {
    const checked = this.#step();
    if (checked.kind !== 'checked') return;
    const turn = ++this.#turn;
    this.#step.set({ kind: 'saving' });
    try {
      const result = await openingItems(this.#api, checked.file, false);
      if (turn === this.#turn) this.#step.set({ kind: 'saved', result });
    } catch (error) {
      if (turn === this.#turn) this.#step.set({ kind: 'failed', step: 'save', error: failure(error) });
    }
  }
}
