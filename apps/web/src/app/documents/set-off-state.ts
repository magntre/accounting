import type { BillPaymentPlan, DocumentDetail, DocumentRow, SessionView } from '../../../../../libs/api/src/routes.ts';
import { apart, calledBy, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Api, ApiError } from '../api.ts';
import { documentPage, planSetOff, recordSetOff } from './documents-api.ts';
import { money } from './documents-view.ts';
import { PaidOtherStore, stopped, type Asked, type OtherAccount, type Stopped } from './paid-other-state.ts';
import { openingGstSentence } from '../missing-role-texts.ts';

export type Credit = { readonly id: string; readonly party: string; readonly currency: string; readonly home: string; readonly owed: string; readonly decimals: number; readonly number: string };

export function setOffCredit(
  bill: Pick<DocumentDetail, 'id' | 'number' | 'party' | 'voided' | 'booking' | 'owing' | 'currency' | 'decimals'>,
  { currency: home, permissions }: Pick<SessionView, 'currency'> & { permissions?: SessionView['permissions'] },
): Credit | undefined {
  const owed = -BigInt(bill.owing.amount);
  if (!permissions?.includes('purchases.bills.pay') || bill.voided || bill.booking.state === 'refused' || bill.decimals === null || owed <= 0n) return undefined;
  return { id: bill.id, number: bill.number, party: bill.party, currency: bill.currency, home, owed: String(owed), decimals: bill.decimals };
}

const named = (party: string) => party.trim().replace(/\s+/g, ' ').toLowerCase();

export const billsToPay = (rows: DocumentRow[], credit: Credit): DocumentRow[] =>
  rows.filter((row) => row.id !== credit.id && row.currency === credit.currency && BigInt(row.owing.amount) > 0n && named(row.party) === named(credit.party));

export const most = (owed: string, owing: string): string => (BigInt(owed) < BigInt(owing) ? owed : owing);

export function setOffSentence({ entry }: BillPaymentPlan, { home, decimals }: Pick<Credit, 'home' | 'decimals'>, from: string, paid: string): string {
  const used = entry[0] ? money(entry[0].amount, decimals, home) : 'Part';
  return `${used} of the credit on ${from} pays ${paid}.`;
}

export type Other = { readonly id: string; readonly number: string; readonly name: string; readonly label: string; readonly most: string };

export type Side = {
  readonly shown: string;
  readonly number: string;
  readonly currency: string;
  readonly home: string;
  readonly decimals: number;
  readonly offer: string;
  readonly ask: string;
  readonly heading: string;
  readonly intro: string;
  readonly which: string;
  readonly pick: string;
  readonly none: string;
  readonly picksTheOnlyOne: boolean;
  readonly list: (api: Api) => Promise<{ others: Other[]; more: boolean }>;
  readonly ends: (other: string) => { paid: string; from: string };
  readonly sentence: (plan: BillPaymentPlan, other: Other | undefined) => string;
  readonly words: Record<string, string>;
};

const words: Record<string, string> = {
  not_owed: 'The supplier owes no money on this bill now. Load the page again.',
  paid_already: 'That bill is paid already. Press Cancel and start again.',
  opening_gst: openingGstSentence,
  outstanding: 'That is more than the supplier owes here, or more than is left to pay on that bill.',
  unknown_document: 'That bill is no longer there. Press Cancel and start again.',
  other_supplier: 'That bill is from another supplier in your books. Pick another.',
  'not-built': 'This set-off cannot be recorded: the two bills are in different currencies, or one holds no value in your books’ currency.',
  bad_date: 'Pick a day after your opening date, not before you received the credit note and not after today.',
  payment_exists: 'A set-off was already recorded from this form. Load the page again to see it.',
  'not-registered': 'You were not registered for GST on that day, and the bill has GST. Pick another day.',
  not_booked: 'The books have not answered for one of these bills yet: try again shortly.',
  entry_refused: 'The books do not hold one of these bills. See on each how its booking stands.',
};

const paidBy = (currency: string, home: string) =>
  currency === home ? 'no money account is touched.' : `no money account is touched. A difference between the two exchange rates is booked as a gain or loss in ${home}.`;

const theirs = (number: string, date: string) => number || calledBy('Bill', number, date, new Date().getFullYear());
const spoken = (bills: readonly { number: string; date: string }[]) => apart(bills.map(({ number, date }) => calledBy('bill', number, date, new Date().getFullYear())));

export const creditSide = (credit: Credit): Side => ({
  shown: credit.id,
  number: credit.number,
  currency: credit.currency,
  home: credit.home,
  decimals: credit.decimals,
  offer: '',
  ask: 'Use it on another bill',
  heading: 'Use the credit on another bill',
  intro: `${money({ amount: credit.owed, currency: credit.currency }, credit.decimals, credit.home)} is owed to you here. It pays the other bill, and ${paidBy(credit.currency, credit.home)}`,
  which: 'Which bill?',
  pick: 'Pick a bill',
  none: 'No other bill of this supplier is waiting to be paid.',
  picksTheOnlyOne: false,
  list: async (api) => {
    const { documents, next } = await documentPage(api, 'purchases', null, { show: 'open', search: credit.party });
    const bills = billsToPay(documents, credit);
    const labels = apart(bills.map((bill) => `${theirs(bill.number, bill.date)}: ${money(bill.owing, bill.decimals, credit.home)} to pay`));
    const names = spoken(bills);
    const others = bills.map((bill, at) => ({ id: bill.id, number: bill.number, name: names[at]!, label: labels[at]!, most: most(credit.owed, bill.owing.amount) }));
    return { others, more: next !== null };
  },
  ends: (other) => ({ paid: other, from: credit.id }),
  sentence: (plan, other) => setOffSentence(plan, credit, credit.number || 'this bill', other?.name ?? 'the other bill'),
  words,
});

