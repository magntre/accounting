import { signal } from '@angular/core';
import type { BillPaymentPlan, DocumentDetail, SessionView } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { choices, type JournalChoices } from '../journals/journals-api.ts';
import { payOther, planOtherPayment, planRefundPayment, refundInvoice, takeBackPayment, bookLeftOutPayment, undoCreditNote, type Kind } from './documents-api.ts';
import { booksNeedSentence, openingGstSentence } from '../missing-role-texts.ts';
import { decimalsFor } from './draft-view.ts';

export type Stopped = { readonly said: string; readonly openDay?: string };
export type OtherAccount = { readonly code: string; readonly label: string };
export type Accounts = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'open'; readonly accounts: OtherAccount[] };
export type Preview =
  | { readonly kind: 'none' | 'asking' | 'recorded' }
  | { readonly kind: 'ready'; readonly asked: string; readonly plan: BillPaymentPlan };

export function refundOwed(
  invoice: Pick<DocumentDetail, 'actions' | 'owing' | 'currency' | 'sent'>,
  books: Pick<SessionView, 'currency' | 'decimals'>,
) {
  const owed = -BigInt(invoice.owing.amount);
  const decimals = decimalsFor(invoice.currency, books);
  if (!invoice.actions.includes('refund') || owed <= 0n || decimals === null) return undefined;
  return { amount: String(owed), decimals, sent: invoice.sent, currency: invoice.currency };
}

export type OtherWay = { readonly kind: 'foreign'; readonly currency: string } | { readonly kind: 'open'; readonly owing: string; readonly decimals: number };

export function otherWay(
  bill: Pick<DocumentDetail, 'voided' | 'booking' | 'owing' | 'currency'>,
  { currency, decimals, permissions }: Pick<SessionView, 'currency' | 'decimals'> & { permissions?: SessionView['permissions'] },
): OtherWay | undefined {
  if (!permissions?.includes('purchases.bills.pay') || bill.voided || bill.booking.state === 'refused' || BigInt(bill.owing.amount) <= 0n) return undefined;
  if (bill.currency !== currency) return { kind: 'foreign', currency: bill.currency };
  return { kind: 'open', owing: bill.owing.amount, decimals };
}

type Named = JournalChoices['accounts'][number];

const listed = (accounts: Named[], fits: (account: Named) => boolean): OtherAccount[] =>
  accounts.filter(fits).map(({ code, name }) => ({ code, label: `${code} ${name}` }));

export const otherAccounts = ({ accounts }: Pick<JournalChoices, 'accounts'>): OtherAccount[] =>
  listed(accounts, ({ type, role }) => role === null && (type === 'equity' || type === 'liability'));

export const clearingAccounts = ({ accounts }: Pick<JournalChoices, 'accounts'>): OtherAccount[] =>
  listed(accounts, ({ role }) => role === 'gateway_clearing');

const words: Record<string, string> = {
  unknown_account: 'That account cannot be used for this. Pick another.',
  account: 'That account cannot be used for this. Pick another.',
  account_stopped: 'That account is not in use. Press Use again for it on Settings, Chart of accounts.',
  bad_date: 'Pick a day after your opening date, and not after today.',
  outstanding: 'That is more than is still owed on this bill.',
  paid_already: 'This bill is paid already. Load the page again.',
  opening_gst: openingGstSentence,
  payment_exists: 'A payment was already recorded from this form. Load the page again to see it.',
  'not-built': 'This bill cannot be paid this way yet: pay it from a bank line.',
  'not-registered': 'You were not registered for GST on that day, and this bill has GST. Pick another day.',
  not_booked: 'The books have not answered for this payment yet: try again shortly.',
  entry_refused: 'The books do not hold this bill. See on the bill how its booking stands.',
  written_off: 'GST of this payment is written off: undo the write-off first.',
  credit_adjusted: 'A credit note has changed the GST of this payment: undo the credit note first.',
  conflicted: 'Nothing was taken back: the books hold another entry where the reversal would go. The person who runs the server has to look, and trying again does not help.',
};

