import { signal } from '@angular/core';
import type { Api } from '../api.ts';
import { emptyLine, type LineText } from '../documents/repeat-draft.ts';
import { choices as journalChoices, type JournalChoices } from '../journals/journals-api.ts';
import { failure } from './books-api.ts';
import { emptyItem, started, typedChoices, typedFile, type Kind, type TypedItem } from './unpaid-typed.ts';

export type Offered = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'ready'; readonly choices: JournalChoices };

export class UnpaidTypedStore {
  readonly #api: Api;
  readonly #home: string;
  readonly #item = signal<TypedItem>(emptyItem('invoice', ''));
  readonly #offered = signal<Offered>({ kind: 'loading' });
  readonly item = this.#item.asReadonly();
  readonly offered = this.#offered.asReadonly();
  #keys = 1;
  #asked = 0;
  #reading: Promise<void> = Promise.resolve();

  constructor(api: Api, home: string) {
    this.#api = api;
    this.#home = home;
    this.#item.set(emptyItem('invoice', home));
  }

  changed(): boolean {
    return started(this.#item());
  }

  load(): Promise<void> {
    this.#reading = this.#read();
    return this.#reading;
  }

  async #read(): Promise<void> {
    const asked = ++this.#asked;
    try {
      const choices = await journalChoices(this.#api, this.#item().date);
      if (asked === this.#asked) this.#offered.set({ kind: 'ready', choices });
    } catch (error) {
      failure(error);
      if (asked === this.#asked) this.#offered.set({ kind: 'failed' });
    }
  }

  change(change: Partial<Omit<TypedItem, 'lines' | 'kind' | 'date'>>): void {
    this.#item.update((item) => ({ ...item, ...change }));
  }

  kind(kind: Kind): void {
    this.#item.update((item) => ({ ...item, kind, lines: item.lines.map((line) => ({ ...line, taxCode: '', tax: null, supplyInfo: '' })) }));
  }

  date(date: string): Promise<void> {
    this.#item.update((item) => ({ ...item, date }));
    return this.load();
  }

  line(key: number, change: Partial<LineText>): void {
    this.#item.update((item) => ({ ...item, lines: item.lines.map((line) => (line.key === key ? { ...line, ...change } : line)) }));
  }

  addLine(): number {
    const key = ++this.#keys;
    this.#item.update((item) => ({ ...item, lines: [...item.lines, emptyLine(key)] }));
    return key;
  }

  removeLine(key: number): void {
    this.#item.update((item) => ({ ...item, lines: item.lines.filter((line) => line.key !== key) }));
  }

  fill(item: TypedItem): Promise<void> {
    this.#keys = item.lines.length;
    this.#item.set(item);
    return this.load();
  }

  clear(): void {
    const { kind, currency } = this.#item();
    this.#item.set({ ...emptyItem(kind, currency), lines: [emptyLine(++this.#keys)] });
  }

  async file(decimals: number): Promise<Blob | undefined> {
    await this.#reading;
    const offered = this.#offered();
    if (offered.kind !== 'ready') return undefined;
    const { registered } = typedChoices(this.#item().kind, offered.choices);
    return new Blob([typedFile(this.#item(), { registered, home: this.#home, decimals })]);
  }
}
