import type { BillPaymentPlan, DocumentDetail, DocumentRow, SessionView } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Api, ApiError } from '../api.ts';
import { documentPage, planSetOff, recordSetOff } from './documents-api.ts';
import { money } from './documents-view.ts';
import { PaidOtherStore, stopped, type Asked, type OtherAccount, type Stopped } from './paid-other-state.ts';

export type Credit = { readonly id: string; readonly party: string; readonly currency: string; readonly owed: string; readonly decimals: number; readonly number: string };

export function setOffCredit(
  bill: Pick<DocumentDetail, 'id' | 'number' | 'party' | 'voided' | 'booking' | 'owing' | 'currency'>,
  { currency, decimals, permissions }: Pick<SessionView, 'currency' | 'decimals'> & { permissions?: SessionView['permissions'] },
): Credit | undefined {
  const owed = -BigInt(bill.owing.amount);
  if (!permissions?.includes('purchases.bills.pay') || bill.voided || bill.booking.state === 'refused' || bill.currency !== currency || owed <= 0n) return undefined;
  return { id: bill.id, number: bill.number, party: bill.party, currency, owed: String(owed), decimals };
}

const named = (party: string) => party.trim().replace(/\s+/g, ' ').toLowerCase();

export const billsToPay = (rows: DocumentRow[], credit: Credit): DocumentRow[] =>
  rows.filter((row) => row.id !== credit.id && row.currency === credit.currency && BigInt(row.owing.amount) > 0n && named(row.party) === named(credit.party));

export const most = (owed: string, owing: string): string => (BigInt(owed) < BigInt(owing) ? owed : owing);

export function setOffSentence({ entry }: BillPaymentPlan, credit: Credit, paid: string): string {
  const used = entry[0] ? money(entry[0].amount, credit.decimals, credit.currency) : 'Part';
  return `${used} of the credit on ${credit.number || 'this bill'} pays ${paid ? `bill ${paid}` : 'the other bill'}.`;
}

const words: Record<string, string> = {
  not_owed: 'The supplier owes no money on this bill now. Load the page again.',
  paid_already: 'That bill is paid already. Press Cancel and start again.',
  outstanding: 'That is more than the supplier owes here, or more than is left to pay on that bill.',
  unknown_document: 'That bill is no longer there. Press Cancel and start again.',
  other_supplier: 'That bill is from another supplier in your books. Pick another.',
  'not-built': 'A set-off in another currency cannot be recorded yet.',
  bad_date: 'Pick a day after your opening date, not before you received the credit note and not after today.',
  payment_exists: 'A set-off was already recorded from this form. Load the page again to see it.',
  'not-registered': 'You were not registered for GST on that day, and the bill has GST. Pick another day.',
  no_role: 'The chart of accounts is missing an account the books need for this. Whoever runs the server has to give it its role.',
  not_booked: 'The books have not answered for one of these bills yet: try again shortly.',
};

const unworked = 'What will be booked could not be worked out.';

export class SetOffStore extends PaidOtherStore {
  readonly #credit: () => Credit;
  #bills: DocumentRow[] = [];
  #more = false;

  constructor(api: Api, credit: () => Credit, id?: string) {
    super(api, id);
    this.#credit = credit;
  }

  get more(): boolean {
    return this.#more;
  }

  numberOf(bill: string): string {
    return this.#bills.find((each) => each.id === bill)?.number ?? '';
  }

  pick(bill: string): void {
    const found = this.#bills.find((each) => each.id === bill);
    const { owed, decimals } = this.#credit();
    this.account.set(bill);
    this.amount.set(found ? formatFigure(most(owed, found.owing.amount), decimals) : '');
    this.forget();
  }

  protected override async options(): Promise<OtherAccount[]> {
    const credit = this.#credit();
    const { documents, next } = await documentPage(this.api, 'purchases', null, { show: 'open', search: credit.party });
    this.#bills = billsToPay(documents, credit);
    this.#more = next !== null;
    return this.#bills.map((bill) => ({ code: bill.id, label: `${bill.number || 'No number'}: ${money(bill.owing, bill.decimals, credit.currency)} to pay` }));
  }

  protected override missing(): string {
    if (!this.account()) return 'Pick the bill to use it on.';
    return this.date() ? 'Write the amount, above zero.' : 'Say the day of the set-off.';
  }

  protected override plan(_: string, { account, ...asked }: Asked): Promise<BillPaymentPlan> {
    return planSetOff(this.api, account, { ...asked, from: this.#credit().id });
  }

  protected override post(_: string, { account, ...asked }: Asked, bookOn: string | undefined): Promise<void> {
    return recordSetOff(this.api, account, { ...asked, from: this.#credit().id }, bookOn);
  }

  protected override unplanned(error: ApiError, year: number): Stopped {
    return stopped(error, year, { done: unworked, locked: 'The books are closed on that day. The set-off', unsure: `${unworked} Press the button to try again.` }, words);
  }

  protected override unsent(error: ApiError, year: number): Stopped {
    return stopped(error, year, {
      done: 'The set-off was not recorded.',
      locked: 'The books are closed on that day. The set-off',
      unsure: 'It may not have been recorded. Press the button again: it is only recorded once.',
    }, words);
  }
}
