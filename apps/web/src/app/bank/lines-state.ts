import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { bankAccounts, bankLines, type BankAccount, type BankLine } from './bank-api.ts';

export interface Ready {
  readonly kind: 'ready';
  readonly accounts: readonly BankAccount[];
  readonly account: BankAccount | undefined;
  readonly lines: readonly BankLine[];
  readonly next: string | null;
  readonly open: number | null;
  readonly older: 'idle' | 'loading' | ApiError;
}

export type LinesState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly error: ApiError } | Ready;

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class LinesStore {
  readonly #api: Api;
  readonly #state = signal<LinesState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #accounts: readonly BankAccount[] = [];
  #chosen: BankAccount | undefined;
  #turn = 0;
  readonly #onlyOpen = signal(false);
  readonly onlyOpen = this.#onlyOpen.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  load(): Promise<void> {
    return this.#show(async () => {
      this.#accounts = await bankAccounts(this.#api);
      this.#chosen = this.#accounts.find(({ id }) => id === this.#chosen?.id) ?? this.#accounts[0];
    });
  }

  choose(id: string): Promise<void> {
    return this.#show(async () => {
      this.#chosen = this.#accounts.find((account) => account.id === id);
    });
  }

  showOnlyOpen(only: boolean): Promise<void> {
    this.#onlyOpen.set(only);
    return this.#show(async () => {});
  }

  async older(): Promise<void> {
    const shown = this.#state();
    if (shown.kind !== 'ready' || !shown.account || shown.next === null || shown.older === 'loading') return;
    const turn = this.#turn;
    this.#state.set({ ...shown, older: 'loading' });
    try {
      const page = await bankLines(this.#api, shown.account, shown.next, this.#onlyOpen());
      if (turn === this.#turn) this.#state.set({ ...shown, lines: [...shown.lines, ...page.lines], next: page.next, older: 'idle' });
    } catch (error) {
      if (turn === this.#turn) this.#state.set({ ...shown, older: failure(error) });
    }
  }

  async #show(choose: () => Promise<void>): Promise<void> {
    const turn = ++this.#turn;
    this.#state.set({ kind: 'loading' });
    try {
      await choose();
      const account = this.#chosen;
      const page = account ? await bankLines(this.#api, account, null, this.#onlyOpen()) : { lines: [], next: null, open: null };
      if (turn === this.#turn) this.#state.set({ kind: 'ready', accounts: this.#accounts, account, ...page, older: 'idle' });
    } catch (error) {
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error: failure(error) });
    }
  }
}
