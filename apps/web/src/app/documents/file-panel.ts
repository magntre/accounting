import { computed, linkedSignal } from '@angular/core';
import { routes, type ShownPermission } from '../../../../../libs/api/src/routes.ts';
import type { Api } from '../api.ts';
import type { AttachedFile } from '../files/files-api.ts';
import { FilesStore, type Holder } from '../files/files-state.ts';

export type FilesOf = 'sales' | 'purchases' | 'draft' | 'line';
export type Reader = { readonly user: { readonly name: string }; readonly permissions?: readonly ShownPermission[] } | undefined;

const held: Record<FilesOf, Omit<Holder, 'id'>> = {
  sales: { list: routes.salesInvoiceFiles, remove: routes.salesInvoiceFileRemove, noun: 'invoice' },
  purchases: { list: routes.purchaseBillFiles, remove: routes.purchaseBillFileRemove, noun: 'bill' },
  draft: { list: routes.purchaseDraftFiles, remove: routes.purchaseDraftFileRemove, noun: 'draft' },
  line: { list: routes.bankLineFiles, remove: routes.bankLineFileRemove, keep: routes.bankLineFileKeep, noun: 'line' },
};

const documents = { add: 'documents.files.add', remove: 'documents.files.remove' } as const;

const changing: Record<FilesOf, { readonly add: ShownPermission; readonly remove: ShownPermission }> = {
  sales: documents,
  purchases: documents,
  draft: { add: 'purchases.drafts.write', remove: 'purchases.drafts.write' },
  line: { add: 'bank.lines.files.add', remove: 'bank.lines.files.remove' },
};

export const holderOf = (of: FilesOf, id: string): Holder => ({ ...held[of], id });

export function mayWithFiles(of: FilesOf, permissions: readonly ShownPermission[] = []) {
  const has = (permission: ShownPermission) => permissions.includes(permission);
  const read = has('files.read');
  return {
    read,
    add: read && has(changing[of].add),
    remove: read && has(changing[of].remove),
    keep: of === 'line' && read && has(changing[of].remove) && has('purchases.drafts.write'),
  };
}

export const isImage = ({ type }: { readonly type: string }) => type === 'image/jpeg' || type === 'image/png';

export const shows = (file: { readonly type: string }, viewsPdf: boolean) => isImage(file) || viewsPdf;

const key = (person: string) => `accounting.files-panel:${person}`;

export function rememberedOpen(store: () => Storage, person: string): boolean {
  try {
    return store().getItem(key(person)) !== 'closed';
  } catch {
    return true;
  }
}

export function rememberOpen(store: () => Storage, person: string, open: boolean): void {
  try {
    store().setItem(key(person), open ? 'open' : 'closed');
  } catch {
    return;
  }
}

export class PageFiles {
  readonly #person;
  readonly #storage;
  readonly may;
  readonly noun;
  readonly store;
  readonly #wanted;
  readonly ready;
  readonly listed;
  readonly open;
  readonly picked;
  readonly chosen;

  constructor(api: Api, of: FilesOf, id: () => string, reader: () => Reader, storage: () => Storage, viewsPdf = () => navigator.pdfViewerEnabled) {
    this.#storage = storage;
    this.#person = computed(() => reader()?.user.name ?? '');
    this.may = computed(() => mayWithFiles(of, reader()?.permissions));
    this.noun = held[of].noun;
    this.store = computed(() => new FilesStore(api, holderOf(of, id())));
    this.ready = computed(() => {
      const now = this.store().state();
      return now.kind === 'ready' ? now : undefined;
    });
    this.#wanted = linkedSignal(() => rememberedOpen(storage, this.#person()));
    this.listed = computed(() => {
      const all = this.ready()?.files ?? [];
      return all.length > 0 && !all.some((file) => shows(file, viewsPdf()));
    });
    this.open = computed(() => this.listed() || this.#wanted());
    this.picked = linkedSignal({ source: this.store, computation: () => '' });
    this.chosen = computed(() => {
      const all = this.ready()?.files ?? [];
      return all.find((file) => file.id === this.picked()) ?? all[0];
    });
  }

  toggle(): void {
    const open = !this.open();
    rememberOpen(this.#storage, this.#person(), open);
    this.store().hush();
    this.#wanted.set(open);
  }

  reveal(): void {
    this.#wanted.set(true);
  }

  pick(id: string): void {
    this.store().hush();
    this.picked.set(id);
  }

  async add(file: File): Promise<boolean> {
    const store = this.store();
    const added = await store.add(file);
    if (added === undefined || store !== this.store()) return false;
    this.picked.set(added);
    this.reveal();
    return true;
  }
}

export async function pdfBytes(load: (path: string) => Promise<Response>, path: string): Promise<Blob | undefined> {
  try {
    const response = await load(path);
    if (!response.ok) return undefined;
    const bytes = await response.arrayBuffer();
    return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-' ? new Blob([bytes], { type: 'application/pdf' }) : undefined;
  } catch {
    return undefined;
  }
}

export function framePdf(
  load: (path: string, signal: AbortSignal) => Promise<Response>,
  path: string,
  show: (address: string | null | undefined) => void,
): () => void {
  const left = new AbortController();
  let address: string | undefined;
  show(null);
  void pdfBytes((from) => load(from, left.signal), path).then((blob) => {
    if (left.signal.aborted) return;
    address = blob && URL.createObjectURL(blob);
    show(address);
  });
  return () => {
    left.abort();
    show(undefined);
    if (address) URL.revokeObjectURL(address);
  };
}
