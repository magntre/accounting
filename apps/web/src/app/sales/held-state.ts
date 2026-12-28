import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import type { HeldInvoices } from '../../../../../libs/api/src/routes.ts';
import { dismissInvoice, heldInvoices, leaveOutInvoice, releaseInvoice, type HeldInvoice } from './held-api.ts';
import { batchWords, decideProblem, noteProblem, reasonWords } from './held-texts.ts';

export type HeldList =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | ({ readonly kind: 'ready'; readonly more: 'idle' | 'reading' | ApiError; readonly invoices: readonly HeldInvoice[] } & Readonly<Omit<HeldInvoices, 'invoices'>>);

export type HeldStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'refused'; readonly words: string }
  | { readonly kind: 'done'; readonly words: string };

export type Decision = 'release' | 'dismiss' | 'leaveOut';

const idle: HeldStep = { kind: 'idle' };

const nameOf = ({ number }: HeldInvoice) => number || 'an invoice with no number';

type Days = Pick<HeldInvoices, 'openDay' | 'startDay'>;

const dayKinds: Record<string, keyof Days> = { PERIOD_CLOSED: 'openDay', BEFORE_OPENING_UNMATCHED: 'startDay' };

const takesDay = (reason: string) => Object.hasOwn(dayKinds, reason);

export const bookDay = ({ reason }: { readonly reason: string }, days: Days): string | null => (takesDay(reason) ? days[dayKinds[reason]!] : null);

export const unlike = (invoices: readonly HeldInvoice[]) => invoices.filter(({ alike }) => !alike.length);

export function byReason(invoices: readonly HeldInvoice[]): readonly { readonly reason: string; readonly invoices: readonly HeldInvoice[] }[] {
  const reasons = [...new Set(invoices.map(({ reason }) => reason))];
  return reasons.map((reason) => ({ reason, invoices: invoices.filter((each) => each.reason === reason) }));
}

const enteredFor = (customer: string | undefined) => (customer ? ` for ${customer}` : '');

const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

const sameCustomer = (entered: string | undefined, sent: string) => !entered || plain(entered) === plain(sent);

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
      this.#changeList((invoices) => [...invoices, ...page.invoices], {
        next: page.next,
        openDay: page.openDay ?? now.openDay,
        startDay: page.startDay ?? now.startDay,
        more: 'idle',
      });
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
    const request = this.#request(invoice, note);
    try {
      if (how === 'dismiss') {
        await dismissInvoice(this.#api, request);
        return this.#gone(invoice, `${named(invoice)} is dismissed. It is not booked.`);
      }
      if (how === 'leaveOut') {
        await leaveOutInvoice(this.#api, request);
        return this.#gone(invoice, `${named(invoice)} is left out of the books. It is not booked and nothing is owed on it.`);
      }
      const { outcome, reason, customer } = await releaseInvoice(this.#api, request);
      if (outcome === 'released') return this.#gone(invoice, `${named(invoice)} is booked.`);
      if (outcome === 'matched') return this.#gone(invoice, `${named(invoice)} is matched to the open invoice already entered${enteredFor(customer)}. No sale is booked again.`);
      if (outcome === 'stale') {
        return this.#step.set({ kind: 'refused', words: 'A newer version of this invoice has arrived since, so this one cannot be booked. Dismiss it.' });
      }
      const still = { ...invoice, reason: reason ?? invoice.reason };
      if (takesDay(still.reason)) {
        this.#chosen.set(null);
        await this.load();
        return this.#step.set({ kind: 'refused', words: `Still held. ${reasonWords(still.reason)} Press Decide again to see the day it is booked on.` });
      }
      this.#changeList((invoices) => invoices.map((each) => (each.invoiceId === still.invoiceId ? still : each)));
      this.#chosen.set(still);
      this.#step.set({ kind: 'refused', words: `Still held. ${reasonWords(still.reason)}` });
    } catch (error) {
      await this.#refused(invoice, failure(error));
    }
  }

  async bookAll(reason: string, written: string, dayWords: (day: string) => string): Promise<void> {
    const now = this.#list();
    if (now.kind !== 'ready' || this.#step().kind === 'sending') return;
    const note = written.trim();
    const missing = noteProblem(note);
    this.#chosen.set(null);
    if (missing) return this.#step.set({ kind: 'refused', words: missing });
    this.#step.set({ kind: 'sending' });
    const booked: string[] = [];
    const held: string[] = [];
    const gone: string[] = [];
    let stopped: string | null = null;
    const chosen = unlike(now.invoices.filter((each) => each.reason === reason));
    const day = bookDay({ reason }, now);
    const untried: string[] = [];
    const matched: string[] = [];
    for (const [at, invoice] of chosen.entries()) {
      const name = nameOf(invoice);
      try {
        const { outcome, customer } = await releaseInvoice(this.#api, this.#request(invoice, note));
        if (outcome === 'released') booked.push(name);
        else if (outcome === 'matched') matched.push(sameCustomer(customer, invoice.customer) ? name : `${name} (entered${enteredFor(customer)})`);
        else {
          held.push(name);
          continue;
        }
      } catch (error) {
        const failed = failure(error);
        if (failed.details.some(({ code }) => code === 'held_changed' || code === 'open_item_differs')) {
          held.push(name);
          continue;
        }
        if (!failed.details.some(({ code }) => code === 'not_held')) {
          stopped = `Stopped at ${name}. ${decideProblem(failed, invoice.number)}`;
          untried.push(...chosen.slice(at + 1).map(nameOf));
          break;
        }
        gone.push(name);
      }
      this.#changeList((invoices) => invoices.filter((each) => each.invoiceId !== invoice.invoiceId));
    }
    if (held.length || stopped) await this.load();
    const words = batchWords(booked, held, gone, day && dayWords(day), stopped, untried, matched);
    this.#step.set({ kind: held.length || stopped ? 'refused' : 'done', words });
  }

  #request({ invoiceId, content, reason }: HeldInvoice, note: string) {
    const now = this.#list();
    const bookOn = now.kind === 'ready' ? bookDay({ reason }, now) : null;
    return { invoice: invoiceId, content, note, ...(bookOn !== null && { bookOn }) };
  }

  async #refused(invoice: HeldInvoice, error: ApiError): Promise<void> {
    if (error.details.some(({ code }) => code === 'not_held')) return this.#gone(invoice, `${named(invoice)} is no longer held: it was already booked or dismissed.`);
    if (error.details.some(({ code }) => code === 'held_changed')) {
      await this.load();
      return this.#step.set({ kind: 'refused', words: `A newer version of ${invoice.number === '' ? 'the invoice' : `invoice ${invoice.number}`} is held now. Look at it again.` });
    }
    this.#step.set({ kind: 'refused', words: decideProblem(error, invoice.number) });
  }

  #gone(invoice: HeldInvoice, words: string): void {
    this.#changeList((invoices) => invoices.filter((each) => each.invoiceId !== invoice.invoiceId));
    this.#chosen.set(null);
    this.#step.set({ kind: 'done', words });
  }

  #changeList(change: (invoices: readonly HeldInvoice[]) => readonly HeldInvoice[], rest: Partial<Days> & { next?: string | null; more?: 'idle' | ApiError } = {}): void {
    const now = this.#list();
    if (now.kind === 'ready') this.#list.set({ ...now, ...rest, invoices: change(now.invoices) });
  }
}
