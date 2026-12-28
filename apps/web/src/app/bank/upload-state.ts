import { signal } from '@angular/core';
import { unanswered, type Api, type ApiError } from '../api.ts';
import { failure, readFile } from '../books/books-api.ts';
import { readMapping } from './accounts-api.ts';
import { bankAccounts, type BankAccount } from './bank-api.ts';
import { bankUpload, type BankUpload } from './upload-api.ts';

export type AccountsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly accounts: readonly BankAccount[]; readonly account: BankAccount | undefined };

type Checked = { readonly file: Blob; readonly result: BankUpload; readonly add: ReadonlySet<number>; readonly changed: boolean };

export type UploadState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | ({ readonly kind: 'checked' } & Checked)
  | ({ readonly kind: 'taking' } & Checked)
  | { readonly kind: 'arrived' }
  | { readonly kind: 'taken'; readonly result: BankUpload; readonly shown: readonly number[] }
  | { readonly kind: 'failed'; readonly step: 'check' | 'take'; readonly error: ApiError; readonly headings?: readonly string[] };

const takenRows = ({ lines }: BankUpload, add: ReadonlySet<number>) => lines.filter((line) => line.verdict === 'new' || add.has(line.row)).map((line) => line.row);

export const taking = (result: BankUpload, add: ReadonlySet<number>) => takenRows(result, add).length;

function arrived({ result, add }: Checked, again: BankUpload): boolean {
  const taken = new Set(takenRows(result, add));
  const unseen = result.lines.filter((line) => taken.has(line.row) && line.verdict !== 'stored').map((line) => line.row);
  const stored = new Set(again.lines.filter((line) => line.verdict === 'stored').map((line) => line.row));
  return unseen.length > 0 && unseen.every((row) => stored.has(row));
}

export class UploadStore {
  readonly #api: Api;
  readonly #accounts = signal<AccountsState>({ kind: 'loading' });
  readonly #upload = signal<UploadState>({ kind: 'idle' });
  readonly accounts = this.#accounts.asReadonly();
  readonly upload = this.#upload.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#accounts.set({ kind: 'loading' });
    try {
      const accounts = await bankAccounts(this.#api);
      this.#accounts.set({ kind: 'ready', accounts, account: accounts[0] });
    } catch (error) {
      this.#accounts.set({ kind: 'failed', error: failure(error) });
    }
  }

  choose(id: string): void {
    const now = this.#accounts();
    if (now.kind !== 'ready') return;
    this.#accounts.set({ ...now, account: now.accounts.find((account) => account.id === id) });
    this.forget();
  }

  forget(): void {
    this.#turn++;
    this.#upload.set({ kind: 'idle' });
  }

  tick(row: number, ticked: boolean): void {
    const now = this.#upload();
    if (now.kind !== 'checked') return;
    const add = new Set(now.add);
    if (ticked) add.add(row);
    else add.delete(row);
    this.#upload.set({ ...now, add });
  }

  async check(chosen: Blob): Promise<void> {
    const account = this.#account();
    if (!account) return;
    const turn = ++this.#turn;
    this.#upload.set({ kind: 'checking' });
    try {
      const file = await readFile(chosen);
      const result = await bankUpload(this.#api, account, file, [], true);
      if (turn === this.#turn) this.#upload.set({ kind: 'checked', file, result, add: new Set(), changed: false });
    } catch (error) {
      if (turn !== this.#turn) return;
      const failed = failure(error);
      const headings = failed.details.some(({ code }) => code === 'bad_header') ? await this.#headings(account) : undefined;
      if (turn === this.#turn) this.#upload.set({ kind: 'failed', step: 'check', error: failed, ...(headings && { headings }) });
    }
  }

  async take(): Promise<void> {
    const account = this.#account();
    const checked = this.#upload();
    if (!account || checked.kind !== 'checked') return;
    const turn = ++this.#turn;
    this.#upload.set({ ...checked, kind: 'taking' });
    const add = [...checked.add].toSorted((a, b) => a - b);
    let step: 'check' | 'take' = 'check';
    try {
      const now = await bankUpload(this.#api, account, checked.file, add, true);
      if (turn !== this.#turn) return;
      const shown = takenRows(checked.result, checked.add);
      if (now.lines.filter((line) => line.chosen).map((line) => line.row).join() !== shown.join()) {
        this.#upload.set({ kind: 'checked', file: checked.file, result: now, add: new Set(), changed: true });
        return;
      }
      step = 'take';
      const result = await bankUpload(this.#api, account, checked.file, add, false);
      if (turn === this.#turn) this.#upload.set({ kind: 'taken', result, shown });
    } catch (error) {
      if (turn !== this.#turn) return;
      const failed = failure(error);
      this.#upload.set({ kind: 'failed', step, error: failed });
      if (step !== 'take' || !unanswered(failed)) return;
      const again = await bankUpload(this.#api, account, checked.file, [], true).catch(() => undefined);
      if (turn === this.#turn && again && arrived(checked, again)) this.#upload.set({ kind: 'arrived' });
    }
  }

  async #headings(account: BankAccount): Promise<readonly string[] | undefined> {
    const mapping = await readMapping(this.#api, account.id).catch(() => undefined);
    if (!mapping) return undefined;
    const { date, amount, description } = mapping;
    return [...new Set([date.column, ...(typeof amount === 'string' ? [amount] : [amount.in, amount.out]), ...description])];
  }

  #account(): BankAccount | undefined {
    const now = this.#accounts();
    return now.kind === 'ready' ? now.account : undefined;
  }
}
