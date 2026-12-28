import { signal } from '@angular/core';
import type { Api, ApiError } from '../api.ts';
import { failure, openingItemList, removeOpeningItem, type OpeningItemList, type OpeningItemRemoved } from './books-api.ts';

export type UnpaidListState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly list: OpeningItemList }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class UnpaidListStore {
  readonly #api: Api;
  readonly #state = signal<UnpaidListState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  readonly #removing = signal(false);
  readonly removing = this.#removing.asReadonly();
  readonly #stopped = signal<ApiError | undefined>(undefined);
  readonly stopped = this.#stopped.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  forget(): void {
    this.#stopped.set(undefined);
  }

  async load(): Promise<void> {
    const turn = ++this.#turn;
    try {
      const list = await openingItemList(this.#api);
      if (turn === this.#turn) this.#state.set({ kind: 'ready', list });
    } catch (error) {
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error: failure(error) });
    }
  }

  async remove(id: string): Promise<{ readonly values: OpeningItemRemoved | undefined } | undefined> {
    if (this.#removing()) return undefined;
    this.#removing.set(true);
    this.#stopped.set(undefined);
    try {
      const values = await removeOpeningItem(this.#api, id);
      await this.load();
      return { values };
    } catch (error) {
      this.#stopped.set(failure(error));
      await this.load();
      return undefined;
    } finally {
      this.#removing.set(false);
    }
  }
}
