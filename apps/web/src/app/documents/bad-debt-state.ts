import { signal } from '@angular/core';
import type { BadDebtPlan, BadDebtPlanFields } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';
import { bookBadDebt, planBadDebt } from './documents-api.ts';

export type BadDebtPreview = { readonly kind: 'none' | 'asking' } | { readonly kind: 'ready'; readonly asked: string; readonly plan: BadDebtPlan };

export function gstWords({ tax, gstClaimed }: Pick<BadDebtPlan, 'tax' | 'gstClaimed'>, figure: (amount: string) => string, day: string): string {
  const said = ({ amount, currency }: BadDebtPlan['tax']) => (tax.currency === gstClaimed.currency ? figure(amount) : `${currency} ${figure(amount)}`);
  if (BigInt(gstClaimed.amount) > 0n) {
    return `GST of ${said(gstClaimed)} is claimed back in the GST return that covers ${day}. The law allows it once the return with this sale has been filed and its GST accounted for. ${laterClaimed}`;
  }
  const none = BigInt(tax.amount) > 0n
    ? `No GST comes back: the ${said(tax)} of GST in this amount was never counted in a return, so it is only taken off the GST not yet due. On the payments basis GST is counted when you are paid.`
    : 'There is no GST in this amount.';
  return `${none} ${laterUnclaimed}`;
}

const laterClaimed = 'If money comes later, its GST belongs to the period it comes in, and that cannot be recorded on this page yet: do not take the write-off back for it.';
const laterUnclaimed = 'If money comes later, take the write-off back on the invoice, then match the payment to the invoice as usual. If you wrote it off in an earlier financial year, close the books for that year first.';

const relocked = 'What is closed has changed since this was worked out, so nothing was booked. Press the button again to see the day.';

const words: Record<string, string> = {
  period_locked: relocked,
  book_on: relocked,
  write_off_exists: 'A write-off was already sent from this form. Go back to the invoice to see it.',
  write_off_date: 'Pick a day from the invoice date on, not before its last payment or credit note, after your opening date, and not after today.',
  write_off_account: 'Choose an expense account that is in use.',
  not_booked: 'The books are still working on this invoice or a payment of it. Try again shortly.',
  entry_refused: 'The books do not hold this invoice. See on the invoice how its booking stands.',
  'not-built': 'This invoice cannot be written off here yet. See Bad debts in the guide.',
};

export function badDebtStopped(error: ApiError, decimals: number, unsure: string, done: string): string {
  const [first] = error.details;
  if (first?.code === 'write_off_amount' && first.value && /^\d+$/.test(first.value)) {
    return first.value === '0' ? 'Nothing is left to write off.' : `At most ${formatFigure(first.value, decimals)} can be written off on this invoice now.`;
  }
  if (first?.code === 'no_role') return booksNeedSentence(first.value);
  if (first && Object.hasOwn(words, first.code)) return words[first.code]!;
  if (error.status === 403) return 'You are not allowed to write off debts.';
  return `${error.retryable ? unsure : done}${error.requestId && ` Reference: ${error.requestId}`}`;
}

const unplanned = 'What will be booked could not be worked out.';

export class BadDebtStore {
  readonly #api: Api;
  readonly #id: string;
  readonly #preview = signal<BadDebtPreview>({ kind: 'none' });
  readonly #stopped = signal('');
  readonly #step = signal<'writing' | 'asking' | 'sending'>('writing');
  readonly preview = this.#preview.asReadonly();
  readonly stopped = this.#stopped.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly date = signal('');
  readonly amount = signal('');
  readonly account = signal('');
  readonly reason = signal('');
  #asked = 0;

  constructor(api: Api, id: string = crypto.randomUUID()) {
    this.#api = api;
    this.#id = id;
  }

  forget(): void {
    this.#asked += 1;
    this.#preview.set({ kind: 'none' });
    this.#stopped.set('');
    this.#step.set('writing');
  }

  #wanted(decimals: number): BadDebtPlanFields | { readonly problem: string } {
    if (!this.date()) return { problem: 'Say the day you wrote it off.' };
    if (!this.account()) return { problem: 'Choose the expense account.' };
    if (!this.amount().trim()) return { date: this.date(), account: this.account() };
    const minor = typedAmount(this.amount(), decimals);
    if (minor === undefined || minor <= 0n) return { problem: 'Write the amount as a figure above zero, or leave it empty for all that is owed.' };
    if (String(minor).length > 15) return { problem: 'That amount is too large.' };
    return { date: this.date(), account: this.account(), amount: String(minor) };
  }

  async look(invoice: string, decimals: number): Promise<void> {
    const wanted = this.#wanted(decimals);
    const shown = this.#preview();
    if (shown.kind === 'ready' && shown.asked === JSON.stringify(wanted)) return;
    this.forget();
    if ('problem' in wanted) return;
    const asked = this.#asked;
    this.#preview.set({ kind: 'asking' });
    try {
      const plan = await planBadDebt(this.#api, invoice, wanted);
      if (asked === this.#asked) this.#preview.set({ kind: 'ready', asked: JSON.stringify(wanted), plan });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked !== this.#asked) return;
      this.#preview.set({ kind: 'none' });
      this.#stopped.set(badDebtStopped(error, decimals, `${unplanned} Press the button to try again.`, unplanned));
    }
  }

  async check(invoice: string, decimals: number): Promise<void> {
    if (this.#step() === 'sending') return;
    const wanted = this.#wanted(decimals);
    if ('problem' in wanted || !this.reason().trim()) {
      this.#stopped.set('problem' in wanted ? wanted.problem : 'Say why it will not be paid.');
      return;
    }
    await this.look(invoice, decimals);
    if (this.#preview().kind === 'ready') {
      this.#stopped.set('');
      this.#step.set('asking');
    }
  }

  keep(): void {
    this.#stopped.set('');
    this.#step.set('writing');
  }

  async book(invoice: string, decimals: number): Promise<'done' | 'here'> {
    const wanted = this.#wanted(decimals);
    const shown = this.#preview();
    if (this.#step() !== 'asking' || shown.kind !== 'ready' || 'problem' in wanted || shown.asked !== JSON.stringify(wanted)) return 'here';
    this.#step.set('sending');
    try {
      const { date, account } = wanted;
      const fields = { id: this.#id, date, account, amount: shown.plan.gross.amount, reason: this.reason().trim() };
      await bookBadDebt(this.#api, invoice, fields, shown.plan.moved?.bookedOn);
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const unsure = 'It may not have been booked. Press the button again without leaving this page: it is only booked once. If you do leave, look on the invoice before writing it off again.';
      this.#stopped.set(badDebtStopped(error, decimals, unsure, 'The write-off was not booked.'));
      if (error.details.some(({ code }) => code === 'period_locked' || code === 'book_on')) this.#preview.set({ kind: 'none' });
      return 'here';
    } finally {
      this.#step.set('writing');
    }
  }
}
