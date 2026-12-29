import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { changeFilingPeriod, declineTax, nextFilingPeriods, periodChoice, registerForTax, takeBackFilingPeriod, takeBackRegistration, taxRegistration, type Asked, type ChangeAsked, type Shown, type TaxPeriodNext, type TaxRegistrationState } from './registration-api.ts';
import { newStart, registrationProblem } from './registration-texts.ts';

type Registration = { readonly kind: 'loading' } | { readonly kind: 'failed' } | ({ readonly kind: 'ready' } & Shown);

export type Step = { readonly kind: 'choosing' } | { readonly kind: 'filling'; readonly asked?: Asked } | { readonly kind: 'confirming'; readonly asked: Asked } | { readonly kind: 'taking-back' }
  | { readonly kind: 'changing'; readonly asked?: ChangeAsked }
  | { readonly kind: 'confirming-change'; readonly asked: ChangeAsked; readonly next: TaxPeriodNext }
  | { readonly kind: 'taking-back-change'; readonly from: string };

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
      const found = await taxRegistration(this.#api);
      this.#state.set({ kind: 'ready', ...found, change: await this.#choice(found) });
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

  change(asked?: ChangeAsked): void {
    this.#problem.set('');
    this.#step.set({ kind: 'changing', asked });
  }

  async checkChange(asked: ChangeAsked | string): Promise<boolean> {
    if (typeof asked === 'string') {
      this.#problem.set(asked);
      return false;
    }
    if (this.#busy()) return false;
    this.#busy.set(true);
    this.#problem.set('');
    const step = this.#step();
    try {
      const next = await nextFilingPeriods(this.#api, asked);
      if (this.#step() !== step) return false;
      this.#step.set({ kind: 'confirming-change', asked, next });
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (this.#step() !== step) return false;
      this.#problem.set(unanswered(error) ? 'No answer, so nothing was recorded. Try again.' : registrationProblem(error));
      return false;
    } finally {
      this.#busy.set(false);
    }
  }

  async recordChange(): Promise<boolean> {
    const step = this.#step();
    if (step.kind !== 'confirming-change' || this.#busy()) return false;
    const { filingMonths } = step.asked;
    await this.#send(
      () => changeFilingPeriod(this.#api, step.asked),
      ({ history }) => history.some((each) => each.from === newStart(step.asked.after, history) && String(each.filingMonths) === filingMonths),
    );
    return this.#settled();
  }

  askTakeBackChange(from: string): void {
    this.#problem.set('');
    this.#step.set({ kind: 'taking-back-change', from });
  }

  async takeBackChange(): Promise<boolean> {
    const step = this.#step();
    if (step.kind !== 'taking-back-change' || this.#busy()) return false;
    await this.#send(
      () => takeBackFilingPeriod(this.#api, step.from),
      ({ history }) => !history.some((each) => each.from === step.from),
    );
    return this.#settled();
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

  async #choice({ history }: TaxRegistrationState): Promise<Shown['change']> {
    return history.length ? periodChoice(this.#api) : null;
  }

  #settled(): boolean {
    return this.#step().kind === 'choosing' && !this.#problem();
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
      const answered = await change();
      const choices = await this.#choice(answered).catch((error: unknown) => {
        if (!(error instanceof ApiError)) throw error;
        return null;
      });
      this.#state.set({ kind: 'ready', ...answered, change: choices });
      this.#step.set(choosing);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await this.load();
      if (unanswered(error) && lacked && this.#holds(asked)) return this.#step.set(choosing);
      const step = this.#step();
      if (step.kind === 'confirming') this.#step.set({ kind: 'filling', asked: step.asked });
      if (step.kind === 'confirming-change') this.#step.set({ kind: 'changing', asked: step.asked });
      if (step.kind === 'taking-back' || step.kind === 'taking-back-change') this.#step.set(choosing);
      this.#problem.set(registrationProblem(error));
    } finally {
      this.#busy.set(false);
    }
  }
}
