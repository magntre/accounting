import { refusalWords } from '../journals/journals-texts.ts';
import { codeToTell, refusalReason } from '../../../../../libs/api/src/refusals.ts';
import { today } from '../reports/report-texts.ts';
import type { ApiError } from '../api.ts';
import type { AppliedRate } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure, numbered } from '../../../../../libs/web/src/format.ts';
import type { CodingChoices, CodingPlan } from './coding-api.ts';
import { foreignDecimals, type Entered, type FilledFrom, type Unfinished } from './parts-draft.ts';
import { faultWords, transferFaults } from '../../../../../libs/api/src/refusal-words.ts';

type Words = (code: string, row?: number) => string | undefined;

export const filledText = (from: FilledFrom, thisYear: number) => {
  const source = 'usual' in from ? `Usual for ${from.usual}` : `GST code as last used with this account, on ${formatDay(from.date, thisYear)}${from.text && `: ${from.text}`}`;
  return `${source}. Change it if this one differs.`;
};

export const againText = (from: { readonly date: string; readonly text: string }, thisYear: number) =>
  `Filled in as coded last time, on ${formatDay(from.date, thisYear)}${from.text && `: ${from.text}`}. Change what differs.`;

type Earlier = NonNullable<CodingChoices['earlier']>;

export function earlierText({ refused, parts }: Earlier, lost: readonly string[], timeZone: string, thisYear: number): string {
  const day = (date: string) => formatDay(date, thisYear);
  const tried = refused && `Refused on ${day(today(timeZone, new Date(refused.at)))}: ${refusalReason(refused.refusal, day)}.`;
  const filled = parts
    ? `Filled in from the coding that was ${refused ? 'refused' : 'taken back'}.`
    : `What was ${refused ? 'tried' : 'taken back'} cannot be filled in here: choose it again.`;
  const empty = lost.length ? `Left empty, as ${lost.length > 1 ? 'they' : 'it'} cannot be chosen now: ${lost.join(', ')}.` : '';
  return [tried, filled, empty, tried && codeToTell(refused?.refusal)].filter(Boolean).join(' ');
}

export const changedText = (left: bigint | undefined, decimals: number) =>
  left === undefined ? '' : ['The bank changed this line since.', left ? unfinishedText({ left }, decimals, true) : ''].filter(Boolean).join(' ');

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

export function transferPlanText({ code, name, otherSide, stillOnTheWay }: NonNullable<CodingPlan['transfer']>, thisYear: number): string {
  const account = `${code} ${name}`;
  if (otherSide === undefined) return `No line in ${account} is coded as the other side of this transfer yet.`;
  const transfer = `the transfer of ${formatDay(otherSide, thisYear)} in ${account}`;
  if (!stillOnTheWay) return `This is the other side of ${transfer}.`;
  const { amount, currency } = stillOnTheWay;
  return `This is part of ${transfer}. ${currency} ${formatFigure(amount, foreignDecimals)} is still on the way after it.`;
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
    const fault = words(code, row) ?? faultWords(code, value) ?? `the books do not take this. Tell the person who runs the server this code: ${code}`;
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

export const stillWaiting = (problems: readonly string[], waiting: boolean | undefined, gaveUp: boolean): readonly string[] =>
  waiting && gaveUp ? ['The booking before it is still on its way to the ledger. Ask the person who runs the server.'] : problems;

export const onItsWay = ({ details }: ApiError): boolean => details.length > 0 && details.every(({ code }) => code === 'unsettled');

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
