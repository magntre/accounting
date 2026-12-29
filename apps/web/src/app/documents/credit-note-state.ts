import { signal } from '@angular/core';
import type { CreditPlan, CreditPlanFields, EntryLineView } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { bookCredit, oneDocument, planCredit, type Kind } from './documents-api.ts';
import { booksNeedSentence, openingGstSentence } from '../missing-role-texts.ts';

export type CreditPreview =
  | { readonly kind: 'none' | 'asking' }
  | { readonly kind: 'ready'; readonly asked: string; readonly plan: CreditPlan; readonly owed: string };

type Read = CreditPlanFields['lines'] | { readonly problem: string };

const nouns = { sales: 'invoice', purchases: 'bill' } satisfies Record<Kind, string>;

export function creditedLines(typed: readonly string[], decimals: number): Read {
  const lines: CreditPlanFields['lines'] = [];
  for (const [index, text] of typed.entries()) {
    if (!text?.trim()) continue;
    const minor = typedAmount(text, decimals);
    if (minor === undefined || minor <= 0n) return { problem: `Line ${index + 1}: write the amount as a figure above zero, or leave it empty.` };
    if (String(minor).length > 15) return { problem: `Line ${index + 1}: that amount is too large.` };
    lines.push({ line: index + 1, gross: String(minor) });
  }
  return lines.length ? lines : { problem: 'Write the amount to credit on at least one line.' };
}

export const bookingLines = ({ entries }: Pick<CreditPlan, 'entries'>): EntryLineView[] =>
  entries.map(({ account, side, amount }) => ({ ...account, side, amount }));

export const creditWarnings = (kind: Kind, { warnings }: Pick<CreditPlan, 'warnings'>): string[] =>
  warnings.map(({ code, value, message }) => (code === 'likely_credit' ? `Credit note ${value} of this ${nouns[kind]} has the same lines and amounts. Check that you are not entering it twice.` : message));

const relocked = 'What is closed has changed since this was worked out, so nothing was booked. Press the button again to see the day.';

const shared: Record<string, string> = {
  opening_gst: openingGstSentence,
  period_locked: relocked,
  book_on: relocked,
};

const tooMuch = 'A credit of these amounts cannot be entered yet. See Credit notes in the guide.';

const moreThanRounding = (noun: string) =>
  `The GST of this ${noun} is out by more than rounding, so this credit is not booked. The person who runs the server has to look at it.`;

const words: Record<Kind, Record<string, string>> = {
  sales: {
    ...shared,
    credit_exists: 'A credit note was already sent from this form. Go back to the invoice to see it.',
    credit_date: 'Pick a day from the invoice date on, after your opening date, and not after today.',
    credit_number: 'A credit note has this number already. If it is this one, it is listed on the invoice. If not, use a different number.',
    credit_lines: 'The lines of this invoice do not match. Load the page again.',
    entry_refused: 'The books do not hold this invoice. See on the invoice how its booking stands.',
    'not-built': tooMuch,
    gst_differs: moreThanRounding(nouns.sales),
  },
  purchases: {
    ...shared,
    credit_exists: 'A credit note was already sent from this form. Go back to the bill to see it.',
    credit_date: 'Pick a day from the bill date on, after your opening date, and not after today.',
    credit_number: 'This supplier has a credit note with this number already, on this bill or another. Look there before entering it under a different number.',
    credit_lines: 'The lines of this bill do not match. Load the page again.',
    'not-built': tooMuch,
    gst_differs: moreThanRounding(nouns.purchases),
    received_date: 'Pick a day received from the credit note’s date to today.',
    not_booked: 'The books have not booked a payment of this bill yet. Try again shortly.',
    entry_refused: 'The books do not hold this bill. See on the bill how its booking stands.',
  },
};

export function closingWords({ closing, tax }: CreditPlan, kind: Kind, home: string, decimals: number, day: (date: string) => string): string {
  if (!closing) return '';
  const { periodEnd, filed, box } = closing;
  const amount = BigInt(closing.tax.amount);
  const size = `${formatFigure(String(amount < 0n ? -amount : amount), decimals)}${tax.currency === home ? '' : ` ${home}`}`;
  if (!box) return `${size} of GST moves to the GST account as rounding. Your return does not change.`;
  const more = amount > 0n ? 'more' : 'less';
  const counted = kind === 'purchases' ? `claims ${size} ${more} GST` : `counts GST of ${size} ${more}`;
  const what = amount ? counted : 'changes an amount on your GST return';
  const same = amount ? '' : ' The GST stays the same.';
  if (!periodEnd) return `Booking this also ${what}.${same}`;
  if (filed) return `Booking this also ${what}.${same} The return to ${day(periodEnd)} is recorded, so ${amount ? 'it' : 'the change'} goes in a later return as a late item.`;
  return `Booking this also ${what}, in the period to ${day(periodEnd)}.${same}`;
}

export const writtenOffSteps = 'On the bill, choose “Undo write-off”, enter this credit note, then write off what is left.';

