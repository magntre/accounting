import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { contactPage, type ContactRow } from './contacts-api.ts';

export type Contacts =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly search: string; readonly contacts: readonly ContactRow[]; readonly next: string | null; readonly more: 'idle' | 'reading' | ApiError };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export function contactsProblem(error: ApiError): string {
  if (error.status === 403) return 'You are not allowed to see this.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'The contacts could not be loaded. Nothing was changed.';
}

export class ContactsStore {
  readonly #api: Api;
  readonly #list = signal<Contacts>({ kind: 'loading' });
  #search = '';
  #loads = 0;
  readonly list = this.#list.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(search = this.#search): Promise<void> {
    const loads = ++this.#loads;
    this.#search = search;
    this.#list.set({ kind: 'loading' });
    try {
      const page = await contactPage(this.#api, search, null);
      if (loads === this.#loads) this.#list.set({ kind: 'ready', search, ...page, more: 'idle' });
    } catch (error) {
      if (loads === this.#loads) this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }

  async more(): Promise<void> {
    const now = this.#list();
    if (now.kind !== 'ready' || now.next === null || now.more === 'reading') return;
    this.#list.set({ ...now, more: 'reading' });
    const loads = this.#loads;
    try {
      const page = await contactPage(this.#api, now.search, now.next);
      if (loads === this.#loads) this.#list.set({ ...now, contacts: [...now.contacts, ...page.contacts], next: page.next, more: 'idle' });
    } catch (error) {
      if (loads === this.#loads) this.#list.set({ ...now, more: failure(error) });
    }
  }
}
