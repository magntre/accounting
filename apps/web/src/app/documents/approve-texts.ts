import type { InvoicePlan, Money } from '../../../../../libs/api/src/routes.ts';
import type { ErrorDetail } from '../../../../../libs/web/src/errors.ts';
import { apart, calledBy, formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { BillPlan } from './drafts-api.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';

export type Twice = { text: string; bill?: string; invoice?: string };
export type NotApproved = { changed: boolean; said: string[]; twice: Twice[]; unrated?: true; asks?: true };
export type Looked = { readonly currency: string | null; readonly dated: string; readonly invoice?: true };
export type Preview<Plan extends BillPlan = BillPlan> =
  | { readonly kind: 'asking' | 'changed' }
  | { readonly kind: 'failed'; readonly reference: string }
  | { readonly kind: 'refused'; readonly said: string[]; readonly unrated?: true; readonly asks?: true }
  | { readonly kind: 'ready'; readonly plan: Plan };

const words: Readonly<Record<string, readonly [whole: string, line?: string]>> = {
  supplier: ['The draft names no supplier.'],
  number: ['The draft has no bill number.'],
  date: ['The draft has no bill date.'],
  before_opening: ['The bill is dated on or before the opening date of the books. A bill from before then that is still unpaid belongs in Settings, Unpaid invoices and bills.'],
  due_date: ['The due date is before the bill date.'],
  lines: ['The draft has no lines.'],
  total: ['A bill must total more than zero.'],
  bill_exists: ['This supplier already has a bill with this number. Open it under Bills, and change the number only if this is a different bill.'],
  supply_info: ['Say whether you hold the tax invoice.'],
  account: ['A line has no account a bill can use.', 'has no account a bill can use.'],
  account_stopped: ['A line names an account that is not in use.', 'names an account that is not in use.'],
  amount: ['A line has no amount.', 'has no amount, or an amount of zero.'],
  'not-registered': ['The business is not registered for tax on the bill date.', 'has a GST code or tax, but the business is not registered for tax on the bill date.'],
  tax_code: ['A line needs a GST code for a purchase.', 'needs a GST code for a purchase.'],
  'unknown-tax-code': ['A line needs a GST code for a purchase.', 'needs a GST code for a purchase.'],
  'tax-reason': ['A line has a GST code a bill cannot use.', 'has a GST code a bill cannot use.'],
  tax_amount: ['A line has a GST amount that does not fit its GST code.', 'has a GST amount that does not fit its GST code.'],
  'not-built': ['This kind of tax cannot be booked yet.', 'has a kind of tax that cannot be booked yet.'],
  no_books: ['The books are not set up yet.'],
  period_locked: ['The books are now closed for this date. Check the day and approve again.'],
  book_on: ['What is closed has changed since you looked. Check the day and approve again.'],
  too_large: ['The amounts are too large to book.', 'has an amount that is too large to book.'],
  'filing-months': ['The GST settings cannot be used on the bill date. Ask the person who runs the server.'],
  month: ['The GST settings cannot be used on the bill date. Ask the person who runs the server.'],
};

const invoiceWords: typeof words = {
  customer: ['The draft names no customer.'],
  date: ['The draft has no invoice date.'],
  before_opening: ['The invoice is dated on or before the opening date of the books. An invoice from before then that is still unpaid belongs in Settings, Unpaid invoices and bills.'],
  due_date: ['The due date is before the invoice date.'],
  money_from: ['\u201cMoney received before this date\u201d must be a day before the invoice date and after the opening date of the books.'],
  total: ['An invoice must total more than zero.'],
  buyer_contact: ['A tax invoice this large shows the customer\u2019s address or email. Give one below.'],
  email_form: ['This does not look like an email address.'],
  address_lines: ['An address is at most six lines of 200 characters.'],
  account: ['A line has no account an invoice can use.', 'has no account an invoice can use.'],
  'not-registered': ['The business is not registered for tax on the invoice date.', 'has a GST code or tax, but the business is not registered for tax on the invoice date.'],
  tax_code: ['A line needs a GST code for a sale.', 'needs a GST code for a sale.'],
  'unknown-tax-code': ['A line needs a GST code for a sale.', 'needs a GST code for a sale.'],
  'tax-reason': ['A line is zero-rated and does not say why. Choose the reason on the line.', 'is zero-rated and does not say why. Choose the reason on the line.'],
  'not-built': ['Only invoices in EUR, USD and the currency of your books can be approved.', 'has a kind of tax that cannot be booked yet.'],
  'filing-months': ['The GST settings cannot be used on the invoice date. Ask the person who runs the server.'],
  month: ['The GST settings cannot be used on the invoice date. Ask the person who runs the server.'],
};

const buyerAsked = ({ code, value }: ErrorDetail) => (code === 'buyer_contact' && value !== 'from_sender') || code === 'email_form' || code === 'address_lines';

const likely: Readonly<Record<string, string>> = {
  likely_invoice: 'This customer has another invoice for the same amount.',
  likely_coded: 'A bank line around this date is already coded as a purchase of the same amount.',
  likely_bill: 'This supplier has another bill for the same amount.',
};

function twice(found: readonly { code: string; value?: string; on?: string; text: string }[]): Twice[] {
  const bills = apart(found.map(({ code, on }) => (on ? calledBy('bill', '', on, new Date().getFullYear()) : '')));
  return found.map(({ code, value, on, text }, at) => ({ text: !on ? text : code === 'likely_invoice' ? `${text.slice(0, -1)}, dated ${formatDay(on, new Date().getFullYear())}.` : `${text.slice(0, -1)}: ${bills[at]}.`, ...(code === 'likely_bill' && { bill: value }), ...(code === 'likely_invoice' && { invoice: value }) }));
}

function sentence({ code, row, column, value }: ErrorDetail, { currency, dated, invoice }: Looked): string {
  if (code === 'no_role' || code === 'no_chart') return booksNeedSentence(value);
  if (code === 'buyer_contact' && value === 'from_sender') return 'A tax invoice this large shows the customer\u2019s address or email. This customer comes from another system: add one there, then approve.';
  if (code === 'no_rate') return `There is no exchange rate for ${currency} on ${dated}. Add the rate in Settings, Exchange rates.`;
  if (code === 'not-built' && column === 'currency' && !invoice) {
    return `A bill in ${currency} cannot be booked. Bills in EUR, USD and the currency of your books can.`;
  }
  const known = invoice && Object.hasOwn(invoiceWords, code) ? invoiceWords[code] : Object.hasOwn(words, code) ? words[code] : undefined;
  if (!known) return row ? `Line ${row} could not be accepted.` : 'This could not be accepted.';
  const [whole, line] = known;
  return row && line ? `Line ${row} ${line}` : whole;
}

export function notApproved(error: ApiError, looked: Looked): NotApproved {
  const nothing = { changed: false, said: [], twice: [] };
  if (error.details.length) {
    const asks = ({ code }: ErrorDetail) => Object.hasOwn(likely, code);
    if (error.details.every(asks)) {
      return { ...nothing, twice: twice(error.details.map((detail) => ({ ...detail, text: likely[detail.code]! }))) };
    }
    const said = [...new Set(error.details.filter((detail) => !asks(detail)).map((detail) => sentence(detail, looked)))];
    return {
      ...nothing,
      said,
      ...(error.details.some(({ code }) => code === 'no_rate') && { unrated: true as const }),
      ...(error.details.some(buyerAsked) && { asks: true as const }),
    };
  }
  if (error.code === 'conflict') return { ...nothing, changed: true };
  if (error.code === 'too_large') return { ...nothing, said: [words['too_large']![0]] };
  if (error.status === 403) return { ...nothing, said: [`You are not allowed to approve ${looked.invoice ? 'invoices' : 'bills'}.`] };
  if (error.retryable) return { ...nothing, said: [`It may not have been approved. Press Approve again: ${looked.invoice ? 'an invoice' : 'a bill'} is only booked once.`] };
  return { ...nothing, said: ['It could not be approved. Nothing was booked.'] };
}

export const warned = (warnings: BillPlan['warnings']): Twice[] =>
  twice(warnings.map((warning) => ({ ...warning, text: Object.hasOwn(likely, warning.code) ? likely[warning.code]! : warning.message })));

export const lockChanged = (error: ApiError) => error.details.some(({ code }) => code === 'period_locked' || code === 'book_on');

export const rateToAdd = (unrated: boolean, { currency, date }: { currency: string | null; date: string | null }, mayRead: boolean) =>
  unrated && mayRead ? { currency, date } : null;

export function unplanned(error: ApiError, looked: Looked): Exclude<Preview, { kind: 'ready' }> {
  if (!error.details.length && error.code === 'conflict') return { kind: 'changed' };
  if (!error.details.length && error.code !== 'too_large' && error.status !== 403) return { kind: 'failed', reference: error.requestId };
  const { said, unrated, asks } = notApproved(error, looked);
  return { kind: 'refused', said, ...(unrated && { unrated }), ...(asks && { asks }) };
}

export function taxed({ net, tax }: BillPlan['tax'][number], home: string, decimals: number): string {
  const currency = net.currency === home ? '' : `${net.currency} `;
  return `${currency}${formatFigure(tax.amount, decimals)} tax on ${currency}${formatFigure(net.amount, decimals)}`;
}

export function owedInBooks({ total, inBooks }: Pick<BillPlan, 'total'> & Pick<InvoicePlan, 'inBooks'>, decimals: number): string {
  if (!inBooks) return '';
  const said = (money: Money) => `${money.currency} ${formatFigure(money.amount, decimals)}`;
  const gst = inBooks.tax.amount === '0' ? '' : `, of which GST ${formatFigure(inBooks.tax.amount, decimals)}`;
  return `Your customer owes ${said(total)}. The books count it as ${said(inBooks.total)}${gst}.`;
}
