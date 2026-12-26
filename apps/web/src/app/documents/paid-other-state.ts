import { signal } from '@angular/core';
import type { BillPaymentPlan, DocumentDetail, SessionView } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { choices, type JournalChoices } from '../journals/journals-api.ts';
import { payOther, planOtherPayment, takeBackOther } from './documents-api.ts';

export type Stopped = { readonly said: string; readonly openDay?: string };
export type OtherAccount = { readonly code: string; readonly label: string };
export type Accounts = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'open'; readonly accounts: OtherAccount[] };
export type Preview =
  | { readonly kind: 'none' | 'asking' | 'recorded' }
  | { readonly kind: 'ready'; readonly asked: string; readonly plan: BillPaymentPlan };

export type OtherWay = { readonly kind: 'foreign'; readonly currency: string } | { readonly kind: 'open'; readonly owing: string; readonly decimals: number };

export function otherWay(
  bill: Pick<DocumentDetail, 'voided' | 'booking' | 'owing' | 'currency'>,
  { currency, decimals, permissions }: Pick<SessionView, 'currency' | 'decimals'> & { permissions?: SessionView['permissions'] },
): OtherWay | undefined {
  if (!permissions?.includes('purchases.bills.pay') || bill.voided || bill.booking.state === 'refused' || BigInt(bill.owing.amount) <= 0n) return undefined;
  if (bill.currency !== currency) return { kind: 'foreign', currency: bill.currency };
  return { kind: 'open', owing: bill.owing.amount, decimals };
}

export const otherAccounts = ({ accounts }: Pick<JournalChoices, 'accounts'>): OtherAccount[] =>
  accounts
    .filter(({ type, role }) => role === null && (type === 'equity' || type === 'liability'))
    .map(({ code, name }) => ({ code, label: `${code} ${name}` }));

const words: Record<string, string> = {
  unknown_account: 'That account cannot be used for this. Pick another.',
  account: 'That account cannot be used for this. Pick another.',
  bad_date: 'Pick a day after your opening date, and not after today.',
  outstanding: 'That is more than is still owed on this bill.',
  paid_already: 'This bill is paid already. Load the page again.',
  payment_exists: 'A payment was already recorded from this form. Load the page again to see it.',
  'not-built': 'This bill cannot be paid this way yet: pay it from a bank line.',
  'not-registered': 'You were not registered for GST on that day, and this bill has GST. Pick another day.',
  not_booked: 'The books have not answered for this payment yet: try again shortly.',
  conflicted: 'Nothing was taken back: the books hold another entry where the reversal would go. An administrator has to look, and trying again does not help.',
};

function stopped(error: ApiError, year: number, { done, locked, unsure }: { done: string; locked: string; unsure: string }): Stopped {
  const [first] = error.details;
  if (first && (first.code === 'period_locked' || first.code === 'book_on') && first.value) {
    return { said: `${locked} can be booked on ${formatDay(first.value, year)}, the first open day.`, openDay: first.value };
  }
  if (first && Object.hasOwn(words, first.code)) return { said: words[first.code]! };
  if (error.status === 403) return { said: 'You are not allowed to do this.' };
  return { said: `${error.retryable ? unsure : done}${error.requestId && ` Reference: ${error.requestId}`}` };
}

export const notPaid = (error: ApiError, year: number) =>
  stopped(error, year, {
    done: 'The payment was not recorded.',
    locked: 'The books are closed on that day. The payment',
    unsure: 'It may not have been recorded. Press the button again: it is only recorded once.',
  });

const unplanned = 'What will be booked could not be worked out.';

export const notPlanned = (error: ApiError, year: number) =>
  stopped(error, year, { done: unplanned, locked: 'The books are closed on that day. The payment', unsure: `${unplanned} Press the button to try again.` });

export const notTakenBack = (error: ApiError, year: number) =>
  stopped(error, year, {
    done: 'The payment was not taken back.',
    locked: 'The books are closed on the day of this payment. The reversal',
    unsure: 'It may not have been taken back. Press the button again: it is only taken back once.',
  });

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

export class PaidOtherStore extends Sends {
  readonly #id: string;
  readonly #accounts = signal<Accounts>({ kind: 'loading' });
  readonly #preview = signal<Preview>({ kind: 'none' });
  readonly accounts = this.#accounts.asReadonly();
  readonly preview = this.#preview.asReadonly();
  readonly account = signal('');
  readonly date = signal('');
  readonly amount = signal('');
  #asked = 0;
  #looking = Promise.resolve();

  constructor(api: Api, id: string = crypto.randomUUID()) {
    super(api);
    this.#id = id;
  }

  async load(): Promise<void> {
    this.#accounts.set({ kind: 'loading' });
    try {
      const found = await choices(this.api, '');
      this.#accounts.set({ kind: 'open', accounts: otherAccounts(found) });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#accounts.set({ kind: 'failed' });
    }
  }

  override forget(): void {
    this.#asked += 1;
    this.#preview.set({ kind: 'none' });
    super.forget();
  }

  #paid(decimals: number) {
    const minor = typedAmount(this.amount(), decimals);
    if (!this.account() || !this.date() || minor === undefined || minor <= 0n) return undefined;
    return { id: this.#id, date: this.date(), account: this.account(), amount: String(minor) };
  }

  look(bill: string, decimals: number, year: number): Promise<void> {
    return (this.#looking = this.#look(bill, decimals, year));
  }

  async #look(bill: string, decimals: number, year: number): Promise<void> {
    const paid = this.#paid(decimals);
    this.forget();
    if (!paid) return;
    const asked = this.#asked;
    this.#preview.set({ kind: 'asking' });
    try {
      const plan = await planOtherPayment(this.api, bill, paid);
      if (asked === this.#asked) this.#preview.set({ kind: 'ready', asked: JSON.stringify(paid), plan });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked !== this.#asked) return;
      const recorded = error.details.some(({ code, value }) => code === 'payment_exists' && value === paid.id);
      this.#preview.set({ kind: recorded ? 'recorded' : 'none' });
      if (!recorded) this.stop(notPlanned(error, year));
    }
  }

  async send(bill: string, decimals: number, year: number): Promise<'done' | 'here'> {
    if (!this.account()) return this.say('Pick the account it was paid from.');
    if (!this.date()) return this.say('Say which day it was paid.');
    const paid = this.#paid(decimals);
    if (!paid) return this.say('Write the amount paid, above zero.');
    const shown = this.#preview();
    if (shown.kind !== 'ready' || shown.asked !== JSON.stringify(paid)) {
      await (shown.kind === 'asking' ? this.#looking : this.look(bill, decimals, year));
      return this.#preview().kind === 'recorded' ? 'done' : 'here';
    }
    let lockChanged = false;
    const sent = await this.attempt(() => payOther(this.api, bill, paid, shown.plan.moved?.bookedOn), (error) => {
      lockChanged = error.details[0]?.code === 'book_on';
      return notPaid(error, year);
    });
    if (lockChanged || (sent === 'here' && this.stopped()?.openDay)) await this.look(bill, decimals, year);
    return sent;
  }
}

export class TakeBackStore extends Sends {
  send(bill: string, payment: string, year: number): Promise<'done' | 'here'> {
    return this.attempt((bookOn) => takeBackOther(this.api, bill, payment, bookOn), (error) => notTakenBack(error, year));
  }
}
