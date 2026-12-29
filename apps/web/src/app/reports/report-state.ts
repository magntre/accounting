import { signal } from '@angular/core';
import { ApiError } from '../api.ts';

export type ReportState<Report> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly report: Report };

export class ReportStore<Asked, Report> {
  readonly #read: (asked: Asked) => Promise<Report>;
  readonly #state = signal<ReportState<Report>>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  readonly #refreshing = signal(false);
  readonly refreshing = this.#refreshing.asReadonly();
  #turn = 0;

  constructor(read: (asked: Asked) => Promise<Report>) {
    this.#read = read;
  }

  load(asked: Asked): Promise<void> {
    this.#state.set({ kind: 'loading' });
    return this.#show(asked);
  }

  refresh(asked: Asked): Promise<void> {
    this.#refreshing.set(true);
    return this.#show(asked);
  }

  async #show(asked: Asked): Promise<void> {
    const turn = ++this.#turn;
    try {
      const report = await this.#read(asked);
      if (turn === this.#turn) this.#state.set({ kind: 'ready', report });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error });
    } finally {
      if (turn === this.#turn) this.#refreshing.set(false);
    }
  }
}