export type Offered = Pick<Credit, 'id' | 'number' | 'currency' | 'home' | 'decimals'> & { readonly owing: string; readonly offers: NonNullable<DocumentDetail['setOffs']> };

export function setOffOffered(
  bill: Pick<DocumentDetail, 'id' | 'number' | 'owing' | 'currency' | 'decimals' | 'setOffs'>,
  { currency: home }: Pick<SessionView, 'currency'>,
): Offered | undefined {
  if (!bill.setOffs?.length || bill.decimals === null) return undefined;
  return { id: bill.id, number: bill.number, currency: bill.currency, home, decimals: bill.decimals, owing: bill.owing.amount, offers: bill.setOffs };
}

export function offeredSide({ id, number, currency, home, decimals, owing, offers }: Offered): Side {
  const shown = (amount: string) => money({ amount, currency }, decimals, home);
  const owed = String(offers.reduce((total, offer) => total + BigInt(offer.owed.amount), 0n));
  return {
    shown: id,
    number,
    currency,
    home,
    decimals,
    offer: `The supplier owes you ${shown(owed)} on ${offers.length > 1 ? 'other bills' : 'another bill'}.`,
    ask: 'Use it on this bill',
    heading: 'Use the credit on this bill',
    intro: `It pays this bill, and ${paidBy(currency, home)}`,
    which: 'Which credit?',
    pick: 'Pick a credit',
    none: 'The supplier owes no money on another bill now.',
    picksTheOnlyOne: true,
    list: async () => {
      const labels = apart(offers.map((offer) => `${theirs(offer.number, offer.date)}: ${shown(offer.owed.amount)} owed to you`));
      const names = spoken(offers);
      return {
        others: offers.map((offer, at) => ({ id: offer.bill, number: offer.number, name: names[at]!, label: labels[at]!, most: most(offer.owed.amount, owing) })),
        more: false,
      };
    },
    ends: (other) => ({ paid: id, from: other }),
    sentence: (plan, other) => setOffSentence(plan, { home, decimals }, other?.number || (other?.name ?? 'the other bill'), number ? `bill ${number}` : 'this bill'),
    words: {
      ...words,
      not_owed: 'The supplier owes no money on that bill now. Load the page again.',
      paid_already: 'This bill is paid already. Load the page again.',
      outstanding: 'That is more than the supplier owes on that bill, or more than is left to pay here.',
      other_supplier: 'That credit is from another supplier in your books. Pick another.',
    },
  };
}

const unworked = 'What will be booked could not be worked out.';

export class SetOffStore extends PaidOtherStore {
  readonly #side: () => Side;
  #others: Other[] = [];
  #more = false;

  constructor(api: Api, side: () => Side, id?: string) {
    super(api, id);
    this.#side = side;
  }

  get more(): boolean {
    return this.#more;
  }

  sentence(plan: BillPaymentPlan): string {
    return this.#side().sentence(plan, this.#others.find((each) => each.id === this.account()));
  }

  override async load(): Promise<void> {
    await super.load();
    const [only, ...rest] = this.#others;
    if (this.#side().picksTheOnlyOne && only && !rest.length) this.pick(only.id);
  }

  pick(other: string): void {
    const found = this.#others.find((each) => each.id === other);
    this.account.set(other);
    this.amount.set(found ? formatFigure(found.most, this.#side().decimals) : '');
    this.forget();
  }

  protected override async options(): Promise<OtherAccount[]> {
    const { others, more } = await this.#side().list(this.api);
    this.#others = others;
    this.#more = more;
    return others.map(({ id, label }) => ({ code: id, label }));
  }

  protected override missing(): string {
    if (!this.account()) return `${this.#side().pick} to use.`;
    return this.date() ? 'Write the amount, above zero.' : 'Say the day of the set-off.';
  }

  protected override plan(_: string, { account, ...asked }: Asked): Promise<BillPaymentPlan> {
    const { paid, from } = this.#side().ends(account);
    return planSetOff(this.api, paid, { ...asked, from });
  }

  protected override post(_: string, { account, ...asked }: Asked, bookOn: string | undefined): Promise<void> {
    const { paid, from } = this.#side().ends(account);
    return recordSetOff(this.api, paid, { ...asked, from }, bookOn);
  }

  protected override unplanned(error: ApiError, year: number): Stopped {
    return stopped(error, year, { done: unworked, locked: 'The books are closed on that day. The set-off', unsure: `${unworked} Press the button to try again.` }, this.#side().words);
  }

  protected override unsent(error: ApiError, year: number): Stopped {
    return stopped(error, year, {
      done: 'The set-off was not recorded.',
      locked: 'The books are closed on that day. The set-off',
      unsure: 'It may not have been recorded. Press the button again: it is only recorded once.',
    }, this.#side().words);
  }
}
