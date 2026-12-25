import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { documentPage, oneDocument, type DocumentDetail, type DocumentRow, type Kind } from './documents-api.ts';

export type DocumentsList =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly documents: readonly DocumentRow[]; readonly next: string | null; readonly more: 'idle' | 'reading' | ApiError };

export type OpenDocument =
  | { readonly kind: 'loading'; readonly id: string }
  | { readonly kind: 'failed'; readonly id: string; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly id: string; readonly document: DocumentDetail };

const emptyPagesAtOnce = 5;

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class DocumentsStore {
  readonly #api: Api;
  readonly #of: Kind;
  readonly #list = signal<DocumentsList>({ kind: 'loading' });
  readonly #open = signal<OpenDocument | null>(null);
  #loads = 0;
  #asked = 0;
  readonly list = this.#list.asReadonly();
  readonly open = this.#open.asReadonly();

  constructor(api: Api, of: Kind) {
    this.#api = api;
    this.#of = of;
  }

  async load(): Promise<void> {
    const loads = ++this.#loads;
    this.#open.set(null);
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

  async toggle(id: string): Promise<void> {
    const open = this.#open();
    if (open?.id === id && open.kind !== 'failed') return this.close();
    const asked = ++this.#asked;
    this.#open.set({ kind: 'loading', id });
    try {
      const document = await oneDocument(this.#api, this.#of, id);
      if (asked === this.#asked) this.#open.set({ kind: 'ready', id, document });
    } catch (error) {
      if (asked === this.#asked) this.#open.set({ kind: 'failed', id, error: failure(error) });
    }
  }

  close(): void {
    this.#asked += 1;
    this.#open.set(null);
  }

  async #found(before: string | null): Promise<{ documents: DocumentRow[]; next: string | null }> {
    const loads = this.#loads;
    let page = await documentPage(this.#api, this.#of, before);
    for (let read = 1; read < emptyPagesAtOnce && loads === this.#loads && !page.documents.length && page.next !== null; read += 1) {
      page = await documentPage(this.#api, this.#of, page.next);
    }
    return page;
  }
}
