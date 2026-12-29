import { signal } from '@angular/core';
import { routes, type BalanceDateChoice, type BalanceDatePlan } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { Api, ApiError } from '../api.ts';
import { failure } from '../books/books-api.ts';

export const balanceDays = [
  '31 January', 'The end of February', '31 March', '30 April', '31 May', '30 June',
  '31 July', '31 August', '30 September', '31 October', '30 November', '31 December',
] as const;

export const dayOfMonth = (month: number) => balanceDays[month - 1]!;

const spoken = (month: number) => (month === 2 ? 'the end of February' : dayOfMonth(month));

export function balanceRefusal(error: ApiError): string {
  const { code, value = '' } = error.details[0] ?? { code: '' };
  if (code === 'year_final') return `The year to ${formatDay(value, 0)} is marked final. Choose a later year end, or take the mark back.`;
  if (code === 'books_closed') return `The books are closed up to ${formatDay(value, 0)}. Choose a later year end, or reopen them.`;
  if (code === 'year_lines') return `Typed year-end lines sit in a year ending on or after ${formatDay(value, 0)}. Remove them first, or they would no longer be shown.`;
  if (code === 'history_imported') return `Imported history covers days on or after ${formatDay(value, 0)}. Choose a later year end, or withdraw it first.`;
  if (code === 'tax_periods') {
    const fits = value.split(',').map((month) => spoken(Number(month))).join(', ');
    return `Your GST periods do not end on this balance date. These fit them: ${fits}. There is no page yet for changing GST periods.`;
  }
  if (error.status === 403) return 'You are not allowed to change the balance date.';
  if (error.retryable) return 'We could not reach the books. Try again: choosing the same twice does no harm.';
  return `That did not work.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export function nextYearWords({ year }: BalanceDatePlan, month: number): string {
  return year ? `Your next year is short: ${formatDay(year.from, 0)} to ${formatDay(year.to, 0)}. Years after that end on ${spoken(month)}.` : '';
}

export type Preview =
  | { readonly kind: 'none' | 'asking' }
  | { readonly kind: 'planned'; readonly words: string }
  | { readonly kind: 'refused'; readonly words: string };

export class BalanceDateStore {
  readonly #api: Api;
  readonly #choice = signal<BalanceDateChoice | null>(null);
  readonly #failed = signal('');
  readonly #month = signal(0);
  readonly #lastEnd = signal('');
  readonly #approved = signal(false);
  readonly #preview = signal<Preview>({ kind: 'none' });
  readonly #saved = signal(false);
  readonly #saving = signal(false);
  #asked = 0;
  readonly choice = this.#choice.asReadonly();
  readonly failed = this.#failed.asReadonly();
  readonly month = this.#month.asReadonly();
  readonly lastEnd = this.#lastEnd.asReadonly();
  readonly approved = this.#approved.asReadonly();
  readonly preview = this.#preview.asReadonly();
  readonly saved = this.#saved.asReadonly();
  readonly saving = this.#saving.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    try {
      const choice = (await this.#api.get(`/${routes.balanceDate}`)) as BalanceDateChoice;
      this.#choice.set(choice);
      this.#month.set(choice.month);
      this.#lastEnd.set(choice.lastEnd);
      this.#approved.set(false);
      this.#preview.set({ kind: 'none' });
      this.#failed.set('');
    } catch (error) {
      this.#failed.set(balanceRefusal(failure(error)));
    }
  }

  asksApproval(): boolean {
    const choice = this.#choice();
    return !!choice && (choice.first ? this.#month() !== choice.usual : this.#month() !== choice.month);
  }

  ready(): boolean {
    const choice = this.#choice();
    if (!choice || this.#saving() || this.#preview().kind !== 'planned') return false;
    return choice.first || this.#approved();
  }

  approve(approved: boolean): void {
    this.#approved.set(approved);
  }

  async pick(month: number, lastEnd = this.#lastEnd()): Promise<void> {
    this.#month.set(month);
    this.#lastEnd.set(lastEnd);
    this.#approved.set(false);
    this.#saved.set(false);
    const choice = this.#choice()!;
    const asked = ++this.#asked;
    if (month === choice.month) return this.#preview.set({ kind: 'none' });
    this.#preview.set({ kind: 'asking' });
    try {
      const plan = (await this.#api.post(`/${routes.balanceDatePlan}`, this.#given())) as BalanceDatePlan;
      if (asked === this.#asked) this.#preview.set({ kind: 'planned', words: nextYearWords(plan, month) });
    } catch (error) {
      if (asked === this.#asked) this.#preview.set({ kind: 'refused', words: balanceRefusal(failure(error)) });
    }
  }

  async save(): Promise<void> {
    if (!this.ready()) return;
    this.#saving.set(true);
    try {
      await this.#api.post(`/${routes.balanceDate}`, { ...this.#given(), approved: this.#approved() });
      await this.load();
      this.#saved.set(true);
    } catch (error) {
      this.#preview.set({ kind: 'refused', words: balanceRefusal(failure(error)) });
    } finally {
      this.#saving.set(false);
    }
  }

  #given() {
    return { month: this.#month(), ...(!this.#choice()!.first && { lastEnd: this.#lastEnd() }) };
  }
}
