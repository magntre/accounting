import { signal } from '@angular/core';
import { ApiError } from './api.ts';
import { approvable, dayProblem, type Kept } from './days.ts';

export type DaysState<View, Picked> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reference: string }
  | { readonly kind: 'ready'; readonly view: View; readonly picked: Picked | undefined; readonly problem: string; readonly busy: boolean };

export abstract class DaysStore<View extends { readonly mayApprove: readonly string[] }, Picked> {
  readonly #state = signal<DaysState<View, Picked>>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #day: string | undefined;
  #asked = 0;

  protected abstract readonly what: Kept;
  protected abstract read(day: string | undefined): Promise<View>;
  protected abstract agree(ids: readonly string[]): Promise<void>;

  load(day: string | undefined = this.#day): Promise<void> {
    this.#day = day;
    this.#state.set({ kind: 'loading' });
    return this.#refresh('', undefined);
  }

  pick(picked: Picked | undefined): void {
    const now = this.#state();
    if (now.kind === 'ready' && !now.busy) this.#state.set({ ...now, picked, problem: '' });
  }

  async approve(): Promise<void> {
    const now = this.#state();
    if (now.kind === 'ready') await this.send(() => this.agree(approvable(now.view.mayApprove)));
  }

  protected refuse(problem: string): void {
    const now = this.#state();
    if (now.kind === 'ready') this.#state.set({ ...now, problem });
  }

  protected async send(act: () => Promise<void>): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return;
    this.#state.set({ ...now, problem: '', busy: true });
    try {
      await act();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return this.#refresh(dayProblem(this.what, error), now.picked);
    }
    return this.#refresh('', undefined);
  }

  async #refresh(problem: string, picked: Picked | undefined): Promise<void> {
    const asked = ++this.#asked;
    try {
      const view = await this.read(this.#day);
      if (asked === this.#asked) this.#state.set({ kind: 'ready', view, picked, problem, busy: false });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked === this.#asked) this.#state.set({ kind: 'failed', reference: error.requestId });
    }
  }
}
