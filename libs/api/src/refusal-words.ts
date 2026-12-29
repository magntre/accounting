import { accountsNeeded } from './account-roles.ts';

export const chartPlace = 'Settings, Chart of accounts';

export function booksNeed(value: string | undefined): string {
  const roles = value?.split(' ') ?? [];
  return `the books need ${accountsNeeded(roles)}. Choose ${roles.length > 1 ? 'them' : 'it'} in ${chartPlace}`;
}

export const openingPlace = 'Settings, Opening balances';

export const openingGstWords = `the GST of the unpaid invoices and bills at the start is not settled. Settle it in ${openingPlace}`;

const noRate = (currency = '') => `there is no ${currency && `${currency} `}exchange rate for this date. Add the rate in Settings, Exchange rates`;

const sideNotCoded = (moved = 'the money') =>
  `the money that left your other account is not coded yet. Code that line first: ${moved}. If that account’s bank file is not taken in up to then, leave this line until it is. If the bank took a fee on the way, give what left as the amount moved and the fee as a second part`;

const codingFaults: Record<string, string> = {
  only_fee: 'the money moved is the first part, and only a bank fee on an expense account may go beside it',
  left_first: 'the side that left is coded first: it names no line of the other account',
  wrong_way: 'the amount moved goes the same way as the line: money in for a line of money in, money out for money out',
  answered: 'the other side of this transfer is coded. Take that back first',
  already_reversed: 'the ledger already has this as taken back, and will not do it twice. Tell the person who runs the server',
  coded: 'this line is coded already. To change it, take the coding back first',
  excluded: 'this line is left out',
  held: 'this line is held as a possible duplicate',
  gone: 'the bank no longer has this line',
  no_line: 'this line is no longer there',
  before_start: 'this line is dated before the bank account starts in the books',
  no_amount: 'a line of zero takes no coding',
  bad_contact: 'the name is 1 to 200 ordinary characters',
  bad_note: 'the note is one line of at most 500 ordinary characters',
  no_contact: 'there is no such contact',
  unknown_account: 'no account has this code',
  account: 'this account cannot be used here. Choose another',
  account_stopped: 'this account is not in use. Choose another, or press Use again for it on Settings, Chart of accounts',
  unknown_document: 'this invoice or bill is no longer open',
  entry_refused: 'the books do not hold this bill. See on the bill how its booking stands',
  twice: 'the same invoice or bill is in two parts',
  bad_amount: 'enter an amount such as 1234.50, not zero, with no more decimals than the currency has',
  outstanding: 'this is more than is still owed on the invoice or bill, or the wrong way round. Change the amount',
  paid_already: 'this invoice or bill is paid already',
  opening_gst: openingGstWords,
  sum: 'the parts do not add up to the line',
  'tax-reason': 'choose the reason that goes with this GST code',
  supply_info: 'for a purchase with tax, say whether the tax invoice is held, or on money coming back whether you claimed its GST',
  'not-registered': 'no GST code applies on this date',
  no_rate: noRate(),
  unsettled: 'the booking before it is still on its way to the ledger. Try again in a moment',
  overdrawn: 'the account does not hold this much. Code the money that came into it first',
  too_large: 'this amount is too large to work out in NZ dollars',
  spent: 'some of this money has been paid out since. Take those payments back first',
  refunded: 'money paid here has been refunded since. Take the refund back first',
  period_locked: 'the books are closed for this date',
  book_on: 'what is closed has changed. Look at what will be booked again',
  plan_changed: 'what would be booked has changed. Look again before booking',
  reason: 'a reason is 1 to 200 characters',
  not_coded: 'this line is no longer coded this way',
  'not-built': 'this cannot be done yet',
  same_account: 'this line is of that account. Choose your other account',
  other_currency: 'the two accounts have different currencies. Record this as a conversion instead',
  no_other_side: 'that line is no longer waiting as the other side. Choose again',
  which_side: 'more than one transfer could be the other side of this one. Say which above',
  coding_pending: 'the coding is not booked yet. Take it back once it is',
  not_booked: 'the ledger holds a different booking, so there is nothing to take back here. Tell the person who runs the server',
  written_off: 'GST of this coding is written off. Undo the write-off on the bill first',
  credit_adjusted: 'a credit note has changed the GST of this coding. Undo the credit note on the bill first',
  conflicted: 'nothing was taken back: the books hold another entry where the reversal would go. The person who runs the server has to look, and trying again does not help',
  not_held: 'this line is no longer held',
  not_the_same: 'that line can no longer be the same one. Look again',
  proposal_changed: 'this proposal is no longer waiting',
  connection_ended: 'the assistant’s connection has ended. Reject this, or code the line yourself',
  assistant_not_allowed: 'this assistant is no longer allowed. Reject this, or code the line yourself',
  books_moved: 'the books have changed since this was prepared. Reject it, or ask the assistant to prepare it again',
};

export const transferFaults: Record<string, string> = {
  bad_parts: 'money moved between your own accounts is the whole line, in one part',
};

export const reportFaults: Record<string, string> = {
  too_many_months: 'A column for each month covers at most 12 months. Choose a shorter period.',
  too_large_for_months: 'The books are too large for a column for each month. Untick it and press Show.',
  no_months_in_imported_year: 'An imported year has no figures for each month. Untick the column for each month and press Show.',
  no_books: 'The books are not set up yet.',
  no_account: 'There is no account with this code.',
  date: 'This is not a date the books can use. Choose another date.',
  range: 'Choose a period of at most ten years that does not end before it starts.',
  before_opening: 'The books were not open yet then. Choose a later date.',
  imported_year: 'An imported year has no entries, so this report cannot be made for it. Choose a period after the imported years.',
  opening_split: 'This period splits the opening balances. Start at the start of that financial year, or after the opening date.',
  no_balance_date: 'The books have no balance date yet, so this period cannot be shown. A period within one financial year may work.',
  too_large: 'Too many documents are open to list at this day. Choose an earlier date.',
  page_token: 'The list has to be read again from the start. Press Show.',
};

export function faultWords(code: string, value?: string): string | undefined {
  if (code === 'no_role' || code === 'no_tax_account') return booksNeed(value);
  if (code === 'no_rate') return noRate(value);
  if (code === 'side_not_coded') return sideNotCoded(value);
  return Object.hasOwn(codingFaults, code) ? codingFaults[code] : undefined;
}
