import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import type { AccountUsed } from '../../../../../libs/api/src/routes.ts';
import { chart, failure, importChart, readFile, useAccount, type Account, type Imported } from './books-api.ts';
import { changes } from './chart-texts.ts';

export type ListState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly error: ApiError } | { readonly kind: 'ready'; readonly accounts: readonly Account[] };

export type ImportState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'checked'; readonly file: Blob; readonly result: Imported }
  | { readonly kind: 'importing' }
  | { readonly kind: 'imported'; readonly result: Imported }
  | { readonly kind: 'failed'; readonly step: 'check' | 'import'; readonly error: ApiError };

export type UseState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working'; readonly code: string }
  | { readonly kind: 'asking'; readonly code: string; readonly balances: AccountUsed['balances'] }
  | { readonly kind: 'failed'; readonly code: string; readonly error: ApiError };

export class ChartStore {
  readonly #api: Api;
  readonly #list = signal<ListState>({ kind: 'loading' });
  readonly #import = signal<ImportState>({ kind: 'idle' });
  readonly list = this.#list.asReadonly();
  readonly importing = this.#import.asReadonly();
  readonly #use = signal<UseState>({ kind: 'idle' });
  readonly using = this.#use.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#list.set({ kind: 'loading' });
    await this.#read();
  }

  refresh(): Promise<void> {
    return this.#read();
  }

  forget(): void {
    this.#turn++;
    this.#import.set({ kind: 'idle' });
  }

  async askStop(code: string): Promise<void> {
    await this.#change(code, async () => {
      const { balances } = await useAccount(this.#api, code, false, true);
      this.#use.set({ kind: 'asking', code, balances });
    });
  }

  async setInUse(code: string, inUse: boolean): Promise<void> {
    await this.#change(code, async () => {
      await useAccount(this.#api, code, inUse);
      await this.#read();
      this.#use.set({ kind: 'idle' });
    });
  }

  keep(): void {
    this.#use.set({ kind: 'idle' });
  }

  async #change(code: string, work: () => Promise<void>): Promise<void> {
    if (this.#use().kind === 'working') return;
    this.#use.set({ kind: 'working', code });
    try {
      await work();
    } catch (error) {
      this.#use.set({ kind: 'failed', code, error: failure(error) });
    }
  }

  async check(chosen: Blob): Promise<void> {
    const turn = ++this.#turn;
    this.#import.set({ kind: 'checking' });
    try {
      const file = await readFile(chosen);
      const result = await importChart(this.#api, file, true);
      if (turn === this.#turn) this.#import.set({ kind: 'checked', file, result });
    } catch (error) {
      if (turn === this.#turn) this.#import.set({ kind: 'failed', step: 'check', error: failure(error) });
    }
  }

  async confirm(): Promise<void> {
    const checked = this.#import();
    if (checked.kind !== 'checked') return;
    const turn = ++this.#turn;
    this.#import.set({ kind: 'importing' });
    try {
      const result = await importChart(this.#api, checked.file, false);
      if (turn === this.#turn) this.#import.set({ kind: 'imported', result });
    } catch (error) {
      if (turn === this.#turn) this.#import.set({ kind: 'failed', step: 'import', error: failure(error) });
    }
    await this.#read();
    const now = this.#import();
    if (turn !== this.#turn || now.kind !== 'failed' || !unanswered(now.error)) return;
    const again = await importChart(this.#api, checked.file, true).catch(() => undefined);
    if (turn === this.#turn && again && !changes(again)) this.#import.set({ kind: 'imported', result: checked.result });
  }

  async #read(): Promise<void> {
    try {
      this.#list.set({ kind: 'ready', accounts: await chart(this.#api) });
    } catch (error) {
      this.#list.set({ kind: 'failed', error: failure(error) });
    }
  }
}
