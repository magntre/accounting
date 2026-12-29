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

const takingBack: Record<string, (day: string) => string> = {
  year_final: (day) => `The year to ${day} is marked final. Take the mark back first.`,
  books_closed: (day) => `The books are closed up to ${day}. Reopen them first.`,
  year_lines: (day) => `Typed year-end lines sit in a year ending on or after ${day}. Remove them first.`,
  history_imported: (day) => `Imported history covers days on or after ${day}. Withdraw it first.`,
  tax_periods: () => 'Your GST periods do not end on the old balance date. There is no page yet for changing GST periods.',
  balance_last: () => 'The balance date has changed since. Reload the page.',
};

export function takeBackRefusal(error: ApiError): string {
  const { code, value = '' } = error.details[0] ?? { code: '' };
  return takingBack[code]?.(value && formatDay(value.slice(0, 10), 0)) ?? balanceRefusal(error);
}

export function lastChangeWords({ from, was }: { from: string; was: number }): string {
  return `The last change applies from ${formatDay(from, 0)}. Before it, your year ended on ${spoken(was)}.`;
}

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
  return year ? `The year after that is short: ${formatDay(year.from, 0)} to ${formatDay(year.to, 0)}. Years after it end on ${spoken(month)}.` : '';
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
  readonly #refused = signal('');
  #asked = 0;
  readonly choice = this.#choice.asReadonly();
  readonly failed = this.#failed.asReadonly();
  readonly month = this.#month.asReadonly();
  readonly lastEnd = this.#lastEnd.asReadonly();
  readonly approved = this.#approved.asReadonly();
  readonly preview = this.#preview.asReadonly();
  readonly saved = this.#saved.asReadonly();
  readonly saving = this.#saving.asReadonly();
  readonly refused = this.#refused.asReadonly();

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
    return !!choice && this.#month() !== choice.month && (!choice.first || this.#month() !== choice.usual);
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
    this.#refused.set('');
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

  async recordApproval(): Promise<void> {
    await this.#send(routes.balanceDateApproval, {}, balanceRefusal);
  }

  async takeBack(): Promise<void> {
    const last = this.#choice()?.last;
    if (last) await this.#send(routes.balanceDateTakeBack, { from: last.from }, takeBackRefusal);
  }

  async #send(route: string, body: object, words: (error: ApiError) => string): Promise<void> {
    if (this.#saving()) return;
    this.#saving.set(true);
    this.#saved.set(false);
    this.#refused.set('');
    try {
      await this.#api.post(`/${route}`, body);
      await this.load();
      this.#saved.set(true);
    } catch (error) {
      this.#refused.set(words(failure(error)));
    } finally {
      this.#saving.set(false);
    }
  }

  #given() {
    return { month: this.#month(), ...(!this.#choice()!.first && { lastEnd: this.#lastEnd() }) };
  }
}
