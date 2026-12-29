import { signal } from '@angular/core';
import type { Api, ApiError } from '../api.ts';
import { failure } from './books-api.ts';
import { readReportLines, saveReportLine, type ReportLineAccounts } from './report-lines-api.ts';

type Held = ReportLineAccounts['accounts'][number];

export type ReportLinesState = { readonly kind: 'loading' | 'failed' } | ({ readonly kind: 'ready' } & ReportLineAccounts);

export type LineSave =
  | { readonly kind: 'idle' | 'saving' }
  | { readonly kind: 'saved'; readonly count: number }
  | { readonly kind: 'failed'; readonly code: string; readonly error: ApiError };

export const without = (account: Held) => !account.chosen && !account.given;

export const unsettled = (account: Held) => without(account) || account.fromName;

export const stored = (account: Held) => (account.chosen ? account.line : '');

export const offered = (account: Held) =>
  account.fromName ? { verb: 'Keep it', line: account.line } : !without(account) ? null : account.suggested ? { verb: 'Use', line: account.suggested } : { verb: 'Keep', line: account.line };

export class ReportLinesStore {
  readonly #api: Api;
  readonly #shown = signal<ReportLinesState>({ kind: 'loading' });
  readonly #picks = signal<ReadonlyMap<string, string>>(new Map());
  readonly #save = signal<LineSave>({ kind: 'idle' });
  readonly shown = this.#shown.asReadonly();
  readonly picks = this.#picks.asReadonly();
  readonly saving = this.#save.asReadonly();
  #first: ReadonlySet<string> | undefined;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#shown.set({ kind: 'loading' });
    await this.#read();
  }

  pick(code: string, line: string): void {
    const now = this.#shown();
    if (now.kind !== 'ready' || this.#save().kind === 'saving') return;
    const account = now.accounts.find((each) => each.code === code);
    if (!account) return;
    const picks = new Map(this.#picks());
    if (line === stored(account) && !account.fromName) picks.delete(code);
    else picks.set(code, line);
    this.#picks.set(picks);
    this.#save.set({ kind: 'idle' });
  }

  async save(): Promise<void> {
    const now = this.#shown();
    if (now.kind !== 'ready' || this.#save().kind === 'saving' || !this.#picks().size) return;
    const wanted = now.accounts.flatMap(({ code }) => {
      const line = this.#picks().get(code);
      return line === undefined ? [] : [{ code, line }];
    });
    this.#save.set({ kind: 'saving' });
    let sent = 0;
    let refused: ApiError | undefined;
    try {
      for (const { code, line } of wanted) {
        await saveReportLine(this.#api, code, line || null);
        sent++;
      }
    } catch (error) {
      refused = failure(error);
    }
    await this.#read();
    const held = this.#shown();
    const books = new Map(held.kind === 'ready' ? held.accounts.map((account) => [account.code, account.fromName ? undefined : stored(account)]) : []);
    const left = wanted.slice(sent).filter(({ code, line }) => books.get(code) !== line);
    this.#picks.set(new Map(left.map(({ code, line }) => [code, line])));
    this.#save.set(refused && left.length ? { kind: 'failed', code: wanted[sent].code, error: refused } : { kind: 'saved', count: wanted.length });
  }

  async #read(): Promise<void> {
    try {
      const read = await readReportLines(this.#api);
      const first = (this.#first ??= new Set(read.accounts.filter(unsettled).map(({ code }) => code)));
      const accounts = read.accounts.toSorted((one, other) => Number(first.has(other.code)) - Number(first.has(one.code)));
      this.#shown.set({ kind: 'ready', lines: read.lines, banked: read.banked, accounts });
    } catch (error) {
      failure(error);
      this.#shown.set({ kind: 'failed' });
    }
  }
}
