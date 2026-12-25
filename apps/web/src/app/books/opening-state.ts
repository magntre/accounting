import { signal } from '@angular/core';
import type { Api, ApiError } from '../api.ts';
import { bookOpening, chart, checkOpening, failure, readFile, readOpening, type OpeningEntry, type OpeningPlan } from './books-api.ts';

export type EntryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly entry: OpeningEntry | null; readonly sends: boolean; readonly names: ReadonlyMap<string, string> };

export type BookingState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'checked'; readonly file: Blob; readonly plan: OpeningPlan }
  | { readonly kind: 'booking' }
  | { readonly kind: 'booked' }
  | { readonly kind: 'failed'; readonly step: 'check' | 'book'; readonly error: ApiError };

export class OpeningStore {
  readonly #api: Api;
  readonly #entry = signal<EntryState>({ kind: 'loading' });
  readonly #booking = signal<BookingState>({ kind: 'idle' });
  readonly entry = this.#entry.asReadonly();
  readonly booking = this.#booking.asReadonly();
  #turn = 0;
  #reads = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#entry.set({ kind: 'loading' });
    await this.#read();
  }

  forget(): void {
    this.#turn++;
    this.#booking.set({ kind: 'idle' });
  }

  async check(chosen: Blob, date: string): Promise<void> {
    const turn = ++this.#turn;
    this.#booking.set({ kind: 'checking' });
    try {
      const file = await readFile(chosen);
      const plan = await checkOpening(this.#api, file, date);
      if (turn === this.#turn) this.#booking.set({ kind: 'checked', file, plan });
    } catch (error) {
      if (turn === this.#turn) this.#booking.set({ kind: 'failed', step: 'check', error: failure(error) });
    }
  }

  async confirm(): Promise<void> {
    const checked = this.#booking();
    if (checked.kind !== 'checked') return;
    const turn = ++this.#turn;
    this.#booking.set({ kind: 'booking' });
    try {
      await bookOpening(this.#api, checked.file, checked.plan);
      if (turn === this.#turn) this.#booking.set({ kind: 'booked' });
    } catch (error) {
      if (turn === this.#turn) this.#booking.set({ kind: 'failed', step: 'book', error: failure(error) });
    }
    await this.#read();
  }

  async #read(): Promise<void> {
    const read = ++this.#reads;
    try {
      const [{ opening: entry, sends }, accounts] = await Promise.all([readOpening(this.#api), chart(this.#api)]);
      if (read === this.#reads) this.#entry.set({ kind: 'ready', entry, sends, names: new Map(accounts.map(({ code, name }) => [code, name])) });
    } catch (error) {
      if (read === this.#reads) this.#entry.set({ kind: 'failed', error: failure(error) });
    }
  }
}