export function creditStopped(kind: Kind, error: ApiError, decimals: number, unsure: string, done: string): string {
  const [first] = error.details;
  if (first?.code === 'credit_amount' && first.value && /^\d+$/.test(first.value)) {
    const most = formatFigure(first.value, decimals);
    if (!first.row) return `At most ${most} can be credited on this ${nouns[kind]} now.`;
    return first.value === '0' ? `Nothing can be credited on line ${first.row}.` : `Line ${first.row} takes a credit of at most ${most}.`;
  }
  if (first?.code === 'credit_discount' && first.row && first.value && /^\d+$/.test(first.value)) {
    const off = error.details.find(({ code }) => code === 'discount')?.value;
    const said = first.value === '0' ? 'nothing more can be credited' : `credit at most ${formatFigure(first.value, decimals)}`;
    if (off && /^\d+$/.test(off)) return `The ${nouns[kind]} has a discount of ${formatFigure(off, decimals)}: ${said} on line ${first.row}.`;
  }
  if (first?.code === 'credit_opening' && first.row && first.value && /^\d+$/.test(first.value)) {
    return `Line ${first.row} takes a credit of at most ${formatFigure(first.value, decimals)}. The rest was paid before your books started here. Code its refund from the bank line.`;
  }
  if (first?.code === 'no_role') return booksNeedSentence(first.value);
  if (kind === 'purchases' && first?.code === 'not-built' && first.row) {
    return `Line ${first.row}: its GST is written off. ${writtenOffSteps}`;
  }
  if (kind === 'purchases' && first?.code === 'not_booked' && first.row) {
    return `Line ${first.row}: the books have not booked a payment of it yet. Try again shortly.`;
  }
  if (first && Object.hasOwn(words[kind], first.code)) return words[kind][first.code]!;
  if (error.status === 403) return 'You are not allowed to enter credit notes.';
  return `${error.retryable ? unsure : done}${error.requestId && ` Reference: ${error.requestId}`}`;
}

const unplanned = 'What will be booked could not be worked out.';

export class CreditNoteStore {
  readonly #api: Api;
  readonly #kind: Kind;
  readonly #note: string;
  readonly #preview = signal<CreditPreview>({ kind: 'none' });
  readonly #stopped = signal('');
  readonly #step = signal<'writing' | 'asking' | 'sending'>('writing');
  readonly preview = this.#preview.asReadonly();
  readonly stopped = this.#stopped.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly number = signal('');
  readonly date = signal('');
  readonly received = signal('');
  readonly reason = signal('');
  readonly typed = signal<readonly string[]>([]);
  #asked = 0;

  constructor(api: Api, kind: Kind, note: string = crypto.randomUUID()) {
    this.#api = api;
    this.#kind = kind;
    this.#note = note;
  }

  change(line: number, text: string): void {
    const typed = [...this.typed()];
    typed[line] = text;
    this.typed.set(typed);
    this.forget();
  }

  forget(): void {
    this.#asked += 1;
    this.#preview.set({ kind: 'none' });
    this.#stopped.set('');
    this.#step.set('writing');
  }

  #wanted(decimals: number): CreditPlanFields | { readonly problem: string } {
    if (!this.date()) return { problem: 'Say the date of the credit note.' };
    const lines = creditedLines(this.typed(), decimals);
    if ('problem' in lines) return lines;
    const received = this.#kind === 'purchases' && this.received() !== this.date() ? this.received() : '';
    return { date: this.date(), ...(received && { received }), lines };
  }

  async look(document: string, decimals: number): Promise<void> {
    const wanted = this.#wanted(decimals);
    const shown = this.#preview();
    if (shown.kind === 'ready' && shown.asked === JSON.stringify(wanted)) return;
    this.forget();
    if ('problem' in wanted) return;
    const asked = this.#asked;
    this.#preview.set({ kind: 'asking' });
    try {
      const [plan, bill] = await Promise.all([planCredit(this.#api, this.#kind, document, wanted), this.#kind === 'purchases' ? oneDocument(this.#api, 'purchases', document) : undefined]);
      const beyond = bill ? BigInt(plan.gross.amount) - BigInt(bill.owing.amount) : 0n;
      if (asked === this.#asked) this.#preview.set({ kind: 'ready', asked: JSON.stringify(wanted), plan, owed: beyond > 0n ? String(beyond) : '' });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked !== this.#asked) return;
      this.#preview.set({ kind: 'none' });
      this.#stopped.set(creditStopped(this.#kind, error, decimals, `${unplanned} Press the button to try again.`, unplanned));
    }
  }

  async check(document: string, decimals: number): Promise<void> {
    if (this.#step() === 'sending') return;
    const wanted = this.#wanted(decimals);
    const missing = !this.number().trim() ? 'Give the credit note a number.' : !this.reason().trim() ? 'Say why the credit is given.' : '';
    if (missing || 'problem' in wanted) {
      this.#stopped.set(missing || (wanted as { problem: string }).problem);
      return;
    }
    const shown = this.#preview();
    if (shown.kind !== 'ready' || shown.asked !== JSON.stringify(wanted)) await this.look(document, decimals);
    if (this.#preview().kind === 'ready') {
      this.#stopped.set('');
      this.#step.set('asking');
    }
  }

  keep(): void {
    this.#stopped.set('');
    this.#step.set('writing');
  }

  async book(document: string, decimals: number): Promise<'done' | 'here'> {
    const wanted = this.#wanted(decimals);
    const shown = this.#preview();
    if (this.#step() !== 'asking' || shown.kind !== 'ready' || 'problem' in wanted) return 'here';
    this.#step.set('sending');
    try {
      await bookCredit(this.#api, this.#kind, document, { id: this.#note, number: this.number().trim(), reason: this.reason().trim(), ...wanted }, shown.plan.moved?.bookedOn);
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const unsure = `It may not have been booked. Press the button again without leaving this page: it is only booked once. If you do leave, look on the ${nouns[this.#kind]} before entering it again.`;
      this.#stopped.set(creditStopped(this.#kind, error, decimals, unsure, 'The credit note was not booked.'));
      if (error.details.some(({ code }) => code === 'period_locked' || code === 'book_on')) this.#preview.set({ kind: 'none' });
      return 'here';
    } finally {
      this.#step.set('writing');
    }
  }
}
