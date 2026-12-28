import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { draftPage, type BillDraftListed } from './drafts-api.ts';

export type Drafts =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly drafts: readonly BillDraftListed[]; readonly next: string | null; readonly more: 'idle' | 'reading' | ApiError };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class DraftsStore {
  readonly #api: Api;
  readonly #list = signal<Drafts>({ kind: 'loading' });
  readonly list = this.#list.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#list.set({ kind: 'loading' });
    try {
      this.#list.set({ kind: 'ready', ...(await draftPage(this.#api, null)), more: 'idle' });
    } catch (error) {
      this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }

  async more(): Promise<void> {
    const now = this.#list();
    if (now.kind !== 'ready' || now.next === null || now.more === 'reading') return;
    this.#list.set({ ...now, more: 'reading' });
    try {
      const page = await draftPage(this.#api, now.next);
      this.#list.set({ kind: 'ready', drafts: [...now.drafts, ...page.drafts], next: page.next, more: 'idle' });
    } catch (error) {
      this.#list.set({ ...now, more: failure(error) });
    }
  }
}
