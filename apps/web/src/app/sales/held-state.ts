import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { dismissInvoice, heldInvoices, releaseInvoice, type HeldInvoice } from './held-api.ts';
import { decideProblem, noteProblem, reasonWords } from './held-texts.ts';

export type HeldList =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly invoices: readonly HeldInvoice[]; readonly next: string | null; readonly more: 'idle' | 'reading' | ApiError };

export type HeldStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'refused'; readonly words: string }
  | { readonly kind: 'done'; readonly words: string };

export type Decision = 'release' | 'dismiss';

const idle: HeldStep = { kind: 'idle' };

const named = ({ number }: HeldInvoice) => (number === '' ? 'The invoice' : `Invoice ${number}`);

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class HeldInvoicesStore {
  readonly #api: Api;
  readonly #list = signal<HeldList>({ kind: 'loading' });
  readonly #chosen = signal<HeldInvoice | null>(null);
  readonly #step = signal<HeldStep>(idle);
  #loads = 0;
  readonly list = this.#list.asReadonly();
  readonly chosen = this.#chosen.asReadonly();
  readonly step = this.#step.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#loads += 1;
    this.#chosen.set(null);
    this.#list.set({ kind: 'loading' });
    try {
      this.#list.set({ kind: 'ready', ...(await heldInvoices(this.#api, null)), more: 'idle' });
    } catch (error) {
      this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }

  async more(): Promise<void> {
    const now = this.#list();
    if (now.kind !== 'ready' || now.next === null || now.more === 'reading') return;
    this.#list.set({ ...now, more: 'reading' });
    const loads = this.#loads;
    try {
      const page = await heldInvoices(this.#api, now.next);
      if (loads !== this.#loads) return;
      this.#changeList((invoices) => [...invoices, ...page.invoices], { next: page.next, more: 'idle' });
    } catch (error) {
      if (loads === this.#loads) this.#changeList((invoices) => invoices, { more: failure(error) });
    }
  }

  choose(invoice: HeldInvoice | null): void {
    if (this.#step().kind === 'sending') return;
    this.#step.set(idle);
    this.#chosen.set(invoice);
  }

  async decide(how: Decision, written: string): Promise<void> {
    const invoice = this.#chosen();
    if (!invoice || this.#step().kind === 'sending') return;
    const note = written.trim();
    const missing = noteProblem(note);
    if (missing) return this.#step.set({ kind: 'refused', words: missing });
    this.#step.set({ kind: 'sending' });
    const request = { invoice: invoice.invoiceId, content: invoice.content, note };
    try {
      if (how === 'dismiss') {
        await dismissInvoice(this.#api, request);
        return this.#gone(invoice, `${named(invoice)} is dismissed. It is not booked.`);
      }
      const { outcome, reason } = await releaseInvoice(this.#api, request);
      if (outcome === 'released') return this.#gone(invoice, `${named(invoice)} is taken into the books.`);
      if (outcome === 'stale') {
        return this.#step.set({ kind: 'refused', words: 'A newer version of this invoice has arrived since, so this one cannot be booked. Dismiss it.' });
      }
      const still = { ...invoice, reason: reason ?? invoice.reason };
      this.#changeList((invoices) => invoices.map((each) => (each.invoiceId === still.invoiceId ? still : each)));
      this.#chosen.set(still);
      this.#step.set({ kind: 'refused', words: `Still held. ${reasonWords(still.reason)}` });
    } catch (error) {
      await this.#refused(invoice, failure(error));
    }
  }

  async #refused(invoice: HeldInvoice, error: ApiError): Promise<void> {
    if (error.details.some(({ code }) => code === 'not_held')) return this.#gone(invoice, `${named(invoice)} is no longer held: it was already taken into the books or dismissed.`);
    if (error.details.some(({ code }) => code === 'held_changed')) {
      await this.load();
      return this.#step.set({ kind: 'refused', words: `A newer version of ${invoice.number === '' ? 'the invoice' : `invoice ${invoice.number}`} is held now. Look at it again.` });
    }
    this.#step.set({ kind: 'refused', words: decideProblem(error) });
  }

  #gone(invoice: HeldInvoice, words: string): void {
    this.#changeList((invoices) => invoices.filter((each) => each.invoiceId !== invoice.invoiceId));
    this.#chosen.set(null);
    this.#step.set({ kind: 'done', words });
  }

  #changeList(change: (invoices: readonly HeldInvoice[]) => readonly HeldInvoice[], rest: { next?: string | null; more?: 'idle' | ApiError } = {}): void {
    const now = this.#list();
    if (now.kind === 'ready') this.#list.set({ ...now, ...rest, invoices: change(now.invoices) });
  }
}
