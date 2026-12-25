import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { decideHeld, heldCandidates, type BankLine } from './bank-api.ts';
import { heldProblems } from './coding-texts.ts';

export type HeldState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problems: readonly string[] }
  | { readonly kind: 'moved'; readonly why: string }
  | { readonly kind: 'held'; readonly candidates: readonly BankLine[]; readonly problems: readonly string[]; readonly busy: boolean }
  | { readonly kind: 'decided' };

const moved: readonly string[] = ['not_held', 'no_line'];

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class HeldStore {
  readonly #api: Api;
  readonly #line: string;
  readonly #currency: string;
  readonly #state = signal<HeldState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: string, currency: string) {
    this.#api = api;
    this.#line = line;
    this.#currency = currency;
  }

  async load(problems: readonly string[] = []): Promise<void> {
    this.#state.set({ kind: 'loading' });
    try {
      const candidates = await heldCandidates(this.#api, this.#line, this.#currency);
      this.#state.set({ kind: 'held', candidates, problems, busy: false });
    } catch (error) {
      this.#refused(failure(error), (found) => this.#state.set({ kind: 'failed', problems: found }));
    }
  }

  async decide(same: string | null): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'held' || now.busy) return;
    this.#state.set({ ...now, problems: [], busy: true });
    try {
      await decideHeld(this.#api, this.#line, same);
      this.#state.set({ kind: 'decided' });
    } catch (error) {
      const found = failure(error);
      if (found.details.some(({ code }) => code === 'not_the_same' || code === 'gone')) return this.load(heldProblems(found));
      this.#refused(found, (problems) => this.#state.set({ ...now, problems, busy: false }));
    }
  }

  #refused(error: ApiError, show: (problems: string[]) => void): void {
    const problems = heldProblems(error);
    if (error.details.some(({ code }) => moved.includes(code))) this.#state.set({ kind: 'moved', why: problems.join(' ') });
    else show(problems);
  }
}
