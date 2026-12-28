import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { amendmentProblem, withReference } from './filing-view.ts';
import { decideAmendment, outcomePlan, requestAmendment, untakenDues } from './return-api.ts';
import type { Moved, TaxAmendmentAsked, TaxReturnDecision, TaxReturnItem, TaxReturns } from '../../../../../libs/api/src/routes.ts';

export type Untaken = { readonly kind: 'unasked' | 'loading' } | { readonly kind: 'ready'; readonly items: readonly TaxReturnItem[] };

export class AmendmentStore {
  readonly #api: Api;
  readonly #currency: () => string;
  readonly #untaken = signal<Untaken>({ kind: 'unasked' });
  readonly #sending = signal(false);
  readonly #problem = signal('');
  readonly #moved = signal<Moved | undefined>(undefined);
  readonly moved = this.#moved.asReadonly();
  readonly #rounded = signal(false);
  readonly rounded = this.#rounded.asReadonly();
  readonly untaken = this.#untaken.asReadonly();
  readonly sending = this.#sending.asReadonly();
  readonly problem = this.#problem.asReadonly();

  constructor(api: Api, currency: () => string) {
    this.#api = api;
    this.#currency = currency;
  }

  #stale = false;

  async list(id: string): Promise<void> {
    this.#untaken.set({ kind: 'loading' });
    this.#problem.set('');
    try {
      this.#untaken.set({ kind: 'ready', items: await untakenDues(this.#api, id, this.#currency()) });
    } catch (error) {
      this.#untaken.set({ kind: 'unasked' });
      this.#refuse(error);
    }
  }

  async request(id: string, end: string, asked: TaxAmendmentAsked): Promise<string | undefined> {
    if (!asked.dueIds.length) {
      this.#problem.set('Tick at least one entry for the request.');
      return undefined;
    }
    const answer = await this.#send(() => requestAmendment(this.#api, id, asked, this.#currency()));
    if (answer) return answer.returns.find((record) => record.period.end === end && record.state === 'requested')?.id ?? id;
    if (this.#stale) {
      const refused = this.#problem();
      await this.list(id);
      this.#problem.set(refused);
    }
    return undefined;
  }

  async plan(id: string): Promise<void> {
    try {
      const { moved, rounded } = await outcomePlan(this.#api, id);
      this.#moved.set(moved);
      this.#rounded.set(!!rounded);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#moved.set(undefined);
      this.#rounded.set(false);
    }
  }

  async decide(id: string, decision: TaxReturnDecision): Promise<boolean> {
    const bookOn = decision.outcome === 'accepted' ? this.#moved()?.bookedOn : undefined;
    const answer = await this.#send(() => decideAmendment(this.#api, id, { ...decision, ...(bookOn && { bookOn }) }, this.#currency()));
    if (!answer && this.#stale) await this.plan(id);
    return answer !== undefined;
  }

  async #send(send: () => Promise<TaxReturns>): Promise<TaxReturns | undefined> {
    if (this.#sending()) return undefined;
    this.#sending.set(true);
    this.#problem.set('');
    this.#stale = false;
    try {
      return await send();
    } catch (error) {
      this.#refuse(error);
      return undefined;
    } finally {
      this.#sending.set(false);
    }
  }

  #refuse(error: unknown): void {
    if (!(error instanceof ApiError)) throw error;
    this.#stale = error.details.some(({ code }) => ['not_untaken', 'period_locked', 'book_on'].includes(code));
    this.#problem.set(withReference(amendmentProblem(error), error));
  }
}
