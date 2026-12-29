import { signal } from '@angular/core';
import { frequencies } from '../tax/registration-texts.ts';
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

const laterTax = 'A later change to your GST periods is recorded. Take it back on the GST page first.';

const registeredUnfit = 'Your GST registration was recorded with periods that do not end on the old balance date.';

const takingBack: Record<string, (day: string) => string> = {
  year_final: (day) => `The year to ${day} is marked final. Take the mark back first.`,
  books_closed: (day) => `The books are closed up to ${day}. Reopen them first.`,
  year_lines: (day) => `Typed year-end lines sit in a year ending on or after ${day}. Remove them first.`,
  history_imported: (day) => `Imported history covers days on or after ${day}. Withdraw it first.`,
  tax_periods: () => 'Your GST periods do not end on the old balance date. If you changed them after it, take that change back on the GST page first.',
  tax_later: () => laterTax,
  tax_changes_kept: (day) => `Your GST periods were changed later, and tax is booked or a return is filed on them up to ${day}. This change stays.`,
  tax_registration: () => `${registeredUnfit} This change stays, unless the registration itself was wrong.`,
  tax_registration_kept: () => `${registeredUnfit} This change stays.`,
  tax_booked: (day) => `Tax is booked or a GST return is filed up to ${day}. This change stays.`,
  balance_last: () => 'The balance date has changed since. Reload the page.',
};

export function takeBackRefusal(error: ApiError): string {
  const { code, value = '' } = error.details[0] ?? { code: '' };
  return takingBack[code]?.(value && formatDay(value.slice(0, 10), 0)) ?? balanceRefusal(error);
}

export function lastChangeWords({ from, was, withPeriods }: { from: string; was: number; withPeriods: boolean }): string {
  const words = `The last change applies from ${formatDay(from, 0)}. Before it, your year ended on ${spoken(was)}.`;
  return withPeriods ? `${words} Your GST periods changed with it, and taking it back changes them back too.` : words;
}

