import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { closePlan, closes, closeThrough, reopen, type BooksClosePlan, type BooksCloses } from './close-api.ts';
import { closeProblem, day } from './close-texts.ts';

export type Closes = { readonly kind: 'loading' } | { readonly kind: 'failed' } | ({ readonly kind: 'ready' } & BooksCloses);

export type Step = { readonly kind: 'choosing' } | { readonly kind: 'planned'; readonly through: string; readonly plan: BooksClosePlan } | { readonly kind: 'reopening' };

const choosing: Step = { kind: 'choosing' };

export class CloseStore {
  readonly #api: Api;
  readonly #session: { today(): string; timeZone(): string };
  readonly #state = signal<Closes>({ kind: 'loading' });
  readonly #step = signal<Step>(choosing);
  readonly #busy = signal(false);
  readonly #problem = signal('');
  readonly #said = signal('');
  readonly state = this.#state.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly busy = this.#busy.asReadonly();
  readonly problem = this.#problem.asReadonly();
  readonly said = this.#said.asReadonly();

  #turn = 0;

  constructor(api: Api, session: { today(): string; timeZone(): string }) {
    this.#api = api;
    this.#session = session;
  }

  async load(): Promise<void> {
    try {
      this.#state.set({ kind: 'ready', ...(await closes(this.#api)) });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#state.set({ kind: 'failed' });
    }
  }

  forget(): void {
    this.#turn++;
    this.#step.set(choosing);
    this.#problem.set('');
    this.#said.set('');
  }

  askReopen(): void {
    this.forget();
    this.#step.set({ kind: 'reopening' });
  }

  async look(through: string): Promise<void> {
    if (this.#busy()) return;
    this.forget();
    const now = this.#state();
    const closed = now.kind === 'ready' ? now.closedThrough : null;
    if (!through) return this.#problem.set('Choose a day.');
    if (through >= this.#session.today()) return this.#problem.set('Choose a day before today.');
    if (closed && through <= closed) return this.#problem.set(`The books are already closed through ${day(closed)}. Choose a later day.`);
    const turn = this.#turn;
    this.#busy.set(true);
    try {
      const plan = await closePlan(this.#api, through);
      if (turn === this.#turn) this.#step.set({ kind: 'planned', through, plan });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (turn === this.#turn) this.#problem.set(closeProblem(error, this.#session.timeZone(), 'plan'));
    } finally {
      this.#busy.set(false);
    }
  }

  async close(code: string): Promise<boolean> {
    const step = this.#step();
    if (step.kind !== 'planned' || step.plan.pending) return false;
    return this.#send(code, `The books are now closed through ${day(step.through)}.`, (typed) => closeThrough(this.#api, step.through, typed), step.through);
  }

  async reopen(through: string | null, code: string): Promise<boolean> {
    const now = this.#state();
    if (this.#step().kind !== 'reopening' || now.kind !== 'ready') return false;
    if (through !== null && !(through && now.closedThrough && through < now.closedThrough)) {
      this.#problem.set('Choose a day before the one the books are closed through.');
      return false;
    }
    const said = through ? `The books are now closed through ${day(through)} only.` : 'The books are open again, except for days the ledger itself keeps closed.';
    return this.#send(code, said, (typed) => reopen(this.#api, through, typed), through);
  }

  #closed(): string | null | undefined {
    const now = this.#state();
    return now.kind === 'ready' ? now.closedThrough : undefined;
  }

  async #send(code: string, said: string, change: (code: string) => Promise<void>, asked: string | null): Promise<boolean> {
    if (this.#busy()) return false;
    const typed = code.replace(/\s/g, '');
    if (!typed) {
      this.#problem.set('Type the code from your authenticator app.');
      return false;
    }
    const turn = this.#turn;
    this.#busy.set(true);
    this.#problem.set('');
    const before = this.#closed();
    try {
      await change(typed);
      await this.load();
      this.#step.set(choosing);
      this.#said.set(said);
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await this.load();
      if (unanswered(error) && before !== asked && this.#closed() === asked) {
        this.#step.set(choosing);
        this.#said.set(said);
        return true;
      }
      const now = this.#state();
      if (this.#step().kind === 'reopening' && now.kind === 'ready' && !now.closedThrough) this.#step.set(choosing);
      const step = this.#step();
      if (step.kind === 'planned' && error.details.some((detail) => detail.code === 'close_pending')) {
        const plan = await closePlan(this.#api, step.through).catch(() => step.plan);
        if (turn === this.#turn) this.#step.set({ ...step, plan });
      }
      this.#problem.set(closeProblem(error, this.#session.timeZone(), 'code'));
      return false;
    } finally {
      this.#busy.set(false);
    }
  }
}
