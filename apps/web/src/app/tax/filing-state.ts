import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { fileReturn, taxReturns } from './return-api.ts';
import { filingProblem, withReference } from './filing-view.ts';
import type { TaxReturnFiling, TaxReturnRecord, TaxReturns } from '../../../../../libs/api/src/routes.ts';

export type Recorded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | ({ readonly kind: 'ready'; readonly stale?: true } & TaxReturns);

const holds = (record: TaxReturnRecord, sent: TaxReturnFiling): boolean =>
  record.state === 'filed' &&
  record.filedOn === sent.filedOn &&
  record.reference === (sent.reference ?? null) &&
  record.note === (sent.note ?? null);

export class FilingStore {
  readonly #api: Api;
  readonly #currency: () => string;
  readonly #recorded = signal<Recorded>({ kind: 'loading' });
  readonly #sending = signal(false);
  readonly #problem = signal<{ readonly end: string; readonly words: string } | undefined>(undefined);
  readonly #filed = signal<TaxReturnRecord | undefined>(undefined);
  readonly recorded = this.#recorded.asReadonly();
  readonly sending = this.#sending.asReadonly();
  readonly problem = this.#problem.asReadonly();
  readonly filed = this.#filed.asReadonly();

  #turn = 0;

  constructor(api: Api, currency: () => string) {
    this.#api = api;
    this.#currency = currency;
  }

  async load(): Promise<void> {
    const turn = ++this.#turn;
    try {
      const answer = await taxReturns(this.#api, this.#currency());
      if (turn === this.#turn) this.#recorded.set({ kind: 'ready', ...answer });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (turn !== this.#turn) return;
      this.#recorded.update((was) => (was.kind === 'ready' ? { ...was, stale: true } : { kind: 'failed' }));
    }
  }

  forget(): void {
    this.#filed.set(undefined);
    this.#problem.set(undefined);
  }

  #confirm(end: string, sent?: TaxReturnFiling): boolean {
    const now = this.#recorded();
    const record = now.kind === 'ready' ? now.returns.find((found) => found.period.end === end && (!sent || holds(found, sent))) : undefined;
    this.#filed.set(record);
    return this.#filed() !== undefined;
  }

  async file(end: string, filing: TaxReturnFiling): Promise<'filed' | 'stale' | 'refused'> {
    if (this.#sending()) return 'refused';
    this.#sending.set(true);
    this.forget();
    try {
      const answer = await fileReturn(this.#api, filing, this.#currency());
      this.#turn++;
      this.#recorded.set({ kind: 'ready', ...answer });
      this.#confirm(end);
      return 'filed';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const stale = error.details.some(({ code }) => ['no_preview', 'filed', 'earlier_period', 'period_locked', 'book_on'].includes(code));
      if (stale || error.retryable) await this.load();
      if (error.retryable && this.#confirm(end, filing)) return 'filed';
      this.#problem.set({ end, words: withReference(filingProblem(error), error) });
      return stale ? 'stale' : 'refused';
    } finally {
      this.#sending.set(false);
    }
  }
}
