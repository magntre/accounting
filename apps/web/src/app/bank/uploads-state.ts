import { signal } from '@angular/core';
import { unanswered, type Api, type ApiError } from '../api.ts';
import { failure } from '../books/books-api.ts';
import { bankUploads, removeUpload, type BankUploadEntry } from './uploads-api.ts';

export type UploadsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly uploads: readonly BankUploadEntry[]; readonly next: string | null; readonly problem?: ApiError };

export type RemovalState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'asking' | 'sending'; readonly upload: string }
  | { readonly kind: 'removed'; readonly lines: number }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class UploadsStore {
  readonly #api: Api;
  readonly #list = signal<UploadsState>({ kind: 'loading' });
  readonly #removal = signal<RemovalState>({ kind: 'idle' });
  readonly list = this.#list.asReadonly();
  readonly removal = this.#removal.asReadonly();
  #account = '';
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async show(account: string): Promise<void> {
    if (account !== this.#account) {
      this.#account = account;
      this.#removal.set({ kind: 'idle' });
      this.#list.set({ kind: 'loading' });
    }
    await this.load();
  }

  async load(): Promise<void> {
    const turn = ++this.#turn;
    if (this.#list().kind === 'failed') this.#list.set({ kind: 'loading' });
    try {
      const page = await bankUploads(this.#api, this.#account);
      if (turn === this.#turn) this.#list.set({ kind: 'ready', ...page });
    } catch (error) {
      if (turn === this.#turn) this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }

  async older(): Promise<void> {
    const now = this.#list();
    if (now.kind !== 'ready' || !now.next) return;
    const turn = this.#turn;
    const current = () => turn === this.#turn && this.#list() === now;
    try {
      const page = await bankUploads(this.#api, this.#account, now.next);
      if (current()) this.#list.set({ kind: 'ready', uploads: [...now.uploads, ...page.uploads], next: page.next });
    } catch (error) {
      if (current()) this.#list.set({ ...now, problem: failure(error) });
    }
  }

  ask(upload: string): void {
    if (this.#removal().kind !== 'sending') this.#removal.set({ kind: 'asking', upload });
  }

  keep(): void {
    if (this.#removal().kind === 'asking') this.#removal.set({ kind: 'idle' });
  }

  async remove(): Promise<void> {
    const asked = this.#removal();
    if (asked.kind !== 'asking') return;
    const account = this.#account;
    this.#removal.set({ kind: 'sending', upload: asked.upload });
    let done: RemovalState;
    try {
      done = { kind: 'removed', lines: await removeUpload(this.#api, asked.upload) };
    } catch (error) {
      done = { kind: 'failed', error: failure(error) };
    }
    if (account !== this.#account) return;
    this.#removal.set(done);
    await this.load();
    const read = this.#list();
    const gone = read.kind === 'ready' ? read.uploads.find(({ id, removedAt }) => id === asked.upload && removedAt !== null) : undefined;
    if (done.kind === 'failed' && unanswered(done.error) && gone && this.#removal() === done) this.#removal.set({ kind: 'removed', lines: gone.lines });
  }
}
