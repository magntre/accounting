import type { ApiError } from '../api.ts';
import { booksNeed } from '../missing-role-texts.ts';

const fix = 'Correct it where it was made: the corrected copy is looked at again when it is sent.';

const reasons: Record<string, string> = {
  BAD_VALUE: `Something in it cannot be read. Check its number, dates and amounts. ${fix}`,
  CREDIT_NOT_SUPPORTED: 'It has a credit note or credit applied, which cannot be taken in yet. If the invoice is already in your books, enter the same credit note on it and record the refund if money went back, unless they are there already, then Dismiss this.',
  REFUND_NOT_SUPPORTED: 'It has a refund, which cannot be taken in yet.',
  FEE_NOT_SUPPORTED: 'A fee was taken from a payment, which cannot be taken in yet.',
  CURRENCY_OFF: 'It is in a currency the books do not know.',
  LINES_TOTAL: `Its lines do not add up to its total. ${fix}`,
  TAX_RATE: `The tax on a line is not at the standard rate. ${fix}`,
  NO_TAX_REASON: `A line has no tax and does not say why. ${fix}`,
  PAYMENT_ID_IN_USE: `Another payment already has the id of one of its payments. ${fix}`,
  NO_APPLIED_AMOUNT: `A payment in another currency does not say how much of the invoice it paid. ${fix}`,
  OVERPAID: `Its payments come to more than its total. ${fix}`,
  UNPAID_CLOSED: `It is marked as closed, but its payments come to less than its total. ${fix}`,
  NUMBER_IN_USE: 'Another invoice already has this number. If it is a different invoice, give it its own number where it was made.',
  UNKNOWN_GATEWAY: 'A payment came through a gateway that has no account here yet. Give it one in Settings, Payment gateways, then press Try to book it.',
  NO_RATE: 'There is no exchange rate for it yet, or a payment on it is in another currency. Add the rate in Settings, Exchange rates.',
  BEFORE_OPENING_UNMATCHED: 'It is dated before the opening balances and matches no invoice listed in them.',
  PAID_BEFORE_OPENING: 'Part of it was paid before these books start, and what is left matches no open invoice. It is not booked, so nothing is counted twice. Add what is still owing as an open invoice with the same number in Settings, Unpaid invoices and bills, then press Try to book it.',
  PAYMENT_REMOVED: 'A payment already booked is no longer on it. The books still hold the first version. If the sale was cancelled and the money went back, enter a credit note for the whole invoice and record the refund on it, unless they are there already, then Dismiss this.',
  CHANGED: 'It was changed after it was booked. The books still hold the first version. If only its total went down, enter a credit note for the difference on the invoice, unless it is there already, then Dismiss this.',
  DISMISSED_BEFORE: 'You left an earlier copy of this invoice out of the books. Book it only if this sale is not in your books yet, for example from a bank line.',
  PAYMENT_LEFT_OUT_BEFORE: 'A payment you left out has come again.',
  PERIOD_CLOSED: 'It is dated in a closed period.',
  LEDGER_REFUSED: 'The ledger refused it, so it is not booked yet and its payments wait. The reason is on the Refused bookings page. Once that is put right, press Try to book it.',
};

export const reasonWords = (reason: string): string => (Object.hasOwn(reasons, reason) ? reasons[reason]! : `The books do not take it. Tell the person who runs the server this code: ${reason}.`);

type Needed = { readonly gateway: string; readonly currency: string };
type Reasoned = { readonly reason: string; readonly booked: boolean; readonly dismissable: boolean; readonly gateways?: readonly Needed[] };

export function gatewaysNeeded(invoices: readonly Reasoned[]): Needed[] {
  const needed = invoices.filter(({ reason }) => reason === 'UNKNOWN_GATEWAY').flatMap(({ gateways = [] }) => gateways);
  return [...new Map(needed.map((one) => [`${one.gateway} ${one.currency}`, one])).values()];
}

function gatewayWords([first, ...rest]: readonly Needed[]): string {
  if (!rest.length) return `A payment came through the gateway code ${first!.gateway}, in ${first!.currency}, which has no account here yet. Give it one in Settings, Payment gateways, then press Try to book it.`;
  const named = [first!, ...rest].map(({ gateway, currency }) => `${gateway} in ${currency}`).join(', ');
  return `Payments came through gateway codes that have no account here yet: ${named}. Give each one in Settings, Payment gateways, then press Try to book it.`;
}

const paymentIsLate = ({ reason, booked, dismissable }: Reasoned) => reason === 'PERIOD_CLOSED' && booked && dismissable;

export function heldWords(first: Reasoned, ...rest: readonly Reasoned[]): string {
  const all = [first, ...rest];
  const needed = gatewaysNeeded(all);
  if (needed.length) return gatewayWords(needed);
  if (!all.some(paymentIsLate)) return reasonWords(first.reason);
  return all.every(paymentIsLate) ? 'Its payment is dated in a closed period.' : 'The invoice or its payment is dated in a closed period.';
}

export const lateEntryWords = (invoice: Reasoned, day: string) => `${paymentIsLate(invoice) ? 'The payment' : 'It'} is booked on ${day}, the first open day, and keeps its own date for GST.`;

export const dismissedWords = ({ number, booked }: { readonly number: string; readonly booked: boolean }) => {
  if (booked) return `The change to ${number || 'the invoice'} is dismissed. The invoice stays in the books as it was.`;
  return `${number ? `Invoice ${number}` : 'The invoice'} is dismissed. It is not booked.`;
};

