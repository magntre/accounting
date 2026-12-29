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
  #turn = 0;

  constructor(read: (asked: Asked) => Promise<Report>) {
    this.#read = read;
  }

  async load(asked: Asked, keepShown = false): Promise<void> {
    const turn = ++this.#turn;
    if (!keepShown) this.#state.set({ kind: 'loading' });
    try {
      const report = await this.#read(asked);
      if (turn === this.#turn) this.#state.set({ kind: 'ready', report });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error });
    }
  }
}
