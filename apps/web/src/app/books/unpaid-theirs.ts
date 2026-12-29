import { computed, signal } from '@angular/core';
import { fileRows, type FileRow } from '../bank/file-columns.ts';
import type { Api } from '../api.ts';
import { choices as journalChoices } from '../journals/journals-api.ts';
import { failure } from './books-api.ts';
import { firstItems, isOurItems, itemsFile, itemsUnfinished, largestTheirs, readItems, unread, unregistered, type ItemChange, type ItemChoice } from './unpaid-file.ts';
import type { Money } from './opening-file.ts';
import type { Offered } from './unpaid-typed-state.ts';

const tooLarge = 'The file is over 256 KiB. Nothing was sent. Split it.';

export class UnpaidTheirs {
  readonly #api: Api;
  readonly #rows = signal<readonly FileRow[] | null>(null);
  readonly #choice = signal<ItemChoice | undefined>(undefined);
  readonly #offered = signal<Offered>({ kind: 'loading' });
  readonly #refused = signal<string | null>(null);
  readonly #reading = signal(false);
  readonly rows = this.#rows.asReadonly();
  readonly choice = this.#choice.asReadonly();
  readonly offered = this.#offered.asReadonly();
  readonly reading = this.#reading.asReadonly();
  readonly used = computed(() => {
    const offered = this.#offered();
    const choice = this.#choice();
    return choice && offered.kind === 'ready' && !offered.choices.registered ? unregistered(choice) : choice;
  });
  #picked = 0;
  #asked = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async choose(file: Blob | undefined): Promise<void> {
    const picked = ++this.#picked;
    this.#rows.set(null);
    this.#refused.set(null);
    this.#reading.set(false);
    if (!file) return;
    if (file.size > largestTheirs) return this.#refused.set(tooLarge);
    this.#reading.set(true);
    const bytes = await file.arrayBuffer().catch(() => null);
    if (picked !== this.#picked) return;
    this.#reading.set(false);
    const rows = bytes && fileRows(new Uint8Array(bytes));
    this.#refused.set(unread(rows));
    if (this.#refused() || !rows || isOurItems(rows)) return;
    this.#choice.set(firstItems(rows, this.#choice()));
    this.#rows.set(rows);
    if (this.#offered().kind !== 'ready') await this.load();
  }

  async load(): Promise<void> {
    const asked = ++this.#asked;
    this.#offered.set({ kind: 'loading' });
    try {
      const choices = await journalChoices(this.#api, '');
      if (asked === this.#asked) this.#offered.set({ kind: 'ready', choices });
    } catch (error) {
      failure(error);
      if (asked === this.#asked) this.#offered.set({ kind: 'failed' });
    }
  }

  change(change: ItemChange): void {
    this.#choice.update((now) => now && change(now));
  }

  missing(money: Money): string | null {
    const rows = this.#rows();
    if (!rows) return this.#refused();
    const offered = this.#offered();
    if (offered.kind !== 'ready') return offered.kind === 'failed' ? 'Your accounts could not be read.' : 'Your accounts are still loading.';
    return itemsUnfinished(rows, this.used()!, money, offered.choices.registered);
  }

  file(money: Money) {
    const rows = this.#rows();
    if (!rows) return undefined;
    const choice = this.used()!;
    return itemsFile(readItems(rows, choice, money).items, choice, money);
  }
}
