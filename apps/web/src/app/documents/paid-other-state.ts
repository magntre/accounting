import { signal } from '@angular/core';
import type { DocumentDetail, SessionView } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { choices, type JournalChoices } from '../journals/journals-api.ts';
import { payOther, takeBackOther } from './documents-api.ts';

export type Stopped = { readonly said: string; readonly openDay?: string };
export type OtherAccount = { readonly code: string; readonly label: string };
export type Accounts = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'open'; readonly accounts: OtherAccount[]; readonly registered: boolean };
export type OtherWay = { readonly kind: 'foreign'; readonly currency: string } | { readonly kind: 'open'; readonly owing: string; readonly decimals: number; readonly supplier: string };

export function otherWay(
  bill: Pick<DocumentDetail, 'voided' | 'booking' | 'owing' | 'currency' | 'party'>,
  { currency, decimals, permissions }: Pick<SessionView, 'currency' | 'decimals'> & { permissions?: SessionView['permissions'] },
): OtherWay | undefined {
  if (!permissions?.includes('purchases.bills.pay') || bill.voided || bill.booking.state === 'refused' || BigInt(bill.owing.amount) <= 0n) return undefined;
  if (bill.currency !== currency) return { kind: 'foreign', currency: bill.currency };
  return { kind: 'open', owing: bill.owing.amount, decimals, supplier: bill.party };
}

export const otherAccounts = ({ accounts }: Pick<JournalChoices, 'accounts'>): OtherAccount[] =>
  accounts
    .filter(({ type, role }) => role === null && (type === 'equity' || type === 'liability'))
    .map(({ code, name }) => ({ code, label: `${code} ${name}` }));

export function whatItDoes(typed: string, account: OtherAccount | undefined, supplier: string, day: string, decimals: number, booked = ''): string | undefined {
  const minor = typedAmount(typed, decimals);
  if (!account || !day || minor === undefined || minor <= 0n) return undefined;
  return `Takes ${formatFigure(String(minor), decimals)} off what you owe ${supplier} and adds it to ${account.label}, on ${day}${booked && `, booked on ${booked}`}.`;
}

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
    locked: 'The books are locked on that day. The payment',
    unsure: 'It may not have been recorded. Press the button again: it is only recorded once.',
  });

export const notTakenBack = (error: ApiError, year: number) =>
  stopped(error, year, {
    done: 'The payment was not taken back.',
    locked: 'The books are locked on the day of this payment. The reversal',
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
  readonly accounts = this.#accounts.asReadonly();
  readonly account = signal('');
  readonly date = signal('');
  readonly amount = signal('');

  constructor(api: Api, id: string = crypto.randomUUID()) {
    super(api);
    this.#id = id;
  }

  async load(): Promise<void> {
    this.#accounts.set({ kind: 'loading' });
    try {
      const found = await choices(this.api, '');
      this.#accounts.set({ kind: 'open', accounts: otherAccounts(found), registered: found.registered });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#accounts.set({ kind: 'failed' });
    }
  }

  async send(bill: string, decimals: number, year: number): Promise<'done' | 'here'> {
    const account = this.account();
    const date = this.date();
    const minor = typedAmount(this.amount(), decimals);
    if (!account) return this.say('Pick the account it was paid from.');
    if (!date) return this.say('Say which day it was paid.');
    if (minor === undefined || minor <= 0n) return this.say('Write the amount paid, above zero.');
    const paid = { id: this.#id, date, account, amount: String(minor) };
    return this.attempt((bookOn) => payOther(this.api, bill, paid, bookOn), (error) => notPaid(error, year));
  }
}

export class TakeBackStore extends Sends {
  send(bill: string, payment: string, year: number): Promise<'done' | 'here'> {
    return this.attempt((bookOn) => takeBackOther(this.api, bill, payment, bookOn), (error) => notTakenBack(error, year));
  }
}
