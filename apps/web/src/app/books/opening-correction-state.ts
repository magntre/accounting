import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { chart, failure, type Account } from './books-api.ts';
import { correctable, planCorrection, saveCorrection, type OpeningCorrection, type OpeningCorrectionPlan } from './opening-correction-api.ts';
import { aboutCode, correctionFile, type Line } from './opening-correction.ts';

export type Booked =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly found: OpeningCorrection; readonly accounts: readonly Account[] };

type Sent = { readonly date: string; readonly csv: string; readonly codes: readonly string[] };

export type Step =
  | { readonly kind: 'editing' | 'checking' | 'done' }
  | { readonly kind: 'planned'; readonly sent: Sent; readonly plan: OpeningCorrectionPlan; readonly refused?: ApiError }
  | { readonly kind: 'failed'; readonly step: 'check' | 'save'; readonly error: ApiError; readonly codes: readonly string[] };

const editing: Step = { kind: 'editing' };

export class CorrectionStore {
  readonly #api: Api;
  readonly #booked = signal<Booked>({ kind: 'loading' });
  readonly #step = signal<Step>(editing);
  readonly #busy = signal(false);
  readonly booked = this.#booked.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly busy = this.#busy.asReadonly();

  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#booked.set({ kind: 'loading' });
    try {
      const [found, accounts] = await Promise.all([correctable(this.#api), chart(this.#api)]);
      this.#booked.set({ kind: 'ready', found, accounts });
    } catch (error) {
      this.#booked.set({ kind: 'failed', error: failure(error) });
    }
  }

  forget(): void {
    this.#turn++;
    this.#step.set(editing);
  }

  async check(date: string, lines: readonly Line[]): Promise<void> {
    if (this.#busy()) return;
    const { codes, csv } = correctionFile(lines);
    const turn = ++this.#turn;
    this.#step.set({ kind: 'checking' });
    try {
      const plan = await planCorrection(this.#api, { date, csv });
      if (turn === this.#turn) this.#step.set({ kind: 'planned', sent: { date, csv, codes }, plan });
    } catch (error) {
      if (turn === this.#turn) this.#step.set({ kind: 'failed', step: 'check', error: failure(error), codes });
    }
  }

  async save(reason: string, code: string): Promise<void> {
    const step = this.#step();
    if (step.kind !== 'planned' || this.#busy()) return;
    const { date, csv, codes } = step.sent;
    const { replaces } = step.plan;
    this.#busy.set(true);
    try {
      await saveCorrection(this.#api, { date, csv, replaces, reason: reason.trim(), code: code.replace(/\s/g, '') });
      this.#step.set({ kind: 'done' });
    } catch (error) {
      const refused = failure(error);
      const done = unanswered(refused) && (await this.#holds(date, csv));
      if (done) this.#step.set({ kind: 'done' });
      else if (aboutCode(refused)) this.#step.set({ ...step, refused });
      else this.#step.set({ kind: 'failed', step: 'save', error: refused, codes });
    } finally {
      this.#busy.set(false);
    }
  }

  #holds(date: string, csv: string): Promise<boolean> {
    return planCorrection(this.#api, { date, csv }).then(
      () => false,
      (error) => failure(error).details.some(({ code }) => code === 'unchanged'),
    );
  }
}
