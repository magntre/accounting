import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { documentPage, openOnes, type Asked, type DocumentRow, type Kind } from './documents-api.ts';

export type DocumentsList =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly documents: readonly DocumentRow[]; readonly next: string | null; readonly more: 'idle' | 'reading' | ApiError };

const emptyPagesAtOnce = 5;

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class DocumentsStore {
  readonly #api: Api;
  readonly #of: Kind;
  readonly #list = signal<DocumentsList>({ kind: 'loading' });
  #loads = 0;
  #asked = openOnes;
  readonly list = this.#list.asReadonly();

  constructor(api: Api, of: Kind) {
    this.#api = api;
    this.#of = of;
  }

  async load(asked: Asked = this.#asked): Promise<void> {
    this.#asked = asked;
    const loads = ++this.#loads;
    this.#list.set({ kind: 'loading' });
    try {
      const page = await this.#found(null);
      if (loads === this.#loads) this.#list.set({ kind: 'ready', ...page, more: 'idle' });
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
      const page = await this.#found(now.next);
      if (loads === this.#loads) this.#list.set({ kind: 'ready', documents: [...now.documents, ...page.documents], next: page.next, more: 'idle' });
    } catch (error) {
      if (loads === this.#loads) this.#list.set({ ...now, more: failure(error) });
    }
  }

  async #found(before: string | null): Promise<{ documents: DocumentRow[]; next: string | null }> {
    const loads = this.#loads;
    const asked = this.#asked;
    let page = await documentPage(this.#api, this.#of, before, asked);
    for (let read = 1; read < emptyPagesAtOnce && loads === this.#loads && !page.documents.length && page.next !== null; read += 1) {
      page = await documentPage(this.#api, this.#of, page.next, asked);
    }
    return page;
  }
}
