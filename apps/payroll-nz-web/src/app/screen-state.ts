import { signal } from '@angular/core';
import { ApiError } from './api.ts';

export type Screen<View, Held> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reference: string; readonly problem?: string }
  | ({ readonly kind: 'ready'; readonly view: View; readonly problem: string; readonly busy: boolean } & Held);

export abstract class ScreenStore<View, Held extends object> {
  readonly #state = signal<Screen<View, Held>>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #key: string | undefined;
  #asked = 0;

  protected abstract read(key: string | undefined): Promise<View>;
  protected abstract blank(): Held;
  protected abstract told(error: ApiError, held: Held): Held & { readonly problem: string };

  load(key?: string): Promise<void> {
    this.#key = key;
    return this.reload();
  }

  reload(): Promise<void> {
    this.#state.set({ kind: 'loading' });
    return this.#refresh({ ...this.blank(), problem: '' });
  }

  protected put(part: Partial<Held> & { readonly problem: string; readonly busy?: boolean }): void {
    const now = this.#state();
    if (now.kind === 'ready') this.#state.set({ ...now, ...part });
  }

  protected async send<Made>(act: () => Promise<Made>, then: 'stay' | 'leave' = 'stay'): Promise<{ made: Made } | undefined> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return undefined;
    this.#state.set({ ...now, problem: '', busy: true });
    const key = this.#key;
    try {
      const made = await act();
      if (key !== this.#key) return undefined;
      if (then === 'stay') await this.#refresh({ ...this.blank(), problem: '' });
      return { made };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (key !== this.#key) return undefined;
      await this.#refresh(this.told(error, now));
      return undefined;
    }
  }

  async #refresh(held: Held & { readonly problem: string }): Promise<void> {
    const asked = ++this.#asked;
    try {
      const view = await this.read(this.#key);
      if (asked === this.#asked) this.#state.set({ ...held, kind: 'ready', view, busy: false });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked === this.#asked) this.#state.set({ kind: 'failed', reference: error.requestId, ...(held.problem && { problem: held.problem }) });
    }
  }
}
