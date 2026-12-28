import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { addRate, ratesPage, type NewRate, type RateView } from './rates-api.ts';
import { added, bigChange, notAdded, unwritten } from './rates-texts.ts';

export type ShownRates =
  | { readonly kind: 'loading' | 'failed' }
  | { readonly kind: 'ready'; readonly rates: readonly RateView[]; readonly next: string | null };

const plain = (rate: string) => (rate.includes('.') ? rate.replace(/0+$/, '').replace(/\.$/, '') : rate);

export class RatesStore {
  readonly #api: Api;
  readonly #currency = signal('');
  readonly #shown = signal<ShownRates>({ kind: 'loading' });
  readonly #busy = signal(false);
  readonly #said = signal('');
  readonly #problem = signal('');
  readonly #anyway = signal<NewRate | null>(null);
  readonly #olderFailed = signal(false);
  #loads = 0;
  readonly currency = this.#currency.asReadonly();
  readonly shown = this.#shown.asReadonly();
  readonly busy = this.#busy.asReadonly();
  readonly said = this.#said.asReadonly();
  readonly problem = this.#problem.asReadonly();
  readonly anyway = this.#anyway.asReadonly();
  readonly olderFailed = this.#olderFailed.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async choose(currency: string): Promise<void> {
    this.#currency.set(currency);
    this.#said.set('');
    this.forget();
    await this.load();
  }

  async load(): Promise<void> {
    this.#shown.set({ kind: 'loading' });
    await this.#read(null);
  }

  async older(): Promise<void> {
    const now = this.#shown();
    if (now.kind === 'ready' && now.next) await this.#read(now.next);
  }

  forget(): void {
    this.#problem.set('');
    this.#anyway.set(null);
  }

  async add(entry: NewRate, confirmed = false): Promise<boolean> {
    if (this.busy()) return false;
    this.#said.set('');
    this.forget();
    const missing = unwritten(entry);
    if (missing) {
      this.#problem.set(missing);
      return false;
    }
    this.#busy.set(true);
    const corrects = this.#has(entry);
    const lacked = this.#shown().kind === 'ready' && !this.#holds(entry);
    try {
      const done = await addRate(this.#api, entry, confirmed);
      this.#said.set(added(done));
      await this.load();
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (unanswered(error)) await this.load();
      if (unanswered(error) && lacked && this.#holds(entry)) {
        this.#said.set(added({ added: 1, corrected: Number(corrects) }));
        return true;
      }
      this.#problem.set(notAdded(error));
      this.#anyway.set(bigChange(error) ? entry : null);
      return false;
    } finally {
      this.#busy.set(false);
    }
  }

  #has({ date, quote }: NewRate): boolean {
    const now = this.#shown();
    return now.kind === 'ready' && now.rates.some((each) => each.date === date && each.quote === quote);
  }

  #holds({ date, quote, rate }: NewRate): boolean {
    const now = this.#shown();
    return now.kind === 'ready' && now.rates.some((each) => each.date === date && each.quote === quote && plain(each.rate) === plain(rate));
  }

  async #read(before: string | null): Promise<void> {
    const load = ++this.#loads;
    const now = this.#shown();
    this.#olderFailed.set(false);
    try {
      const page = await ratesPage(this.#api, this.currency(), before);
      const earlier = before && now.kind === 'ready' ? now.rates : [];
      if (load === this.#loads) this.#shown.set({ kind: 'ready', rates: [...earlier, ...page.rates], next: page.next });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (load !== this.#loads) return;
      if (before) this.#olderFailed.set(true);
      else this.#shown.set({ kind: 'failed' });
    }
  }
}
