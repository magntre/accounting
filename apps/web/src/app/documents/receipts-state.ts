import { computed, signal } from '@angular/core';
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

export type Turn = { readonly draft: string; readonly at: number; readonly of: number };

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
  readonly #saved = signal<ReadonlyMap<string, boolean>>(new Map());
  readonly #writing = signal<{ readonly drafts: readonly string[]; readonly index: number } | null>(null);
  #queue: Promise<void> = Promise.resolve();
  #keys = 0;
  readonly list = this.#list.asReadonly();
  readonly adding = computed(() => this.#list().some(({ state }) => state === 'waiting' || state === 'adding'));
  readonly unwritten = computed(() => this.#list().flatMap(({ state, draft }) => (state === 'added' && !this.#saved().has(draft) ? [draft] : [])));
  readonly written = computed(() => this.#saved().size);
  readonly approvable = computed(() => [...this.#saved().values()].filter(Boolean).length);
  readonly turn = computed((): Turn | null => {
    const now = this.#writing();
    return now && { draft: now.drafts[now.index]!, at: now.index + 1, of: now.drafts.length };
  });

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

  writeUp(): void {
    const drafts = this.unwritten();
    if (drafts.length && !this.adding()) this.#writing.set({ drafts, index: 0 });
  }

  saved(approvable: boolean): void {
    const turn = this.turn();
    if (!turn) return;
    this.#saved.update((saved) => new Map(saved).set(turn.draft, approvable));
    this.next();
  }

  next(): void {
    this.#writing.update((now) => (now && now.index + 1 < now.drafts.length ? { ...now, index: now.index + 1 } : null));
  }

  stop(): void {
    this.#writing.set(null);
  }

  async remove(key: number): Promise<void> {
    const found = this.#list().find((each) => each.key === key);
    if (found?.state !== 'added') return;
    this.#set(key, { state: 'removing', problem: '' });
    try {
      await discardDraft(this.#api, found.draft);
      this.#forget(found.draft);
      this.#set(key, { state: 'removed', on: null });
    } catch (error) {
      if (failure(error).status === 404) {
        this.#forget(found.draft);
        return this.#set(key, { state: 'gone', on: null, problem: noLonger });
      }
      this.#set(key, { state: 'added', problem: notRemoved });
    }
  }

  #forget(draft: string): void {
    this.#saved.update((saved) => new Map([...saved].filter(([each]) => each !== draft)));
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
