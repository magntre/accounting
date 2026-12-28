import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { declineTax, registerForTax, takeBackRegistration, taxRegistration, type Asked, type TaxRegistrationState } from './registration-api.ts';
import { registrationProblem } from './registration-texts.ts';

type Registration = { readonly kind: 'loading' } | { readonly kind: 'failed' } | ({ readonly kind: 'ready' } & TaxRegistrationState);

export type Step = { readonly kind: 'choosing' } | { readonly kind: 'filling'; readonly asked?: Asked } | { readonly kind: 'confirming'; readonly asked: Asked } | { readonly kind: 'taking-back' };

const choosing: Step = { kind: 'choosing' };

export class RegistrationStore {
  readonly #api: Api;
  readonly #state = signal<Registration>({ kind: 'loading' });
  readonly #step = signal<Step>(choosing);
  readonly #busy = signal(false);
  readonly #problem = signal('');
  readonly state = this.#state.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly busy = this.#busy.asReadonly();
  readonly problem = this.#problem.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    try {
      this.#state.set({ kind: 'ready', ...(await taxRegistration(this.#api)) });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#state.set({ kind: 'failed' });
    }
  }

  fill(asked?: Asked): void {
    this.#problem.set('');
    this.#step.set({ kind: 'filling', asked });
  }

  askTakeBack(): void {
    this.#problem.set('');
    this.#step.set({ kind: 'taking-back' });
  }

  async takeBack(): Promise<void> {
    if (this.#step().kind !== 'taking-back') return;
    await this.#send(
      () => takeBackRegistration(this.#api),
      ({ history }) => !history.length,
    );
  }

  forget(): void {
    this.#problem.set('');
    this.#step.set(choosing);
  }

  check(asked: Asked | string): boolean {
    if (typeof asked === 'string') {
      this.#problem.set(asked);
      return false;
    }
    this.#problem.set('');
    this.#step.set({ kind: 'confirming', asked });
    return true;
  }

  async register(): Promise<void> {
    const step = this.#step();
    if (step.kind !== 'confirming') return;
    const { from, filingMonths, cycleEndMonth } = step.asked;
    await this.#send(
      () => registerForTax(this.#api, step.asked),
      ({ history }) => history.some((each) => each.from === from && String(each.filingMonths) === filingMonths && String(each.cycleEndMonth) === cycleEndMonth),
    );
  }

  async decline(): Promise<void> {
    await this.#send(
      () => declineTax(this.#api),
      ({ declined }) => declined,
    );
  }

  #holds(asked: (now: TaxRegistrationState) => boolean): boolean | undefined {
    const now = this.#state();
    return now.kind === 'ready' ? asked(now) : undefined;
  }

  async #send(change: () => Promise<TaxRegistrationState>, asked: (now: TaxRegistrationState) => boolean): Promise<void> {
    if (this.#busy()) return;
    this.#busy.set(true);
    this.#problem.set('');
    const lacked = this.#holds(asked) === false;
    try {
      this.#state.set({ kind: 'ready', ...(await change()) });
      this.#step.set(choosing);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await this.load();
      if (unanswered(error) && lacked && this.#holds(asked)) return this.#step.set(choosing);
      const step = this.#step();
      if (step.kind === 'confirming') this.#step.set({ kind: 'filling', asked: step.asked });
      if (step.kind === 'taking-back') this.#step.set(choosing);
      this.#problem.set(registrationProblem(error));
    } finally {
      this.#busy.set(false);
    }
  }
}