const refundWords: Record<string, string> = {
  ...words,
  outstanding: 'That is more than is owed back on this invoice.',
  not_owed: 'No money is owed back on this invoice now. Load the page again.',
  payment_exists: 'A refund was already recorded from this form. Load the page again to see it.',
  'not-built': 'A refund on this invoice cannot be recorded yet.',
  'not-registered': 'You were not registered for GST on that day, and this invoice has GST. Pick another day.',
  not_booked: 'The books have not answered for this yet: try again shortly.',
  no_rate: 'There is no exchange rate for that day. Add the rate in Settings, Exchange rates.',
  too_large: 'The amount is too large to book.',
};

export function stopped(error: ApiError, year: number, { done, locked, unsure }: { done: string; locked: string; unsure: string }, said = words): Stopped {
  const [first] = error.details;
  if (first && (first.code === 'period_locked' || first.code === 'book_on') && first.value) {
    return { said: `${locked} can be booked on ${formatDay(first.value, year)}, the first open day.`, openDay: first.value };
  }
  if (first?.code === 'no_role') return { said: booksNeedSentence(first.value) };
  if (first && Object.hasOwn(said, first.code)) return { said: said[first.code]! };
  if (error.status === 403) return { said: 'You are not allowed to do this. Ask an owner of the books.' };
  return { said: `${error.retryable ? unsure : done}${error.requestId && ` Reference: ${error.requestId}`}` };
}

export const notPaid = (error: ApiError, year: number) =>
  stopped(error, year, {
    done: 'The payment was not recorded.',
    locked: 'The books are closed on that day. The payment',
    unsure: 'It may not have been recorded. Press the button again: it is only recorded once.',
  });

export const notRefunded = (error: ApiError, year: number) =>
  stopped(error, year, {
    done: 'The refund was not recorded.',
    locked: 'The books are closed on that day. The refund',
    unsure: 'It may not have been recorded. Press the button again: it is only recorded once.',
  }, refundWords);

const unplanned = 'What will be booked could not be worked out.';

export const notPlanned = (error: ApiError, year: number) =>
  stopped(error, year, { done: unplanned, locked: 'The books are closed on that day. The payment', unsure: `${unplanned} Press the button to try again.` });

export const notRefundPlanned = (error: ApiError, year: number) =>
  stopped(error, year, { done: unplanned, locked: 'The books are closed on that day. The refund', unsure: `${unplanned} Press the button to try again.` }, refundWords);

export function notTakenBack(error: ApiError, year: number, kind: Kind = 'purchases') {
  const noun = kind === 'sales' ? 'refund' : 'payment';
  return stopped(error, year, {
    done: `The ${noun} was not taken back.`,
    locked: `The books are closed on the day of this ${noun}. The reversal`,
    unsure: 'It may not have been taken back. Press the button again: it is only taken back once.',
  }, kind === 'sales' ? refundWords : words);
}

const creditWords: Record<string, string> = {
  refunded: 'Money has been refunded or set off since this credit note. Take that back first.',
  paid_since: 'A payment since this credit note counted on its GST. Take that payment back first.',
  written_off: 'GST of this credit note is written off: undo the write-off first.',
  not_booked: 'The books are still working on this credit note or one before it: try again shortly.',
  conflicted: words.conflicted!,
};

export function notUndone(error: ApiError, year: number, credits: readonly { id: string; number: string }[], debt = false) {
  const [first] = error.details;
  const later = first?.code === 'later_credit' && credits.find(({ id }) => id === first.value);
  return stopped(error, year, {
    done: debt ? 'The write-off was not taken back.' : 'The credit note was not undone.',
    locked: `The books are closed on the day of this ${debt ? 'write-off' : 'credit note'}. The reversal`,
    unsure: `It may not have been ${debt ? 'taken back' : 'undone'}. Press the button again: it is only ${debt ? 'taken back' : 'undone'} once.`,
  }, later ? { later_credit: `Undo credit note ${later.number} first: it was entered after this one.` } : creditWords);
}

