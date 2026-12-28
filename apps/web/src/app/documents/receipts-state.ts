import { signal } from '@angular/core';
import { fileNameHeader, routes, type FileAdded, type FileElsewhere } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { refusal, unfit } from '../files/files-state.ts';
import { createDraft, discardDraft } from './drafts-api.ts';

export type Receipt = {
  readonly key: number;
  readonly name: string;
  readonly state: 'waiting' | 'adding' | 'added' | 'failed' | 'removing' | 'removed' | 'gone';
  readonly problem: string;
  readonly draft: string;
  readonly on: FileElsewhere | null;
};

const unsure = 'We could not tell whether this was added. Look in Drafts before adding it again.';
const notRemoved = 'This may not have been removed. Look in Drafts.';
const noLonger = 'This draft is no longer waiting: it was approved or removed elsewhere. Nothing was changed here.';
const nothing = { supplier: null, number: null, date: null, dueDate: null, currency: null, reference: null, note: null, lines: [] };

export const elsewhereWords: Readonly<Record<FileElsewhere['kind'], string>> = {
  draft: 'a draft bill',
  bill: 'a bill',
  invoice: 'an invoice',
  line: 'a bank line',
  journal: 'a journal',
};

export function elsewherePath({ kind, id }: FileElsewhere): string[] | null {
  if (kind === 'draft') return ['/purchases/bills/drafts', id];
  if (kind === 'bill') return ['/purchases/bills', id];
  return kind === 'invoice' ? ['/sales/invoices', id] : null;
}

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class ReceiptsStore {
  readonly #api: Api;
  readonly #newId: () => string;
  readonly #list = signal<readonly Receipt[]>([]);
  #queue: Promise<void> = Promise.resolve();
  #keys = 0;
  readonly list = this.#list.asReadonly();

  constructor(api: Api, newId: () => string = () => crypto.randomUUID()) {
    this.#api = api;
    this.#newId = newId;
  }

  add(files: readonly File[]): Promise<void> {
    for (const file of files) {
      const key = ++this.#keys;
      this.#list.update((list) => [...list, { key, name: file.name, state: 'waiting', problem: '', draft: '', on: null }]);
      this.#queue = this.#queue.then(() => this.#send(key, file)).catch(() => this.#set(key, { state: 'failed', problem: unsure }));
    }
    return this.#queue;
  }

  async remove(key: number): Promise<void> {
    const found = this.#list().find((each) => each.key === key);
    if (found?.state !== 'added') return;
    this.#set(key, { state: 'removing', problem: '' });
    try {
      await discardDraft(this.#api, found.draft);
      this.#set(key, { state: 'removed', on: null });
    } catch (error) {
      if (failure(error).status === 404) return this.#set(key, { state: 'gone', on: null, problem: noLonger });
      this.#set(key, { state: 'added', problem: notRemoved });
    }
  }

  async #send(key: number, file: File): Promise<void> {
    const wrong = unfit(file);
    if (wrong) return this.#set(key, { state: 'failed', problem: wrong });
    this.#set(key, { state: 'adding' });
    const draft = this.#newId();
    let made = false;
    try {
      await createDraft(this.#api, draft, nothing);
      made = true;
      const route = routes.purchaseDraftFiles.replace(':id', encodeURIComponent(draft));
      const added = (await this.#api.postFile(`/${route}`, file, fileNameHeader)) as Partial<FileAdded> | undefined;
      const on = added?.on;
      this.#set(key, { state: 'added', draft, on: on && Object.hasOwn(elsewhereWords, on.kind) ? on : null });
    } catch (error) {
      const refused = failure(error);
      if (refused.status !== 429 && (refused.retryable || refused.status < 400)) return this.#set(key, { state: 'failed', problem: unsure });
      let left = '';
      if (made) await discardDraft(this.#api, draft).catch((again: unknown) => {
        failure(again);
        left = ' An empty draft may be left in Drafts.';
      });
      this.#set(key, { state: 'failed', problem: refusal(refused, 'draft') + left });
    }
  }

  #set(key: number, change: Partial<Receipt>): void {
    this.#list.update((list) => list.map((each) => (each.key === key ? { ...each, ...change } : each)));
  }
}
