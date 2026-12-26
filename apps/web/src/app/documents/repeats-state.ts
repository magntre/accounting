import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { repeatList, stopRepeat, type BillRepeat } from './repeats-api.ts';

export type Repeats =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly repeats: readonly BillRepeat[] };

export type Stopping =
  | { readonly id: string; readonly step: 'asking' | 'sending' }
  | { readonly id: string; readonly step: 'failed'; readonly error: ApiError }
  | null;

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class RepeatsStore {
  readonly #api: Api;
  readonly #list = signal<Repeats>({ kind: 'loading' });
  readonly #stopping = signal<Stopping>(null);
  readonly list = this.#list.asReadonly();
  readonly stopping = this.#stopping.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#list.set({ kind: 'loading' });
    try {
      this.#list.set({ kind: 'ready', repeats: await repeatList(this.#api) });
    } catch (error) {
      this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }

  ask(id: string | null): void {
    if (this.#stopping()?.step !== 'sending') this.#stopping.set(id === null ? null : { id, step: 'asking' });
  }

  async stop(): Promise<void> {
    const now = this.#stopping();
    if (!now || now.step === 'sending') return;
    this.#stopping.set({ id: now.id, step: 'sending' });
    try {
      await stopRepeat(this.#api, now.id);
    } catch (error) {
      this.#stopping.set({ id: now.id, step: 'failed', error: failure(error) });
      return;
    }
    const list = this.#list();
    if (list.kind === 'ready') {
      this.#list.set({ kind: 'ready', repeats: list.repeats.map((each) => (each.id === now.id ? { ...each, stopped: true } : each)) });
    }
    this.#stopping.set(null);
  }
}
