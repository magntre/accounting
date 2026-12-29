import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { menuFigures } from '../overview/figures-api.ts';
import { bankAccounts, bankLines, type BankAccount, type BankLine } from './bank-api.ts';

export interface Ready {
  readonly kind: 'ready';
  readonly accounts: readonly BankAccount[];
  readonly account: BankAccount | undefined;
  readonly lines: readonly BankLine[];
  readonly next: string | null;
  readonly open: number | null;
  readonly held: number | null;
  readonly older: 'idle' | 'loading' | ApiError;
  readonly newer: boolean;
  readonly asked: string;
  readonly lost: boolean;
  readonly elsewhere?: { readonly id: string; readonly label: string; readonly toCode: number };
}

export type LinesState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly error: ApiError } | Ready;

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export const codable = (line: BankLine) => line.coding === null && line.excluded === null && !line.held && !line.gone;

const less = (count: number | null) => (count === null ? null : count - 1);

export function nextToCode<Each>(lines: readonly Each[], from: number, codable: (line: Each) => boolean): number {
  const below = lines.findIndex((line, at) => at >= from && codable(line));
  return below < 0 ? lines.findLastIndex((line, at) => at < from && codable(line)) : below;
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

  readonly #asked: string | null;

  #holding: string | null;

  constructor(api: Api, onlyOpen = false, asked: string | null = null, holding: string | null = null) {
    this.#api = api;
    this.#asked = asked;
    this.#holding = holding;
    this.#onlyOpen.set(onlyOpen);
  }

  load(): Promise<void> {
    return this.#show(async () => {
      this.#accounts = await bankAccounts(this.#api);
      this.#chosen = this.#accounts.find(({ id }) => id === (this.#chosen?.id ?? this.#asked)) ?? this.#accounts[0];
    });
  }

  choose(id: string): Promise<void> {
    return this.#show(async () => {
      this.#chosen = this.#accounts.find((account) => account.id === id);
    });
  }

  showOnlyOpen(only: boolean): Promise<void> {
    this.#onlyOpen.set(only);
    return this.#accounts.length ? this.#show(async () => {}) : this.load();
  }

  find(account: string, line: string): Promise<void> {
    this.#onlyOpen.set(false);
    this.#holding = line;
    return this.#show(async () => {
      this.#chosen = this.#accounts.find(({ id }) => id === account);
    });
  }

  booked(id: string): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready') return Promise.resolve();
    if (!this.#onlyOpen()) {
      const lines = now.lines.map((line) => (line.id === id ? { ...line, coding: { state: 'pending' as const } } : line));
      this.#state.set({ ...now, lines });
      return Promise.resolve();
    }
    const lines = now.lines.filter((line) => line.id !== id);
    const counts = now.lines.some((line) => line.id === id && line.held) ? { held: less(now.held) } : { open: less(now.open) };
    this.#state.set({ ...now, ...counts, lines });
    if (lines.length) return Promise.resolve();
    return now.next !== null ? this.#show(async () => {}) : this.#lookElsewhere();
  }

  marked(id: string, excluded: string | null): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready') return Promise.resolve();
    if (excluded !== null && this.#onlyOpen()) return this.booked(id);
    const lines = now.lines.map((line) => (line.id === id ? { ...line, excluded } : line));
    this.#state.set({ ...now, lines });
    return Promise.resolve();
  }

  counted(id: string): void {
    const now = this.#state();
    if (now.kind !== 'ready') return;
    const lines = now.lines.map((line) => (line.id === id ? { ...line, held: false } : line));
    const open = now.open === null ? null : now.open + 1;
    this.#state.set({ ...now, lines, open, held: less(now.held) });
  }

  reopened(id: string): void {
    const now = this.#state();
    if (now.kind !== 'ready') return;
    const lines = now.lines.map((line) => (line.id === id ? { ...line, coding: null } : line));
    this.#state.set({ ...now, lines });
  }

  async older(): Promise<void> {
    const shown = this.#state();
    if (shown.kind !== 'ready' || !shown.account || shown.next === null || shown.older === 'loading') return;
    const turn = this.#turn;
    this.#state.set({ ...shown, older: 'loading' });
    try {
      const page = await bankLines(this.#api, shown.account, shown.next, this.#onlyOpen());
      const now = this.#state();
      if (turn === this.#turn && now.kind === 'ready') this.#state.set({ ...now, lines: [...now.lines, ...page.lines], next: page.next, older: 'idle' });
    } catch (error) {
      const now = this.#state();
      if (turn === this.#turn && now.kind === 'ready') this.#state.set({ ...now, older: failure(error) });
    }
  }

  async #lookElsewhere(): Promise<void> {
    const turn = this.#turn;
    if (!this.#onlyOpen() || !this.#chosen) return;
    let listed;
    try {
      listed = (await menuFigures(this.#api)).bankAccounts ?? [];
    } catch (error) {
      failure(error);
      return;
    }
    const others = listed.filter(({ id, toCode }) => toCode > 0 && id !== this.#chosen?.id && this.#accounts.some((account) => account.id === id));
    const most = others.sort((a, b) => b.toCode - a.toCode)[0];
    const now = this.#state();
    if (most && turn === this.#turn && now.kind === 'ready' && !now.lines.length) this.#state.set({ ...now, elsewhere: { id: most.id, label: most.label, toCode: most.toCode } });
  }

  async #first(account: BankAccount, holding: string | null) {
    try {
      const page = await bankLines(this.#api, account, null, this.#onlyOpen(), holding);
      return { page, lost: holding !== null && !page.lines.some((line) => line.id === holding) };
    } catch (error) {
      if (holding === null || failure(error).status !== 404) throw error;
      return { page: await bankLines(this.#api, account, null, this.#onlyOpen()), lost: true };
    }
  }

  async #show(choose: () => Promise<void>): Promise<void> {
    const turn = ++this.#turn;
    this.#state.set({ kind: 'loading' });
    try {
      await choose();
      const account = this.#chosen;
      const holding = this.#holding;
      const { page, lost } = account ? await this.#first(account, holding) : { page: { lines: [], next: null, open: null, held: null, newer: false }, lost: false };
      if (turn !== this.#turn) return;
      this.#holding = null;
      this.#state.set({ kind: 'ready', accounts: this.#accounts, account, ...page, asked: lost ? '' : (holding ?? ''), lost, older: 'idle' });
      if (!page.lines.length && page.next === null) await this.#lookElsewhere();
    } catch (error) {
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error: failure(error) });
    }
  }
}
