import { signal } from '@angular/core';
import { unanswered, type Api, type ApiError } from '../api.ts';
import { failure } from './books-api.ts';
import { readPayAccounts, savePayAccount, type PayrollAccounts, type PayrollRole } from './pay-accounts-api.ts';

export type PayAccountsState = { readonly kind: 'loading' | 'failed' } | ({ readonly kind: 'ready' } & PayrollAccounts);

export type PayAccountSave =
  | { readonly kind: 'idle' }
  | { readonly kind: 'unchosen' | 'saving' | 'saved'; readonly role: PayrollRole }
  | { readonly kind: 'failed'; readonly role: PayrollRole; readonly error: ApiError };

export class PayAccountsStore {
  readonly #api: Api;
  readonly #shown = signal<PayAccountsState>({ kind: 'loading' });
  readonly #save = signal<PayAccountSave>({ kind: 'idle' });
  readonly shown = this.#shown.asReadonly();
  readonly saving = this.#save.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#shown.set({ kind: 'loading' });
    await this.#read();
  }

  chosen(): void {
    if (this.#save().kind === 'unchosen') this.#save.set({ kind: 'idle' });
  }

  async save(role: PayrollRole, code: string | null): Promise<boolean> {
    if (this.#save().kind === 'saving') return false;
    if (!code) {
      this.#save.set({ kind: 'unchosen', role });
      return false;
    }
    this.#save.set({ kind: 'saving', role });
    let outcome: PayAccountSave = { kind: 'saved', role };
    try {
      await savePayAccount(this.#api, role, code);
    } catch (error) {
      outcome = { kind: 'failed', role, error: failure(error) };
    }
    await this.#read();
    const now = this.#shown();
    const held = now.kind === 'ready' && now.accounts.some((each) => each.role === role && each.code === code);
    if (outcome.kind === 'failed' && unanswered(outcome.error) && held) outcome = { kind: 'saved', role };
    this.#save.set(outcome);
    return outcome.kind === 'saved';
  }

  async #read(): Promise<void> {
    try {
      this.#shown.set({ kind: 'ready', ...(await readPayAccounts(this.#api)) });
    } catch (error) {
      failure(error);
      this.#shown.set({ kind: 'failed' });
    }
  }
}
