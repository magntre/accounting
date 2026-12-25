import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { chart, importChart, type Account, type Imported } from './books-api.ts';

export type ListState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly error: ApiError } | { readonly kind: 'ready'; readonly accounts: readonly Account[] };

export type ImportState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'checked'; readonly file: Blob; readonly result: Imported }
  | { readonly kind: 'importing' }
  | { readonly kind: 'imported'; readonly result: Imported }
  | { readonly kind: 'failed'; readonly step: 'check' | 'import'; readonly error: ApiError };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

const largestFile = 256 * 1024;

export class ChartStore {
  readonly #api: Api;
  readonly #list = signal<ListState>({ kind: 'loading' });
  readonly #import = signal<ImportState>({ kind: 'idle' });
  readonly list = this.#list.asReadonly();
  readonly importing = this.#import.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#list.set({ kind: 'loading' });
    await this.#read();
  }

  forget(): void {
    this.#turn++;
    this.#import.set({ kind: 'idle' });
  }

  async check(chosen: Blob): Promise<void> {
    const turn = ++this.#turn;
    this.#import.set({ kind: 'checking' });
    try {
      if (chosen.size > largestFile) throw new ApiError(413, 'too_large', '');
      const file = await chosen.arrayBuffer().then(
        (bytes) => new Blob([bytes]),
        () => {
          throw new ApiError(0, 'unreadable', '');
        },
      );
      const result = await importChart(this.#api, file, true);
      if (turn === this.#turn) this.#import.set({ kind: 'checked', file, result });
    } catch (error) {
      if (turn === this.#turn) this.#import.set({ kind: 'failed', step: 'check', error: failure(error) });
    }
  }

  async confirm(): Promise<void> {
    const checked = this.#import();
    if (checked.kind !== 'checked') return;
    const turn = ++this.#turn;
    this.#import.set({ kind: 'importing' });
    try {
      const result = await importChart(this.#api, checked.file, false);
      if (turn === this.#turn) this.#import.set({ kind: 'imported', result });
    } catch (error) {
      if (turn === this.#turn) this.#import.set({ kind: 'failed', step: 'import', error: failure(error) });
    }
    await this.#read();
  }

  async #read(): Promise<void> {
    try {
      this.#list.set({ kind: 'ready', accounts: await chart(this.#api) });
    } catch (error) {
      this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }
}
