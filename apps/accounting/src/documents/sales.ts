import type { BillDraftLine, InvoiceApprovalRefusal, InvoiceBuyer, InvoiceDraftFields } from '../../../../libs/api/src/routes.ts';
import { invoiceMustShow } from '../countries/nz/invoice.ts';
import type { Stored } from '../fx/guard.ts';
import { atHome, entry, saleEntry, typedKey, type Entry } from '../invoices/booking.ts';
import { badDetail, looksLikeEmail } from '../invoices/contacts.ts';
import { foreignCurrencies } from '../money.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { gstOf, judgeBasics, judgeTax, type BillContext, type BillLine, type ForeignBill, type Report } from './approval.ts';

export type SaleContext = Pick<BillContext, 'currency' | 'openingDate' | 'accounts' | 'country' | 'settingsAt' | 'foreign'> & {
  control: { receivable: string; taxPending?: string; tax?: string };
};

export type TypedSale = {
  party: string;
  date: string;
  dueDate: string | null;
  currency: string;
  lines: BillLine[];
  rate?: Stored;
  total: bigint;
  inBooks?: { currency: string; total: bigint; tax: bigint };
  entry: Entry;
  taxDue: 'issued' | 'paid';
  showsBuyerContact: boolean;
};

export type Reach = { has: boolean; sender: boolean; given: boolean };

type Stop = Refusal & { code: InvoiceApprovalRefusal };

function judgeHeader({ customer, date, dueDate, currency, lines, moneyFrom }: InvoiceDraftFields, context: SaleContext): Stop[] {
  const problems: Stop[] = [];
  const bad = (column: string, code: InvoiceApprovalRefusal, message: string, value?: string) =>
    void problems.push({ code, column, message, ...(value && { value }) });
  if (!customer?.trim()) bad('customer', 'customer', 'an invoice names its customer');
  if (!date) bad('date', 'date', 'an invoice has a date');
  else if (context.openingDate && date <= context.openingDate) {
    bad('date', 'before_opening', `an invoice is dated after the opening date ${context.openingDate}: an unpaid older one is an open item`);
  }
  if (date && dueDate && dueDate < date) bad('dueDate', 'due_date', 'a due date is not before the date');
  if (moneyFrom) {
    const early = (message: string) => bad('moneyFrom', 'money_from', message);
    if (!currency || currency === context.currency) early('only an invoice in another currency takes the day money was first received');
    else if (date && moneyFrom >= date) early('money was first received before the invoice date, or leave that day empty');
    else if (context.openingDate && moneyFrom <= context.openingDate) early(`money received by the opening date ${context.openingDate} belongs to an open item`);
  }
  if (currency && currency !== context.currency && currency !== context.foreign?.currency) {
    if (!foreignCurrencies.includes(currency)) bad('currency', 'not-built', 'an invoice in this currency is not built');
    else if (date) bad('currency', 'no_rate', `there is no exchange rate for ${currency} on ${moneyFrom ?? date}`, currency);
  }
  if (!lines.length) bad('lines', 'lines', 'an invoice has at least one line');
  return problems;
}

export function readBuyer({ email, addressLines }: InvoiceBuyer): InvoiceBuyer | Refused | undefined {
  const buyer = { email: email.trim(), addressLines: addressLines.map((line) => line.trim()).filter(Boolean) };
  const field = badDetail({ ...buyer, name: 'buyer', country: '', taxNumber: '' });
  if (field === 'address_lines') return refused<InvoiceApprovalRefusal>({ code: 'address_lines', column: 'buyer', message: 'an address is at most six lines of 200 characters' });
  if (field || (buyer.email && !looksLikeEmail(buyer.email))) {
    return refused<InvoiceApprovalRefusal>({ code: 'email_form', column: 'buyer', message: 'this does not look like an email address' });
  }
  return buyer.email || buyer.addressLines.length ? buyer : undefined;
}

export function bookSale(id: string, fields: InvoiceDraftFields, reach: Reach, context: SaleContext): TypedSale | Refused {
  const problems = judgeHeader(fields, context);
  const { date } = fields;
  if (!date || problems.length) return refusedAll(problems);
  const settings = context.settingsAt(date);
  if (settings && 'refused' in settings) return settings;
  const accounts = new Map(context.accounts.map((account) => [account.code, account]));
  const amountOf = ({ amount }: BillDraftLine) => BigInt(amount ?? 0);
  const total = fields.lines.reduce((sum, line) => sum + amountOf(line), 0n);
  const lines: BillLine[] = [];
  for (const [index, line] of fields.lines.entries()) {
    const bad: Report = (column, code, message) => void problems.push({ code, row: index + 1, column, message });
    const basics = judgeBasics(line, accounts, bad);
    if (!basics) continue;
    const taxed = judgeTax('sale', line, basics.amount, total, date, context, settings, bad);
    if (taxed) lines.push({ ...taxed, account: basics.account.id, supplyInfo: null, reason: taxed.code === null ? undefined : line.taxReason, description: line.description });
  }
  if (total <= 0n) problems.push({ code: 'total', column: 'lines', message: 'an invoice totals more than zero' });
  const { foreign } = context;
  const homeTotal = foreign ? foreign.toHome(total) : total;
  const home = foreign && atHome(lines, foreign.toHome);
  const tooLarge = { code: 'too_large', column: 'lines', message: 'the home value of the invoice is too large' } as const;
  if (homeTotal === undefined || (foreign && !home)) return refused<InvoiceApprovalRefusal>(tooLarge);
  const shown = invoiceMustShow({ minor: homeTotal, currency: context.currency }, settings !== undefined);
  if ('refused' in shown) return shown;
  const showsBuyerContact = shown.includes('buyer_contact');
  if (showsBuyerContact && !reach.has && (reach.sender || !reach.given)) {
    const sender = reach.sender ? { value: 'from_sender' } : {};
    problems.push({ code: 'buyer_contact', column: 'customer', ...sender, message: 'a tax invoice this large shows an address or email of the customer' });
  }
  if (problems.length) return refused(...problems);
  const gst = gstOf('invoice', settings, context);
  if ('refused' in gst) return gst;
  const { receivable } = context.control;
  const booked = home ? lines.map((line, index) => ({ ...line, home: home[index]! })) : lines;
  const sold = booked.map(({ account, net, home }): [string, bigint] => [account, (home ?? { net }).net]);
  const tax = booked.reduce((sum, { tax, home }) => sum + (home ?? { tax }).tax, 0n);
  return {
    party: fields.customer!.trim(),
    date,
    dueDate: fields.dueDate,
    currency: foreign?.currency ?? context.currency,
    lines: booked,
    rate: foreign?.rate,
    total,
    inBooks: foreign && { currency: context.currency, total: homeTotal, tax },
    taxDue: gst.taxDue,
    entry: foreign
      ? entry(typedKey(id), date, [
          [receivable, total],
          [foreign.clearing, -total],
          [foreign.clearing, homeTotal, context.currency],
          ...sold.map(([account, net]): [string, bigint, string] => [account, -net, context.currency]),
          [gst.account, -tax, context.currency],
        ])
      : saleEntry(typedKey(id), date, { receivable, taxPending: gst.account }, sold, tax),
    showsBuyerContact,
  };
}
