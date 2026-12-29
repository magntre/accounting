import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { askedAgain, boxNine, difference, emptyLine, copied, codesFor, proposed, request, totals, typedSide, type DraftLine, type Side } from './journal-draft.ts';
import { checkJournal, choices, journal, writeJournal, type Journal, type JournalChoices, type JournalPlan } from './journals-api.ts';
import { chooseDate, giveReason, problems, readAgain, writeAmounts } from './journals-texts.ts';

export type Draft = { readonly date: string; readonly reason: string; readonly lines: readonly DraftLine[] };

export type WriteStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'checked'; readonly plan: JournalPlan; readonly words?: string[] }
  | { readonly kind: 'locked' }
  | { readonly kind: 'failed'; readonly words: string[] };

export type Loaded = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly words: string[] } | { readonly kind: 'ready'; readonly choices: JournalChoices };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export function taxWords(rows: JournalPlan['tax'], codes: JournalChoices['taxCodes'], figure: (amount: string) => string): string[] {
  return rows.flatMap(({ row, code, tax }) => {
    const amount = BigInt(tax.amount);
    if (!amount) return [];
    if (code === boxNine) return [`Line ${row}: box 9 of the GST return for the period of this journal goes up by ${figure(tax.amount)}, so that much more GST is to pay. No other GST line is booked.`];
    const purchase = codes.some((each) => each.code === code && each.direction === 'purchase');
    const side = amount < 0n === purchase ? 'credit' : 'debit';
    return [`Line ${row}: GST of ${figure(String(amount < 0n ? -amount : amount))} is booked on its own line, as a ${side}.`];
  });
}

function keptCode(allowed: JournalChoices['taxCodes'], chosen: string): string {
  const [usual, ...others] = allowed;
  if (usual && others.every(({ code }) => code === boxNine)) return others.some(({ code }) => code === chosen) ? chosen : usual.code;
  return allowed.some(({ code }) => code === chosen) ? chosen : '';
}

export class WriteStore {
  readonly #api: Api;
  readonly #decimals: () => number;
  readonly #id: string;
  readonly #loaded = signal<Loaded>({ kind: 'loading' });
  readonly #draft = signal<Draft>({ date: '', reason: '', lines: [emptyLine(0), emptyLine(1)] });
  readonly #step = signal<WriteStep>({ kind: 'idle' });
  #keys = 2;
  #dated = '';
  #replaces: string | undefined;
  readonly loaded = this.#loaded.asReadonly();
  readonly draft = this.#draft.asReadonly();
  readonly step = this.#step.asReadonly();

  constructor(api: Api, decimals: () => number, id: string = crypto.randomUUID()) {
    this.#api = api;
    this.#decimals = decimals;
    this.#id = id;
  }

  async load(today: string, from?: string): Promise<void> {
    this.#loaded.set({ kind: 'loading' });
    try {
      const source = from ? await journal(this.#api, from) : undefined;
      this.#replaces = source?.journal.state === 'refused' ? from : undefined;
      const date = this.#replaces ? '' : today;
      const found = await choices(this.#api, date);
      if (source) {
        const lines = copied(source.written, this.#decimals());
        this.#keys = lines.length;
        this.#draft.set({ date, reason: source.journal.reason, lines });
      } else {
        this.#draft.update((draft) => ({ ...draft, date }));
      }
      this.#dated = date;
      this.#loaded.set({ kind: 'ready', choices: found });
    } catch (error) {
      this.#loaded.set({ kind: 'failed', words: problems(failure(error), 'read') });
    }
  }

  async date(date: string): Promise<void> {
    this.#change((draft) => ({ ...draft, date }));
    if (date) await this.#choose(date);
  }

  async #choose(date: string): Promise<void> {
    try {
      const found = await choices(this.#api, date);
      if (this.#draft().date !== date) return;
      this.#dated = date;
      this.#loaded.set({ kind: 'ready', choices: found });
    } catch (error) {
      const refused = failure(error);
      if (this.#draft().date !== date) return;
      this.#step.set({ kind: 'failed', words: problems(refused, 'read') });
    }
  }

  reason(reason: string): void {
    this.#change((draft) => ({ ...draft, reason }));
  }

  account(key: number, account: string): void {
    const now = this.#loaded();
    if (now.kind !== 'ready') return;
    this.#lines((lines) => {
      const changed = lines.map((line) => {
        if (line.key !== key) return line;
        const tax = keptCode(codesFor(now.choices, account), line.tax);
        return tax === line.tax ? { ...line, account } : { ...line, account, tax, reason: '', supplyInfo: '' };
      });
      return proposed(changed, key, this.#decimals());
    });
  }

  change(key: number, patch: Partial<Pick<DraftLine, 'tax' | 'reason' | 'supplyInfo'>>): void {
    this.#lines((lines) => lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  amount(key: number, side: Side, text: string): void {
    this.#lines((lines) => lines.map((line) => (line.key === key ? typedSide(line, side, text) : line)));
  }

  add(): number {
    const key = this.#keys++;
    this.#lines((lines) => proposed([...lines, emptyLine(key)], key, this.#decimals()));
    return key;
  }

  remove(key: number): void {
    this.#lines((lines) => lines.filter((line) => line.key !== key));
  }

  totals() {
    return totals(this.#draft().lines, this.#decimals());
  }

  short(): string {
    return difference(this.#draft().lines, this.#decimals());
  }

  balanced(): boolean {
    return this.totals().debit > 0n && !this.short();
  }

  async send(): Promise<Journal | undefined> {
    const now = this.#loaded();
    const step = this.#step();
    if (now.kind !== 'ready' || step.kind === 'sending') return undefined;
    const { date, reason, lines } = this.#draft();
    if (!date) {
      this.#step.set({ kind: 'failed', words: [chooseDate] });
      return undefined;
    }
    if (!reason.trim()) {
      this.#step.set({ kind: 'failed', words: [giveReason] });
      return undefined;
    }
    if (!this.balanced()) {
      if (!this.short()) this.#step.set({ kind: 'failed', words: [writeAmounts] });
      return undefined;
    }
    if (date !== this.#dated) {
      await this.#choose(date);
      if (this.#dated === date) this.#step.set({ kind: 'failed', words: [readAgain] });
      return undefined;
    }
    const body = request(this.#id, date, reason, lines, now.choices.registered, this.#decimals());
    const checked = step.kind === 'checked' ? step.plan : undefined;
    this.#step.set({ kind: 'sending' });
    try {
      if (checked) return await writeJournal(this.#api, body, checked.moved?.bookedOn, this.#replaces);
      this.#step.set({ kind: 'checked', plan: await checkJournal(this.#api, body, this.#replaces) });
    } catch (error) {
      const refused = failure(error);
      const words = problems(refused, checked ? 'write' : 'read');
      if (refused.code === 'locked') this.#step.set({ kind: 'locked' });
      else if (checked && refused.retryable) this.#step.set({ kind: 'checked', plan: checked, words });
      else this.#step.set({ kind: 'failed', words });
    }
    return undefined;
  }

  #lines(change: (lines: readonly DraftLine[]) => readonly DraftLine[]): void {
    this.#change((draft) => ({ ...draft, lines: askedAgain(draft.lines, change(draft.lines)) }));
  }

  #change(change: (draft: Draft) => Draft): void {
    if (this.#step().kind === 'sending') return;
    this.#draft.update(change);
    this.#step.set({ kind: 'idle' });
  }
}
