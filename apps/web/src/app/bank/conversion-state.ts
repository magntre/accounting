import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { unrated } from '../rates/rates-texts.ts';
import { conversionPlan, conversionSides, saveConversion, type ConversionPlan, type ConversionSides } from './coding-api.ts';
import { codingProblems, onItsWay } from './coding-texts.ts';

export type ConversionState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problems: readonly string[] }
  | {
      readonly kind: 'ready';
      readonly sides: ConversionSides['sides'];
      readonly more: boolean;
      readonly chosen?: string | undefined;
      readonly plan?: ConversionPlan | undefined;
      readonly problems: readonly string[];
      readonly unrated?: readonly string[] | undefined;
      readonly waiting?: boolean;
      readonly busy: boolean;
    };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class ConversionStore {
  readonly #api: Api;
  readonly #line: string;
  readonly #account: string;
  readonly #state = signal<ConversionState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: string, account: string) {
    this.#api = api;
    this.#line = line;
    this.#account = account;
  }

  async load(): Promise<void> {
    this.#state.set({ kind: 'loading' });
    try {
      const { sides, more } = await conversionSides(this.#api, this.#line, this.#account);
      this.#state.set({ kind: 'ready', sides, more, problems: [], busy: false });
    } catch (error) {
      this.#state.set({ kind: 'failed', problems: codingProblems(failure(error), false) });
    }
  }

  async choose(chosen: string): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return;
    const { sides, more } = now;
    this.#state.set({ kind: 'ready', sides, more, chosen, problems: [], busy: true });
    try {
      const plan = await conversionPlan(this.#api, this.#line, chosen);
      this.#state.set({ kind: 'ready', sides, more, chosen, plan, problems: [], busy: false });
    } catch (error) {
      const found = failure(error);
      this.#state.set({ kind: 'ready', sides, more, chosen, problems: codingProblems(found, false), unrated: unrated(found.details), waiting: onItsWay(found), busy: false });
    }
  }

  async book(): Promise<'pending' | 'booked' | undefined> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy || !now.plan || !now.chosen) return undefined;
    const { chosen, plan } = now;
    this.#state.set({ ...now, problems: [], waiting: false, busy: true });
    try {
      return await saveConversion(this.#api, this.#line, chosen, plan.plan, plan.moved?.bookedOn);
    } catch (error) {
      const found = failure(error);
      const problems = codingProblems(found, true);
      this.#state.set({ ...now, plan: found.details.length ? undefined : plan, problems, waiting: onItsWay(found), busy: false });
      return undefined;
    }
  }
}
