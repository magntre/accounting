import type { Corrected } from '../../../../../libs/api/src/routes.ts';
import { signal } from '@angular/core';
import { unanswered, type Api, type ApiError } from '../api.ts';
import { bookOpening, chart, checkOpening, failure, readFile, readOpening, settleOpeningGst, takeBackOpeningGst, type Account, type OpeningEntry, type OpeningGstMoved, type OpeningGstView, type OpeningPlan } from './books-api.ts';
import type { GstSource } from '../../../../../libs/api/src/routes.ts';
import { mayEnter } from './opening-texts.ts';

export type EntryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly entry: OpeningEntry | null; readonly sends: boolean; readonly names: ReadonlyMap<string, string>; readonly accounts: readonly Account[]; readonly gst: OpeningGstView | null; readonly moved: OpeningGstMoved | null; readonly corrected: readonly Corrected[] };

export type BookingState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'checked'; readonly file: Blob; readonly plan: OpeningPlan }
  | { readonly kind: 'booking' }
  | { readonly kind: 'booked' }
  | { readonly kind: 'failed'; readonly step: 'check' | 'book'; readonly error: ApiError };

const said = ({ date, lines }: Pick<OpeningPlan, 'date' | 'lines'>) =>
  [date, ...lines.map(({ code, side, amount, home }) => [code, side, amount.amount, amount.currency, home?.amount].join(' ')).sort()].join();

export type SettleState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' | 'done'; readonly back: boolean }
  | { readonly kind: 'failed'; readonly back: boolean; readonly error: ApiError };

export class OpeningStore {
  readonly #api: Api;
  readonly #entry = signal<EntryState>({ kind: 'loading' });
  readonly #booking = signal<BookingState>({ kind: 'idle' });
  readonly entry = this.#entry.asReadonly();
  readonly booking = this.#booking.asReadonly();
  readonly #settling = signal<SettleState>({ kind: 'idle' });
  readonly settling = this.#settling.asReadonly();
  #sent: OpeningPlan | null = null;
  #turn = 0;
  #reads = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#entry.set({ kind: 'loading' });
    await this.#read();
  }

  refresh(): Promise<void> {
    return this.#read();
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
    this.#sent = checked.plan;
    try {
      await bookOpening(this.#api, checked.file, checked.plan);
      if (turn === this.#turn) this.#booking.set({ kind: 'booked' });
    } catch (error) {
      if (turn === this.#turn) this.#booking.set({ kind: 'failed', step: 'book', error: failure(error) });
    }
    await this.#read();
  }

  settle(difference: string, from: GstSource): Promise<void> {
    return this.#move(false, () => settleOpeningGst(this.#api, difference, from));
  }

  takeBack(key: string): Promise<void> {
    return this.#move(true, () => takeBackOpeningGst(this.#api, key));
  }

  async #move(back: boolean, send: () => Promise<void>): Promise<void> {
    if (this.#settling().kind === 'sending') return;
    this.#settling.set({ kind: 'sending', back });
    const outcome = await send().then(
      (): SettleState => ({ kind: 'done', back }),
      (error): SettleState => ({ kind: 'failed', back, error: failure(error) }),
    );
    await this.#read();
    this.#settling.set(outcome);
    this.#settled();
  }

  #settled(): void {
    const read = this.#entry();
    if (read.kind !== 'ready') return;
    const booking = this.#booking();
    if (booking.kind === 'failed' && booking.step === 'book' && unanswered(booking.error) && this.#holdsSent(read.entry)) this.#booking.set({ kind: 'booked' });
    const settling = this.#settling();
    if (settling.kind === 'failed' && !settling.back && unanswered(settling.error) && !read.gst) this.#settling.set({ kind: 'done', back: false });
  }

  #holdsSent(entry: OpeningEntry | null): boolean {
    return !!entry && !mayEnter(entry) && !!this.#sent && said(entry) === said(this.#sent);
  }

  async #read(): Promise<void> {
    const read = ++this.#reads;
    try {
      const [{ opening: entry, sends, gst = null, moved = null, corrected = [] }, accounts] = await Promise.all([readOpening(this.#api), chart(this.#api)]);
      if (read !== this.#reads) return;
      this.#entry.set({ kind: 'ready', entry, sends, gst, moved, corrected, accounts, names: new Map(accounts.map(({ code, name }) => [code, name])) });
      this.#settled();
    } catch (error) {
      if (read === this.#reads) this.#entry.set({ kind: 'failed', error: failure(error) });
    }
  }
}
