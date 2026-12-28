import { refusalWords } from '../journals/journals-texts.ts';
import { codeToTell } from '../../../../../libs/api/src/refusals.ts';
import type { ApiError } from '../api.ts';
import type { AppliedRate } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure, numbered } from '../../../../../libs/web/src/format.ts';
import type { CodingChoices, CodingPlan } from './coding-api.ts';
import { foreignDecimals, type Entered, type FilledFrom, type Unfinished } from './parts-draft.ts';
import { booksNeed, openingGstWords } from '../missing-role-texts.ts';

type Words = (code: string, row?: number) => string | undefined;

export const filledText = (from: FilledFrom, thisYear: number) => {
  const source = 'usual' in from ? `Usual for ${from.usual}` : `GST code as last used with this account, on ${formatDay(from.date, thisYear)}${from.text && `: ${from.text}`}`;
  return `${source}. Change it if this one differs.`;
};

export const againText = (from: { readonly date: string; readonly text: string }, thisYear: number) =>
  `Filled in as coded last time, on ${formatDay(from.date, thisYear)}${from.text && `: ${from.text}`}. Change what differs.`;

export const offerText = (from: { readonly date: string; readonly text: string; readonly account: string }, thisYear: number) =>
  `Code it as on ${formatDay(from.date, thisYear)}: ${from.text}, ${from.account}`;

export const shareRefused = 'A share is more than 0% and less than 100%.';

export const claimedQuestion = 'Did you claim the GST on this purchase?';

export const notTakenBack = (refusal: string | null) => refusal?.startsWith('ALREADY_REVERSED')
  ? 'The ledger already has the opposite entry, but the line still shows as coded. Tell the person who runs the server.'
  : [`It could not be taken back: ${refusalWords(refusal ?? '')}. The line is still coded.`, codeToTell(refusal)].filter(Boolean).join(' ');

const missing = {
  pays: 'choose an account, an invoice or a bill',
  amount: 'enter an amount',
  settles: 'enter how much of the invoice or bill this pays, in its own currency',
  tax: 'choose a GST code',
  payout: 'choose what the gateway paid out',
  taken: 'enter how much was taken out of the gateway',
  fee: 'enter the fee as an amount, or leave it empty',
  feeAccount: 'choose the account for the fee',
};

const currencies: Record<string, string> = { USD: 'US dollars', EUR: 'euros' };

export const currencyName = (code: string) => currencies[code] ?? code;

const sentence = (words: string, row: number | undefined) => (row === undefined ? `${words[0]!.toUpperCase()}${words.slice(1)}.` : `Part ${row}: ${words}.`);

export function unfinishedText(unfinished: Unfinished, decimals: number, split: boolean): string {
  if ('left' in unfinished) {
    const { left } = unfinished;
    const figure = formatFigure(String(left < 0n ? -left : left), decimals);
    return `The parts do not add up to the line: ${figure} ${left < 0n ? 'too much' : 'is left'}.`;
  }
  return sentence(missing[unfinished.field], split ? unfinished.row : undefined);
}

const noRate = (currency = '') => `there is no ${currency && `${currency} `}exchange rate for this date. Add the rate in Settings, Exchange rates`;

