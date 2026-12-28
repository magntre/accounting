import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { recordElsewhere, takeBackElsewhere, taxElsewhere, type TaxElsewhere } from './elsewhere-api.ts';
import { backPlan, elsewhereProblem, plan, type Plan } from './elsewhere-texts.ts';

type Step = { readonly kind: 'choosing' } | { readonly kind: 'confirming'; readonly plan: Plan };

export class ElsewhereStore {
  readonly #api: Api;
  readonly #decimals: () => number;
  readonly #choices = signal<TaxElsewhere | undefined>(undefined);
  readonly #step = signal<Step>({ kind: 'choosing' });
  readonly #busy = signal(false);
  readonly #problem = signal('');
  readonly #done = signal('');
  readonly choices = this.#choices.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly busy = this.#busy.asReadonly();
  readonly problem = this.#problem.asReadonly();
  readonly done = this.#done.asReadonly();

  constructor(api: Api, decimals: () => number) {
    this.#api = api;
    this.#decimals = decimals;
  }

  async load(): Promise<void> {
    try {
      this.#choices.set(await taxElsewhere(this.#api));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#choices.set(undefined);
    }
  }

  ask(through: string): void {
    const choices = this.#choices();
    this.#confirm(choices && plan(choices, through, this.#decimals()));
  }

  askBack(from: string): void {
    const choices = this.#choices();
    this.#confirm(choices && backPlan(choices, from));
  }

  #confirm(asked: Plan | undefined): void {
    this.#problem.set('');
    this.#done.set('');
    if (asked) this.#step.set({ kind: 'confirming', plan: asked });
  }

  forget(): void {
    this.#step.set({ kind: 'choosing' });
  }

  #holds({ taking, date }: Plan): boolean {
    const choices = this.#choices();
    return !!choices && choices.recorded.some(({ end }) => end === date) !== taking;
  }

  async record(): Promise<boolean> {
    const step = this.#step();
    if (step.kind !== 'confirming' || this.#busy()) return false;
    this.#busy.set(true);
    let recorded = false;
    let lost = false;
    try {
      await (step.plan.taking ? takeBackElsewhere : recordElsewhere)(this.#api, step.plan.date);
      this.#done.set(step.plan.done);
      recorded = true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#problem.set(elsewhereProblem(error, step.plan.taking));
      lost = unanswered(error);
    } finally {
      this.#step.set({ kind: 'choosing' });
      await this.load();
      if (lost && this.#holds(step.plan)) {
        this.#problem.set('');
        this.#done.set(step.plan.done);
        recorded = true;
      }
      this.#busy.set(false);
    }
    return recorded;
  }
}
