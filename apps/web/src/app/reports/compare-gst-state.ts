import { signal } from '@angular/core';
import type { Api, ApiError } from '../api.ts';
import { failure } from '../books/books-api.ts';
import { gstPeriods, runGstComparison, type GstComparison, type TaxPeriod } from './compare-api.ts';

export type PeriodsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly periods: readonly TaxPeriod[] };

export type GstRunState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'comparing' }
  | { readonly kind: 'compared'; readonly answer: GstComparison }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class CompareGstStore {
  readonly #api: Api;
  readonly #periods = signal<PeriodsState>({ kind: 'loading' });
  readonly #run = signal<GstRunState>({ kind: 'idle' });
  readonly periods = this.#periods.asReadonly();
  readonly run = this.#run.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#periods.set({ kind: 'loading' });
    try {
      this.#periods.set({ kind: 'ready', periods: await gstPeriods(this.#api) });
    } catch (error) {
      this.#periods.set({ kind: 'failed', error: failure(error) });
    }
  }

  forget(): void {
    this.#turn++;
    this.#run.set({ kind: 'idle' });
  }

  async compare(periodEnd: string, boxes: string): Promise<void> {
    const turn = ++this.#turn;
    this.#run.set({ kind: 'comparing' });
    try {
      const answer = await runGstComparison(this.#api, periodEnd, boxes);
      if (turn === this.#turn) this.#run.set({ kind: 'compared', answer });
    } catch (error) {
      if (turn === this.#turn) this.#run.set({ kind: 'failed', error: failure(error) });
    }
  }
}