const faults: Record<string, string> = {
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
  unsettled: 'money that came into this account has not reached the books yet. Ask the person who runs the server',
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

const transferFaults: Record<string, string> = {
  bad_parts: 'money moved between your own accounts is the whole line, in one part',
  'not-built': 'money between two accounts in the same foreign currency cannot be recorded as a transfer yet',
};

export function partWords(choices: CodingChoices, parts: readonly Entered[]): Words {
  const outside = outsideOnly(choices, parts);
  const moves = parts.some(({ pays }) => pays && 'transfer' in pays);
  const ours = (code: string) => moves && Object.hasOwn(transferFaults, code) && (code === 'bad_parts') === parts.length > 1;
  return (code, row) => (ours(code) ? transferFaults[code] : outside(code, row));
}

type Transfers = NonNullable<CodingChoices['transfers']>;

const accountName = ({ accounts }: Transfers, code: string) => accounts.find((each) => each.code === code)?.name ?? code;

export function waitingSideText(transfers: Transfers, { account, date }: Transfers['waiting'][number], line: bigint, thisYear: number): string {
  const way = line < 0n ? 'to' : 'from';
  return `This looks like the other side of the transfer of ${formatDay(date, thisYear)} ${way} ${accountName(transfers, account)}.`;
}

export function codedSideText(transfers: Transfers, { account, date, coded }: Transfers['coded'][number], thisYear: number): string {
  const where = `on ${formatDay(date, thisYear)} in ${accountName(transfers, account)}`;
  return `A line of the same amount ${where} is coded to ${coded.code} ${coded.name}. If that was this transfer, code it again as one.`;
}

export function transferPlanText({ code, name, otherSide }: NonNullable<CodingPlan['transfer']>, thisYear: number): string {
  const account = `${code} ${name}`;
  if (otherSide === undefined) return `No line in ${account} is coded as the other side of this transfer yet.`;
  return `This is the other side of the transfer of ${formatDay(otherSide, thisYear)} in ${account}.`;
}

type Paid = { readonly kind: string; readonly number: string; readonly name?: string };

export function settledText({ kind, number, name }: Paid, settled: string, decimals: number, currency = ''): string {
  return `${BigInt(settled) < 0n ? 'Refunds' : 'Pays'} ${formatFigure(settled.replace(/^-/, ''), decimals)}${currency && ` ${currency}`} of ${name ?? numbered(kind, number)}`;
}

export function paidAbroadText({ kind, number, name }: Paid, settled: bigint, currency: string, line: bigint, home: string, decimals: number): string {
  const [abroad, ours] = [settled, line].map((each) => (each < 0n ? -each : each)) as [bigint, bigint];
  const figure = formatFigure(String(abroad), foreignDecimals);
  const paid = `Pays ${figure} ${currency} of ${name ?? numbered(kind, number)} with ${formatFigure(String(ours), decimals)} ${home}`;
  if (abroad === 0n) return `${paid}.`;
  const scaled = ours * 10n ** BigInt(4 + foreignDecimals - decimals);
  return `${paid}: 1 ${currency} = ${formatFigure(String((scaled + abroad / 2n) / abroad), 4)} ${home}.`;
}

export function differenceText({ amount, currency }: { readonly amount: string; readonly currency: string }, decimals: number): string {
  const size = formatFigure(amount.replace(/^-/, ''), decimals);
  return `Exchange ${amount.startsWith('-') ? 'loss' : 'gain'} of ${size} ${currency}`;
}

type Money = Parameters<typeof differenceText>[0];

export function preparedPaidText({ amount, exchange, ...paid }: Paid & { readonly amount: Money; readonly exchange?: Money }, line: string, decimals: number): string {
  const difference = exchange ? `. ${differenceText(exchange, decimals)}.` : '';
  return `${settledText(paid, amount.amount, decimals, amount.currency === line ? '' : amount.currency)}${difference}`;
}

export function shortRate(quoted: string): string {
  const [whole, fraction = ''] = quoted.split('.');
  return `${whole}.${fraction.replace(/0+$/, '').padEnd(4, '0')}`;
}

export function exchangeText({ quoted, quote, date, source }: AppliedRate, line: string, home: string | undefined, year: number): string {
  const [one, other] = quote === 'home_per_foreign' ? [line, home] : [home, line];
  const shown = shortRate(quoted);
  const rate = one && other ? `: 1 ${one} = ${shown} ${other}` : ` ${shown}`;
  return `Exchange rate of ${formatDay(date, year)}${rate} (${source}).`;
}

const coded = new Set(['tax', 'gateway_clearing']);

export function outsideOnly({ registered, accounts, taxCodes }: CodingChoices, parts: readonly Entered[]): Words {
  return (code, row = 0) => {
    const part = parts[row - 1];
    const pays = part?.pays;
    if (code !== 'account' || !registered || !pays || !('account' in pays) || part.tax === 'outside') return undefined;
    const role = accounts.find((account) => account.code === pays.account)?.role;
    const outside = taxCodes.find((each) => each.code === 'outside');
    return role && outside && coded.has(role) ? `this account takes only the GST code ${outside.label}` : undefined;
  };
}

function listed(error: ApiError, words: Words = () => undefined, split = true): string[] {
  return error.details.map(({ code, row, value }) => {
    const known = code === 'no_role' || code === 'no_tax_account' ? booksNeed(value) : Object.hasOwn(faults, code) ? faults[code]! : `the books do not take this. Tell the person who runs the server this code: ${code}`;
    const fault = words(code, row) ?? (code === 'no_rate' ? noRate(value) : known);
    return sentence(fault, split ? row : undefined);
  });
}

export function codingProblems(error: ApiError, saving: boolean, words?: Words, split?: boolean): string[] {
  const faulted = listed(error, words, split);
  if (faulted.length) return [...new Set(faulted)];
  if (error.status === 403) return ['You are not allowed to code bank lines.'];
  if (saving && error.retryable) return ['It is not known whether the line was booked. Press Book again: a line is never booked twice.'];
  if (error.status === 0) return ['The app is not answering. Check your connection.'];
  return ['The coding could not be checked. Try again.'];
}

export function heldProblems(error: ApiError): string[] {
  const faulted = listed(error);
  if (faulted.length) return faulted;
  if (error.status === 403) return ['You are not allowed to decide on held lines.'];
  if (error.retryable) return ['It is not known whether that was saved. Choose again: a line is never decided twice.'];
  return ['That could not be done. Try again.'];
}

export function leaveProblems(error: ApiError, leaving: boolean): string[] {
  const faulted = listed(error);
  if (faulted.length) return faulted;
  if (error.status === 403) return [`You are not allowed to ${leaving ? 'leave lines out' : 'put lines back'}.`];
  if (error.retryable) return ['It is not known whether that was saved. Press the button again: it does no harm twice.'];
  return ['That could not be done. Try again.'];
}

export function undoProblems(error: ApiError, sent = true): string[] {
  const faulted = listed(error);
  if (faulted.length) return faulted;
  if (error.status === 403) return ['You are not allowed to take a coding back.'];
  if (error.retryable && !sent) return ['Nothing was taken back. Press Take back again.'];
  if (error.retryable) return ['It is not known whether it was taken back. Press Take back again: it is never taken back twice.'];
  if (error.status === 0) return ['The app is not answering. Check your connection.'];
  return ['The coding could not be taken back. Try again.'];
}

const neitherSaleNorPurchase = new Set(['exempt', 'outside']);

export function taxedText(label: string, { code, tax, net }: { code: string; tax: string; net: string }, paidOut: boolean, decimals: number): string {
  const shown = (amount: string) => formatFigure(paidOut && neitherSaleNorPurchase.has(code) ? String(-BigInt(amount)) : amount, decimals);
  return `${label}: ${shown(tax)} tax on ${shown(net)}`;
}