const leftOutWords: Record<string, string> = {
  not_left_out: 'This payment is not left out any more. Load the page again.',
  overpaid: 'That is more than this invoice still owes, so it stays left out.',
  unknown_gateway: 'No account is chosen for the gateway it came through. Choose one in Settings, Payment gateways, then press again.',
  no_rate: 'There is no exchange rate for that day. Add the rate in Settings, Exchange rates.',
  payment_id_in_use: 'A payment with this id is booked already, so this one stays left out.',
  before_opening_unmatched: 'It was paid before these books start, so it cannot be booked here.',
  fee_not_supported: 'A payment with a fee cannot be booked yet.',
  not_booked: 'The invoice itself is not in the books yet.',
};

export function notBookedAfterAll(error: ApiError, year: number) {
  return stopped(error, year, {
    done: 'The payment was not booked.',
    locked: 'The books are closed on the day of this payment. It',
    unsure: 'It may not have been booked. Press the button again: it is only booked once.',
  }, leftOutWords);
}

class Sends {
  protected readonly api: Api;
  readonly #sending = signal(false);
  readonly #stopped = signal<Stopped | null>(null);
  readonly sending = this.#sending.asReadonly();
  readonly stopped = this.#stopped.asReadonly();

  constructor(api: Api) {
    this.api = api;
  }

  forget(): void {
    this.#stopped.set(null);
  }

  protected stop(stopped: Stopped): void {
    this.#stopped.set(stopped);
  }

  protected say(said: string): 'here' {
    this.#stopped.set({ said });
    return 'here';
  }