export const dismissWords = 'Dismissing it books nothing: what is already in your books stays as it is. If it was never booked, it is left out of them, and no later copy of it is booked by itself.';

export const alikeWords = (numbers: readonly string[], own: string) =>
  `Check first: open invoice ${numbers.join(', ')} has the same customer and amount, or almost the same number. If it is this sale, remove it in Settings, Unpaid invoices and bills, add it again with the number ${own} and the amount still owing, then press the button here.`;

export const leftBeforeWords = (payments: readonly string[]) =>
  `You left payment ${payments.join(', ')} out before. It has come again with another amount or date.`;

export function leftAgainWords(again: number, all: number): string {
  const others = all - again;
  const [these, them] = again === 1 ? ['this payment', 'the payment'] : ['these payments', 'the payments'];
  const rest = others === 1 ? 'the other payment on it that is not' : `the ${others} other payments on it that are not`;
  const dismissed = others > 0 ? `${these} out again, and ${rest} in your books` : `${them} out again`;
  return `Try to book it takes everything new on the invoice, ${these} included. Dismiss leaves ${dismissed}.`;
}

export const leavesOutWords = (count: number) =>
  `Dismiss also leaves out ${count === 1 ? 'the payment' : `the ${count} payments`} on it that ${count === 1 ? 'is' : 'are'} not in your books. While the invoice still owes that much, one can be booked later with Book it after all on the invoice’s page.`;

export function batchDayWords(day: string, count: number): string {
  return count === 1
    ? `It is booked on ${day}, so the sale counts from that day. Only payments dated after the opening day are booked.`
    : `They are booked on ${day}, so each sale counts from that day. Only payments dated after the opening day are booked.`;
}

export const lateDayWords = (day: string, count: number) =>
  count === 1 ? `It is booked on ${day}, the first open day, and keeps its own date for GST.` : `They are booked on ${day}, the first open day, and keep their own dates for GST.`;

export const asideWords = (count: number) =>
  count === 1
    ? 'One that looks like an open invoice already entered is left for you to decide by itself.'
    : 'Those that look like an open invoice already entered are left for you to decide one by one.';

export const bookAllWords = (count: number, whole: boolean, day: string) =>
  count === 1 ? `Book this one on ${day}` : `Book ${whole ? 'all' : 'these'} ${count} on ${day}`;

export const neverHadWords = 'Book only sales your old system never had. One it did count is in your opening balances already: add it as an open invoice with the same number in Settings, Unpaid invoices and bills, then press the button here. Its payment is then taken against that invoice and no sale is booked again.';

export const leftWords = (count: number) =>
  count === 1
    ? '1 invoice from before your books started was left to the old system'
    : `${count} invoices from before your books started were left to the old system`;

const some = (names: readonly string[]) => names.join(', ');

export function batchWords(booked: readonly string[], held: readonly string[], gone: readonly string[], day: string | null, stopped: string | null, untried: readonly string[], matched: readonly string[] = []): string {
  const on = day === null ? '' : ` on ${day}`;
  const said = [
    booked.length ? `Booked${on}: ${some(booked)}.` : matched.length ? '' : 'Nothing was booked.',
    matched.length ? `Matched to open invoices already entered, with no sale booked again: ${some(matched)}.` : '',
    held.length ? `Still held: ${some(held)}.` : '',
    gone.length ? `Already booked or dismissed: ${some(gone)}.` : '',
    stopped ?? '',
    untried.length ? `Not tried: ${some(untried)}.` : '',
  ];
  return said.filter(Boolean).join(' ');
}

export const startingNote = (reason: string): string => (reason === 'PERIOD_CLOSED' ? 'Arrived late, dated in a closed period' : '');

export const noteProblem = (note: string): string | null => (note === '' || note.length > 500 ? 'Write a note of 1 to 500 characters first.' : null);

export function decideProblem(error: ApiError, number: string): string {
  const item = error.details.find(({ code }) => code === 'open_item_differs');
  if (item) return `It was not booked: open invoice ${number} has this number ${item.value}. Remove it in Settings, Unpaid invoices and bills, add it again as it should be, then press again.`;
  if (error.details.some(({ code }) => code === 'note')) return 'A note is 1 to 500 characters on one line.';
  const role = error.details.find(({ code }) => code === 'no_role');
  if (error.details.some(({ code }) => code === 'not_booked')) return 'It was not dismissed. The ledger refused its entry: press Try to book it once the cause is put right, or leave it out of the books if nothing is recorded on it.';
  if (role) return `It was not booked: ${booksNeed(role.value)}, then try again.`;
  if (error.details.some(({ code }) => code === 'gst_before_books')) {
    return 'It was not booked: its GST would belong to a period before these books, as the GST basis for its date is not the payments basis.';
  }
  if (error.status === 403) return 'You are not allowed to decide on held invoices.';
  if (error.retryable) return 'It is not known whether that was saved. Press the button again: an invoice is never booked twice.';
  return 'That could not be done. Try again.';
}

export function listProblem(error: ApiError): string {
  if (error.status === 403) return 'You are not allowed to see held invoices.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'The held invoices could not be read.';
}

export const leaveOutWords = ' Or leave it out of the books: nothing is booked or owed, and no later copy of it is booked by itself.';
