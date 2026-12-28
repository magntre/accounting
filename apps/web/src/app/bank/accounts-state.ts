import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { chart, failure, type Account } from '../books/books-api.ts';
import { readReportLines } from '../books/report-lines-api.ts';
import { accountViews, addAccount, balances, openingStands, readMapping, saveMapping, type BankAccountView, type BankBalance, type BankMapping, type NewBankAccountRequest } from './accounts-api.ts';

export type ListState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly accounts: readonly BankAccountView[]; readonly balances: readonly BankBalance[] | ApiError; readonly chart: readonly Account[] | null; readonly noStart: boolean };

export type FormState =
  | { readonly kind: 'closed' }
  | { readonly kind: 'add' }
  | { readonly kind: 'reading'; readonly id: string }
  | { readonly kind: 'columns'; readonly id: string; readonly mapping: BankMapping }
  | { readonly kind: 'unread'; readonly id: string; readonly error: ApiError };

export type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'invalid'; readonly problem: string }
  | { readonly kind: 'failed'; readonly doing: 'added' | 'saved'; readonly error: ApiError; readonly undated: boolean }
  | { readonly kind: 'done'; readonly words: string };

const orError = <Value>(read: Promise<Value>) => read.catch(failure);

export class AccountsStore {
  readonly #api: Api;
  #turn = 0;
  readonly #list = signal<ListState>({ kind: 'loading' });
  readonly #form = signal<FormState>({ kind: 'closed' });
  readonly #save = signal<SaveState>({ kind: 'idle' });
  readonly #general = signal<readonly string[]>([]);
  readonly general = this.#general.asReadonly();
  readonly list = this.#list.asReadonly();
  readonly form = this.#form.asReadonly();
  readonly save = this.#save.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    const turn = ++this.#turn;
    if (this.#list().kind !== 'ready') this.#list.set({ kind: 'loading' });
    try {
      const [accounts, held, read] = await Promise.all([accountViews(this.#api), orError(balances(this.#api)), orError(chart(this.#api))]);
      const noStart = !accounts.length && (await orError(openingStands(this.#api))) === false;
      if (turn === this.#turn) this.#list.set({ kind: 'ready', accounts, balances: held, chart: read instanceof ApiError ? null : read, noStart });
    } catch (error) {
      if (turn === this.#turn) this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }

  open(): Promise<void> {
    this.#save.set({ kind: 'idle' });
    this.#form.set({ kind: 'add' });
    return this.#readGeneral();
  }

  async #readGeneral(): Promise<void> {
    const read = await orError(readReportLines(this.#api));
    this.#general.set(read instanceof ApiError ? [] : read.accounts.filter(({ general }) => general).map(({ code }) => code));
  }

  close(): void {
    this.#save.set({ kind: 'idle' });
    this.#form.set({ kind: 'closed' });
  }

  async columns(id: string): Promise<void> {
    this.#save.set({ kind: 'idle' });
    const reading: FormState = { kind: 'reading', id };
    this.#form.set(reading);
    try {
      const mapping = await readMapping(this.#api, id);
      if (this.#form() === reading) this.#form.set({ kind: 'columns', id, mapping });
    } catch (error) {
      if (this.#form() === reading) this.#form.set({ kind: 'unread', id, error: failure(error) });
    }
  }

  invalid(problem: string): void {
    this.#save.set({ kind: 'invalid', problem });
  }

  add(account: NewBankAccountRequest): Promise<void> {
    const had = this.#list().kind === 'ready' ? new Set(this.#listed().map(({ id }) => id)) : undefined;
    const arrived = () => !!had && this.#listed().some(({ id, code, label }) => !had.has(id) && code === account.code && label === account.label);
    return this.#send('added', () => addAccount(this.#api, account), `Added ${account.label}.`, arrived, !account.firstDate);
  }

  change(id: string, mapping: BankMapping): Promise<void> {
    return this.#send('saved', () => saveMapping(this.#api, id, mapping), 'Saved the columns of its files.');
  }

  #listed(): readonly BankAccountView[] {
    const now = this.#list();
    return now.kind === 'ready' ? now.accounts : [];
  }

  async #send(doing: 'added' | 'saved', send: () => Promise<void>, words: string, arrived = () => false, undated = false): Promise<void> {
    if (this.#save().kind === 'sending') return;
    const form = this.#form();
    this.#save.set({ kind: 'sending' });
    try {
      await send();
      if (this.#form() === form) this.#form.set({ kind: 'closed' });
      this.#save.set({ kind: 'done', words });
    } catch (error) {
      this.#save.set({ kind: 'failed', doing, error: failure(error), undated });
    }
    await this.load();
    const save = this.#save();
    if (save.kind !== 'failed' || !unanswered(save.error) || !arrived()) return;
    if (this.#form() === form) this.#form.set({ kind: 'closed' });
    this.#save.set({ kind: 'done', words });
  }
}
