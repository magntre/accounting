import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { codingChoices, codingPlan, saveCoding, type CodingChoices, type CodingPlan } from './coding-api.ts';
import { codingProblems, unfinishedText } from './coding-texts.ts';
import { entered, sent, split, type Entered } from './parts-draft.ts';

export type EntryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problems: readonly string[] }
  | {
      readonly kind: 'ready';
      readonly choices: CodingChoices;
      readonly parts: readonly Entered[];
      readonly plan: CodingPlan | undefined;
      readonly problems: readonly string[];
      readonly busy: boolean;
    };

export type Line = { readonly id: string; readonly amount: bigint; readonly decimals: number; readonly text: string };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class EntryStore {
  readonly #api: Api;
  readonly #line: Line;
  readonly #state = signal<EntryState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: Line) {
    this.#api = api;
    this.#line = line;
  }

  async load(): Promise<void> {
    this.#state.set({ kind: 'loading' });
    const { amount, decimals, id } = this.#line;
    try {
      const choices = await codingChoices(this.#api, id);
      this.#state.set({ kind: 'ready', choices, parts: [entered(amount < 0n ? -amount : amount, decimals)], plan: undefined, problems: [], busy: false });
    } catch (error) {
      this.#state.set({ kind: 'failed', problems: codingProblems(failure(error), false) });
    }
  }

  change(index: number, patch: Partial<Entered>): void {
    this.#edit((parts) => parts.map((part, at) => (at === index ? { ...part, ...patch } : part)));
  }

  split(): void {
    this.#edit((parts) => split(this.#line.amount, parts, this.#line.decimals));
  }

  remove(index: number): void {
    this.#edit((parts) => (parts.length > 1 ? parts.filter((_, at) => at !== index) : parts));
  }

  async go(): Promise<boolean> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return false;
    const { id, amount, decimals } = this.#line;
    const parts = sent(amount, now.parts, decimals, now.choices.registered);
    if (!Array.isArray(parts)) {
      this.#state.set({ ...now, problems: [unfinishedText(parts, decimals)] });
      return false;
    }
    this.#state.set({ ...now, problems: [], busy: true });
    try {
      if (now.plan) {
        await saveCoding(this.#api, id, parts, now.plan.plan);
        return true;
      }
      const plan = await codingPlan(this.#api, id, parts);
      this.#state.set({ ...now, plan, problems: [], busy: false });
    } catch (error) {
      const found = failure(error);
      const stale = found.details.some(({ code }) => code === 'plan_changed');
      this.#state.set({ ...now, plan: stale ? undefined : now.plan, problems: codingProblems(found, now.plan !== undefined), busy: false });
    }
    return false;
  }

  #edit(change: (parts: readonly Entered[]) => readonly Entered[]): void {
    const now = this.#state();
    if (now.kind === 'ready' && !now.busy) this.#state.set({ ...now, parts: change(now.parts), plan: undefined, problems: [] });
  }
}
