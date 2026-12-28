import type { BillDraftLine, InvoiceApprovalRefusal, InvoiceDraftFields } from '../../../../libs/api/src/routes.ts';
import { invoiceMustShow } from '../countries/nz/invoice.ts';
import { saleEntry, typedKey, type Entry } from '../invoices/booking.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { gstOf, judgeBasics, judgeTax, type BillContext, type BillLine, type Report } from './approval.ts';

export type SaleContext = Pick<BillContext, 'currency' | 'openingDate' | 'accounts' | 'country' | 'settingsAt'> & {
  control: { receivable: string; taxPending: string; tax?: string };
};

export type TypedSale = {
  party: string;
  date: string;
  dueDate: string | null;
  currency: string;
  lines: BillLine[];
  total: bigint;
  entry: Entry;
  taxDue: 'issued' | 'paid';
};

type Stop = Refusal & { code: InvoiceApprovalRefusal };

function judgeHeader({ customer, date, dueDate, currency, lines }: InvoiceDraftFields, context: SaleContext): Stop[] {
  const problems: Stop[] = [];
  const bad = (column: string, code: InvoiceApprovalRefusal, message: string) => void problems.push({ code, column, message });
  if (!customer?.trim()) bad('customer', 'customer', 'an invoice names its customer');
  if (!date) bad('date', 'date', 'an invoice has a date');
  else if (context.openingDate && date <= context.openingDate) {
    bad('date', 'before_opening', `an invoice is dated after the opening date ${context.openingDate}: an unpaid older one is an open item`);
  }
  if (date && dueDate && dueDate < date) bad('dueDate', 'due_date', 'a due date is not before the date');
  if (currency && currency !== context.currency) bad('currency', 'not-built', 'an invoice in another currency is not built');
  if (!lines.length) bad('lines', 'lines', 'an invoice has at least one line');
  return problems;
}

export function bookSale(id: string, fields: InvoiceDraftFields, reachable: boolean, context: SaleContext): TypedSale | Refused {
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
  const shown = invoiceMustShow({ minor: total, currency: context.currency }, settings !== undefined);
  if ('refused' in shown) return shown;
  if (shown.includes('buyer_contact') && !reachable) {
    problems.push({ code: 'buyer_contact', column: 'customer', message: 'a tax invoice this large shows an address or email of the customer: add one to the contact' });
  }
  if (problems.length) return refused(...problems);
  const gst = gstOf('invoice', settings, context);
  if ('refused' in gst) return gst;
  const { receivable } = context.control;
  const tax = lines.reduce((sum, line) => sum + line.tax, 0n);
  const sold = lines.map(({ account, net }): [string, bigint] => [account, net]);
  return {
    party: fields.customer!.trim(),
    date,
    dueDate: fields.dueDate,
    currency: context.currency,
    lines,
    total,
    taxDue: gst.taxDue,
    entry: saleEntry(typedKey(id), date, { receivable, taxPending: gst.account }, sold, tax),
  };
}