  protected async attempt(run: (bookOn?: string) => Promise<void>, why: (error: ApiError) => Stopped): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    const bookOn = this.#stopped()?.openDay;
    this.#sending.set(true);
    try {
      await run(bookOn);
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#stopped.set(why(error));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}

export type Asked = { readonly id: string; readonly date: string; readonly account: string; readonly amount: string };

export class MoneyForm extends Sends {
  protected readonly id: string;
  readonly #accounts = signal<Accounts>({ kind: 'loading' });
  readonly #fit: (choices: JournalChoices) => OtherAccount[];
  readonly accounts = this.#accounts.asReadonly();
  readonly account = signal('');
  readonly date = signal('');
  readonly amount = signal('');

  constructor(api: Api, id: string, fit: (choices: JournalChoices) => OtherAccount[]) {
    super(api);
    this.id = id;
    this.#fit = fit;
  }

  async load(): Promise<void> {
    this.#accounts.set({ kind: 'loading' });
    try {
      this.#accounts.set({ kind: 'open', accounts: await this.options() });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#accounts.set({ kind: 'failed' });
    }
  }

  protected async options(): Promise<OtherAccount[]> {
    return this.#fit(await choices(this.api, ''));
  }

  protected paid(decimals: number) {
    const minor = typedAmount(this.amount(), decimals);
    if (!this.account() || !this.date() || minor === undefined || minor <= 0n) return undefined;
    return { id: this.id, date: this.date(), account: this.account(), amount: String(minor) };
  }

  protected missing(): string {
    if (!this.account()) return 'Pick the account it was paid from.';
    return this.date() ? 'Write the amount paid, above zero.' : 'Say which day it was paid.';
  }
}

export class PaidOtherStore extends MoneyForm {
  readonly #preview = signal<Preview>({ kind: 'none' });
  readonly preview = this.#preview.asReadonly();
  #asked = 0;
  #looking = Promise.resolve();

  constructor(api: Api, id: string = crypto.randomUUID(), fit = otherAccounts) {
    super(api, id, fit);
  }

  protected plan(bill: string, paid: Asked): Promise<BillPaymentPlan> {
    return planOtherPayment(this.api, bill, paid);
  }

  protected post(bill: string, paid: Asked, bookOn: string | undefined): Promise<void> {
    return payOther(this.api, bill, paid, bookOn);
  }

  protected unplanned(error: ApiError, year: number): Stopped {
    return notPlanned(error, year);
  }

  protected unsent(error: ApiError, year: number): Stopped {
    return notPaid(error, year);
  }

  override forget(): void {
    this.#asked += 1;
    this.#preview.set({ kind: 'none' });
    super.forget();
  }

  look(bill: string, decimals: number, year: number): Promise<void> {
    return (this.#looking = this.#look(bill, decimals, year));
  }

  async #look(bill: string, decimals: number, year: number): Promise<void> {
    const paid = this.paid(decimals);
    const shown = this.#preview();
    if (shown.kind === 'ready' && shown.asked === JSON.stringify(paid)) return;
    this.forget();
    if (!paid) return;
    const asked = this.#asked;
    this.#preview.set({ kind: 'asking' });
    try {
      const plan = await this.plan(bill, paid);
      if (asked === this.#asked) this.#preview.set({ kind: 'ready', asked: JSON.stringify(paid), plan });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked !== this.#asked) return;
      const recorded = error.details.some(({ code, value }) => code === 'payment_exists' && value === paid.id);
      this.#preview.set({ kind: recorded ? 'recorded' : 'none' });
      if (!recorded) this.stop(this.unplanned(error, year));
    }
  }

  async send(bill: string, decimals: number, year: number): Promise<'done' | 'here'> {
    const paid = this.paid(decimals);
    if (!paid) return this.say(this.missing());
    const shown = this.#preview();
    if (shown.kind !== 'ready' || shown.asked !== JSON.stringify(paid)) {
      await (shown.kind === 'asking' ? this.#looking : this.look(bill, decimals, year));
      return this.#preview().kind === 'recorded' ? 'done' : 'here';
    }
    let lockChanged = false;
    const sent = await this.attempt(() => this.post(bill, paid, shown.plan.moved?.bookedOn), (error) => {
      lockChanged = error.details[0]?.code === 'book_on';
      return this.unsent(error, year);
    });
    if (lockChanged || (sent === 'here' && this.stopped()?.openDay)) {
      this.forget();
      await this.look(bill, decimals, year);
    }
    return sent;
  }
}

export class RefundStore extends PaidOtherStore {
  constructor(api: Api, id: string = crypto.randomUUID()) {
    super(api, id, clearingAccounts);
  }

  protected override plan(invoice: string, paid: Asked): Promise<BillPaymentPlan> {
    return planRefundPayment(this.api, invoice, paid);
  }

  protected override post(invoice: string, paid: Asked, bookOn: string | undefined): Promise<void> {
    return refundInvoice(this.api, invoice, paid, bookOn);
  }

  protected override unplanned(error: ApiError, year: number): Stopped {
    return notRefundPlanned(error, year);
  }

  protected override unsent(error: ApiError, year: number): Stopped {
    return notRefunded(error, year);
  }
}

export class UndoCreditStore extends Sends {
  send(document: string, credit: string, year: number, kind: Kind, credits: readonly { id: string; number: string }[], debt = false): Promise<'done' | 'here'> {
    return this.attempt((bookOn) => undoCreditNote(this.api, kind, document, credit, bookOn), (error) => notUndone(error, year, credits, debt));
  }
}

export class BookLeftOutStore extends Sends {
  send(document: string, payment: string, year: number): Promise<'done' | 'here'> {
    return this.attempt((bookOn) => bookLeftOutPayment(this.api, document, payment, bookOn), (error) => notBookedAfterAll(error, year));
  }
}

export class TakeBackStore extends Sends {
  send(document: string, payment: string, year: number, kind: Kind = 'purchases'): Promise<'done' | 'here'> {
    return this.attempt((bookOn) => takeBackPayment(this.api, kind, document, payment, bookOn), (error) => notTakenBack(error, year, kind));
  }
}