export function balanceRefusal(error: ApiError): string {
  const { code, value = '' } = error.details[0] ?? { code: '' };
  if (code === 'year_final') return `The year to ${formatDay(value, 0)} is marked final. Choose a later year end, or take the mark back.`;
  if (code === 'books_closed') return `The books are closed up to ${formatDay(value, 0)}. Choose a later year end, or reopen them.`;
  if (code === 'year_lines') return `Typed year-end lines sit in a year ending on or after ${formatDay(value, 0)}. Remove them first, or they would no longer be shown.`;
  if (code === 'history_imported') return `Imported history covers days on or after ${formatDay(value, 0)}. Choose a later year end, or withdraw it first.`;
  if (code === 'tax_periods') {
    const fits = value.split(',').map((month) => spoken(Number(month))).join(', ');
    return `Your GST periods do not end on this balance date. These fit them: ${fits}. For another, choose below how often you file from then, and both are saved together.`;
  }
  if (code === 'tax_later') return laterTax;
  if (code === 'tax_booked') return `Tax is booked or a GST return is filed up to ${formatDay(value, 0)}. Choose a later year end.`;
  if (code === 'not-built') return 'Your GST settings cannot be changed here yet.';
  if (error.status === 403) return 'You are not allowed to change the balance date.';
  if (error.retryable) return 'We could not reach the books. Try again: choosing the same twice does no harm.';
  return `That did not work.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export function nextYearWords({ year }: BalanceDatePlan, month: number): string {
  return year ? `The year after that is short: ${formatDay(year.from, 0)} to ${formatDay(year.to, 0)}. Years after it end on ${spoken(month)}.` : '';
}

export function gstWords({ year, gst }: BalanceDatePlan, filingMonths: number): string[] {
  if (!gst) return [];
  const day = (date: string) => formatDay(date, 0);
  const span = ({ start, end }: { start: string; end: string }) => `${day(start)} to ${day(end)}`;
  const then = `${gst.periods.map(span).join(', then ')}, and so on`;
  const provisional = 'If you pay provisional tax, the dates you pay it may change.';
  if (!year || !gst.last) return [`Your GST periods: ${then}. The first return is due ${day(gst.due)}.`, provisional];
  return [
    `Your GST period ${span(gst.last)} is cut short. Its return is due ${day(gst.last.due)}. Inland Revenue may tell you other dates.`,
    `From ${day(gst.periods[0]!.start)} you file ${frequencies.find(({ months }) => months === String(filingMonths))!.label.toLowerCase()}: ${then}. The first of these returns is due ${day(gst.due)}.`,
    provisional,
  ];
}

export type Preview =
  | { readonly kind: 'none' | 'asking' }
  | { readonly kind: 'planned'; readonly words: string; readonly gst?: readonly string[] }
  | { readonly kind: 'asks' | 'refused'; readonly words: string };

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
  readonly #registrationRefused = signal(false);
  readonly #joining = signal(false);
  readonly #filing = signal(0);
  readonly #confirmed = signal(false);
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
  readonly registrationRefused = this.#registrationRefused.asReadonly();
  readonly joining = this.#joining.asReadonly();
  readonly filing = this.#filing.asReadonly();
  readonly confirmed = this.#confirmed.asReadonly();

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
      this.#asked++;
      this.#preview.set({ kind: 'none' });
      this.#ungroup();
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
    if (this.#joining() && !this.#confirmed()) return false;
    return choice.first || this.#approved();
  }

  confirm(confirmed: boolean): void {
    this.#confirmed.set(confirmed);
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
    this.#registrationRefused.set(false);
    this.#ungroup();
    await this.#plan();
  }

  async pickFiling(months: number): Promise<void> {
    this.#filing.set(months);
    this.#confirmed.set(false);
    await this.#plan();
  }

  async #plan(): Promise<void> {
    const month = this.#month();
    const asked = ++this.#asked;
    if (month === this.#choice()!.month) return this.#preview.set({ kind: 'none' });
    this.#preview.set({ kind: 'asking' });
    try {
      const plan = (await this.#api.post(`/${routes.balanceDatePlan}`, this.#given())) as BalanceDatePlan;
      if (asked !== this.#asked) return;
      this.#preview.set({ kind: 'planned', words: nextYearWords(plan, month), ...(plan.gst && { gst: gstWords(plan, this.#filing()) }) });
    } catch (error) {
      if (asked !== this.#asked) return;
      const refusal = failure(error);
      if (refusal.details[0]?.code === 'tax_periods') this.#joining.set(true);
      this.#preview.set({ kind: refusal.details[0]?.code === 'tax_periods' ? 'asks' : 'refused', words: balanceRefusal(refusal) });
    }
  }

  #ungroup(): void {
    this.#joining.set(false);
    this.#filing.set(0);
    this.#confirmed.set(false);
  }

  async save(): Promise<void> {
    if (!this.ready()) return;
    this.#saving.set(true);
    try {
      const gst = this.#joining() && { gst: { filingMonths: this.#filing(), confirmed: this.#confirmed() } };
      await this.#api.post(`/${routes.balanceDate}`, { ...this.#given(), ...gst, approved: this.#approved() });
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
    this.#registrationRefused.set(false);
    try {
      await this.#api.post(`/${route}`, body);
      await this.load();
      this.#saved.set(true);
    } catch (error) {
      const refusal = failure(error);
      this.#refused.set(words(refusal));
      this.#registrationRefused.set(refusal.details[0]?.code === 'tax_registration');
    } finally {
      this.#saving.set(false);
    }
  }

  #given() {
    const filingMonths = this.#filing();
    return { month: this.#month(), ...(!this.#choice()!.first && { lastEnd: this.#lastEnd() }), ...(filingMonths && { gst: { filingMonths } }) };
  }
}
