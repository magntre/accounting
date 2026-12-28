import { signal } from '@angular/core';
import type { Api } from '../api.ts';
import type { ApiError } from '../api.ts';
import { failure, readFile } from '../books/books-api.ts';
import { largestEntries } from './compare-entries.ts';
import { compareSetup, runComparison, runEntries, saveMatching, type CompareEntries, type CompareEntryColumns, type Comparison, type CompareMatching, type CompareSetup } from './compare-api.ts';

export type SetupState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly setup: CompareSetup };

export type RunState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'comparing' }
  | { readonly kind: 'compared'; readonly answer: Comparison }
  | { readonly kind: 'failed'; readonly error: ApiError };

export type MonthState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'comparing' }
  | { readonly kind: 'compared'; readonly answer: CompareEntries }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class CompareStore {
  readonly #api: Api;
  readonly #setup = signal<SetupState>({ kind: 'loading' });
  readonly #run = signal<RunState>({ kind: 'idle' });
  readonly setup = this.#setup.asReadonly();
  readonly run = this.#run.asReadonly();
  readonly #month = signal<MonthState>({ kind: 'idle' });
  readonly month = this.#month.asReadonly();
  #turn = 0;
  #monthTurn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#setup.set({ kind: 'loading' });
    try {
      this.#setup.set({ kind: 'ready', setup: await compareSetup(this.#api) });
    } catch (error) {
      this.#setup.set({ kind: 'failed', error: failure(error) });
    }
  }

  forget(): void {
    this.#turn++;
    this.#run.set({ kind: 'idle' });
    this.forgetMonth();
  }

  forgetMonth(): void {
    this.#monthTurn++;
    this.#month.set({ kind: 'idle' });
  }

  async compare(chosen: Blob, date: string, matching: CompareMatching): Promise<void> {
    const turn = ++this.#turn;
    this.forgetMonth();
    this.#run.set({ kind: 'comparing' });
    try {
      const file = await readFile(chosen);
      const entries = this.#matching()?.entries;
      await this.#remember({ ...(entries && { entries }), ...matching });
      const answer = await runComparison(this.#api, date, file);
      if (turn === this.#turn) this.#run.set({ kind: 'compared', answer });
    } catch (error) {
      if (turn === this.#turn) this.#run.set({ kind: 'failed', error: failure(error) });
    }
  }

  async compareMonth(chosen: Blob, date: string, codes: readonly string[], columns: CompareEntryColumns): Promise<void> {
    const matching = this.#matching();
    if (!matching) return;
    const turn = ++this.#monthTurn;
    this.#month.set({ kind: 'comparing' });
    try {
      const file = await readFile(chosen, largestEntries);
      await this.#remember({ ...matching, entries: columns });
      const answer = await runEntries(this.#api, date, codes, file);
      if (turn === this.#monthTurn) this.#month.set({ kind: 'compared', answer });
    } catch (error) {
      if (turn === this.#monthTurn) this.#month.set({ kind: 'failed', error: failure(error) });
    }
  }

  #matching(): CompareMatching | null {
    const now = this.#setup();
    return now.kind === 'ready' ? now.setup.matching : null;
  }

  async #remember(matching: CompareMatching): Promise<void> {
    await saveMatching(this.#api, matching);
    const now = this.#setup();
    if (now.kind === 'ready') this.#setup.set({ kind: 'ready', setup: { ...now.setup, matching } });
  }
}
