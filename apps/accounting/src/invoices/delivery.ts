import { createHash } from 'node:crypto';
import { isStandardTax } from '../countries/nz/tax.ts';
import { instantNotAhead, isDate } from '../dates.ts';
import { knownCurrency } from '../money.ts';
import { readContact, type Contact, type ContactRequest } from './contacts.ts';

type Money = { amount: string; currency: string } | null;
type Line = { description: string; net: Money; tax: Money; treatment: string | number; zero_rating_ground: string };
type Payment = { id: string; gateway: string; date: string; amount: Money; applied_amount: Money; fee: Money };
type Invoice = {
  id: string;
  number: string;
  billing_date: string;
  total: Money;
  tax_total: Money;
  closed: boolean;
  lines: Line[];
  due_date?: string;
};

type CreditNote = { id: string; number: string; date: string; lines: Line[] };
type AppliedCredit = { id: string; date: string; amount: Money };
type Refund = { id: string; gateway: string; date: string; amount: Money; applied_amount: Money };

export type DeliveryRequest = {
  contact: ContactRequest | null;
  invoice: Invoice | null;
  payments: Payment[];
  credit_notes: CreditNote[];
  applied_credits: AppliedCredit[];
  refunds: Refund[];
  sent_at: string;
};

export type HeldReason =
  | 'BAD_VALUE'
  | 'CREDIT_NOT_SUPPORTED'
  | 'REFUND_NOT_SUPPORTED'
  | 'FEE_NOT_SUPPORTED'
  | 'CURRENCY_OFF'
  | 'LINES_TOTAL'
  | 'TAX_RATE'
  | 'NO_TAX_REASON'
  | 'PAYMENT_ID_IN_USE'
  | 'NO_APPLIED_AMOUNT'
  | 'OVERPAID'
  | 'UNPAID_CLOSED';

export type Content = { hash: string; fields: string; closed: boolean; payments: Record<string, string> };

export type TaxTreatment = { code: 'standard_sale' | 'zero_sale' | 'exempt' | 'outside'; reason?: string };
export type SaleLine = TaxTreatment & { net: bigint; tax: bigint; description?: string };
export type SalePayment = { key: string; id: string; gateway: string; date: string; currency: string; applied: bigint };
export type Sale = { number: string; date: string; currency: string; lines: SaleLine[]; payments: SalePayment[] };

export type UnusableDueDate = 'not_a_day' | 'before_billing_date';

export type Delivery = {
  invoiceId: string;
  sentAt?: bigint;
  contact?: Contact;
  content: Content;
  held?: HeldReason;
  again?: string[];
  removed?: true;
  sale?: Sale;
  dueDate?: string;
  unusableDueDate?: UnusableDueDate;
};

export type SetAside = Readonly<Record<string, readonly string[]>>;

const identifier = /^[\x20-\x7e]{1,128}$/;
export const gatewayCode = /^[a-z0-9-]{1,32}$/;
const space = /[\p{Zs}\u2028\u2029\uFEFF]/u;
const invoiceNumber = /^\P{Cc}{1,50}$/u;
const description = /^\P{Cc}{1,500}$/u;
const wholeAmount = /^-?(0|[1-9][0-9]{0,14})$/;
const currencyCode = /^[A-Z]{3}$/;
const zeroReasons: Record<string, string> = {
  EXPORTED_SERVICES: 'service_to_non_resident',
  EXPORTED_GOODS: 'exported_goods',
  GOING_CONCERN: 'going_concern',
  LAND: 'land',
};
const grounds = [...Object.keys(zeroReasons), 'OTHER'];
const treatments = ['TAX_TREATMENT_ZERO_RATED', 'TAX_TREATMENT_EXEMPT', 'TAX_TREATMENT_OUTSIDE_SCOPE'];
const untreated = 'TAX_TREATMENT_UNSPECIFIED';

const minorOf = (money: Money) =>
  money && wholeAmount.test(money.amount) && currencyCode.test(money.currency) ? BigInt(money.amount) : undefined;
const amountKey = (money: Money) => money && [String(minorOf(money) ?? money.amount), money.currency];
const lineKey = (line: Line) => [
  line.description,
  amountKey(line.net),
  amountKey(line.tax),
  line.treatment,
  line.zero_rating_ground,
];
const anyOrder = <T>(items: T[], key: (item: T) => unknown) => items.map((item) => JSON.stringify(key(item))).sort();
const sum = (amounts: bigint[]) => amounts.reduce((total, amount) => total + amount, 0n);

function withoutEndSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && space.test(text[start]!)) start++;
  while (end > start && space.test(text[end - 1]!)) end--;
  return text.slice(start, end);
}

const paymentKey = ({ gateway, id }: Payment) => JSON.stringify([gateway, id]);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const termsOf = (p: Payment) => [p.date, amountKey(p.amount), amountKey(p.applied_amount ?? p.amount), amountKey(p.fee)];
const appliedOf = (p: Payment) => p.applied_amount ?? p.amount;

export function readPayments({ invoice, payments }: DeliveryRequest) {
  return payments.flatMap((payment) => {
    const { id, gateway, date } = payment;
    const applied = appliedOf(payment);
    const amount = minorOf(applied) ?? 0n;
    if (!identifier.test(id) || !gatewayCode.test(gateway) || !isDate(date) || amount <= 0n) return [];
    if (applied!.currency !== invoice?.total?.currency) return [];
    return [{ key: paymentKey(payment), terms: digest(termsOf(payment)), id, date, amount: String(amount), currency: applied!.currency }];
  });
}

function contentOf(request: DeliveryRequest, invoice: Invoice, number: string): Content {
  const fields = [
    invoice.id,
    number,
    invoice.billing_date,
    amountKey(invoice.total),
    amountKey(invoice.tax_total),
    invoice.lines.map(lineKey),
  ];
  const payments = request.payments.map((payment) => ({ key: paymentKey(payment), terms: termsOf(payment) }));
  const hash = digest([
    fields,
    invoice.closed,
    anyOrder(payments, ({ key, terms }) => [key, terms]),
    anyOrder(request.credit_notes, (note) => [note.id, note.number, note.date, note.lines.map(lineKey)]),
    anyOrder(request.applied_credits, (credit) => [credit.id, credit.date, amountKey(credit.amount)]),
    anyOrder(request.refunds, (refund) => [
      refund.id,
      refund.gateway,
      refund.date,
      amountKey(refund.amount),
      amountKey(refund.applied_amount),
    ]),
  ]);
  return {
    hash,
    fields: digest(fields),
    closed: invoice.closed,
    payments: Object.fromEntries(payments.map(({ key, terms }) => [key, digest(terms)])),
  };
}

function badValue({ invoice, payments }: { invoice: Invoice; payments: Payment[] }, number: string, latest: string): boolean {
  const currency = invoice.total?.currency;
  const day = (date: string) => isDate(date) && date <= latest;
  const ours = (money: Money) => minorOf(money) !== undefined && money!.currency === currency;
  const notBelowZero = (money: Money) => ours(money) && minorOf(money)! >= 0n;
  const aboveZero = (money: Money) => (minorOf(money) ?? 0n) > 0n;
  const badLine = (line: Line) =>
    !description.test(line.description) ||
    !ours(line.net) ||
    !ours(line.tax) ||
    (line.treatment !== untreated && !treatments.includes(String(line.treatment))) ||
    (minorOf(line.tax) !== 0n && line.treatment !== untreated) ||
    (line.zero_rating_ground !== '' &&
      (line.treatment !== 'TAX_TREATMENT_ZERO_RATED' || !grounds.includes(line.zero_rating_ground)));
  const badPayment = (payment: Payment) =>
    !identifier.test(payment.id) ||
    !gatewayCode.test(payment.gateway) ||
    !day(payment.date) ||
    !aboveZero(payment.amount) ||
    (payment.applied_amount !== null && !(ours(payment.applied_amount) && aboveZero(payment.applied_amount))) ||
    (payment.applied_amount !== null &&
      payment.amount!.currency === currency &&
      minorOf(payment.applied_amount) !== minorOf(payment.amount));
  return (
    !invoiceNumber.test(number) ||
    !day(invoice.billing_date) ||
    !notBelowZero(invoice.total) ||
    !notBelowZero(invoice.tax_total) ||
    invoice.lines.length > 200 ||
    payments.length > 100 ||
    invoice.lines.some(badLine) ||
    payments.some(badPayment)
  );
}

function heldReason(
  request: DeliveryRequest,
  invoice: Invoice,
  number: string,
  latest: string,
  leftOut: Payment[],
): HeldReason | undefined {
  const { payments, credit_notes, applied_credits, refunds } = request;
  if (credit_notes.length || applied_credits.length) return 'CREDIT_NOT_SUPPORTED';
  if (refunds.length) return 'REFUND_NOT_SUPPORTED';
  if (payments.some((payment) => payment.fee !== null)) return 'FEE_NOT_SUPPORTED';
  if (badValue({ invoice, payments }, number, latest)) return 'BAD_VALUE';
  const currency = invoice.total!.currency;
  if (![currency, ...payments.map((payment) => payment.amount!.currency)].every(knownCurrency)) return 'CURRENCY_OFF';
  const lines = invoice.lines.map((line) => ({ ...line, net: minorOf(line.net)!, tax: minorOf(line.tax)! }));
  const total = minorOf(invoice.total)!;
  const taxTotal = sum(lines.map((line) => line.tax));
  if (sum(lines.map((line) => line.net)) + taxTotal !== total || taxTotal !== minorOf(invoice.tax_total)) return 'LINES_TOTAL';
  if (lines.some(({ net, tax }) => tax !== 0n && !isStandardTax(net, tax))) return 'TAX_RATE';
  const unexplained = ({ tax, treatment, zero_rating_ground: ground }: (typeof lines)[number]) =>
    tax === 0n && (treatment === untreated || (treatment === 'TAX_TREATMENT_ZERO_RATED' && ['', 'OTHER'].includes(ground)));
  if (lines.some(unexplained)) return 'NO_TAX_REASON';
  if (new Set(payments.map(paymentKey)).size < payments.length) {
    return 'PAYMENT_ID_IN_USE';
  }
  if (payments.some((payment) => payment.amount!.currency !== currency && payment.applied_amount === null)) {
    return 'NO_APPLIED_AMOUNT';
  }
  const paid = sum(payments.map((payment) => minorOf(payment.applied_amount ?? payment.amount)!));
  if (paid > total) return 'OVERPAID';
  const inCurrency = leftOut.map(appliedOf).filter((money) => money?.currency === currency);
  const settled = paid + sum(inCurrency.map((money) => minorOf(money) ?? 0n));
  return invoice.closed && settled < total ? 'UNPAID_CLOSED' : undefined;
}

function treatmentOf({ tax, treatment, zero_rating_ground: ground }: Line): TaxTreatment {
  if (minorOf(tax) !== 0n) return { code: 'standard_sale' };
  if (treatment === 'TAX_TREATMENT_ZERO_RATED') return { code: 'zero_sale', reason: zeroReasons[ground] };
  return { code: treatment === 'TAX_TREATMENT_EXEMPT' ? 'exempt' : 'outside' };
}

function saleOf(invoice: Invoice, number: string, payments: Payment[]): Sale {
  return {
    number,
    date: invoice.billing_date,
    currency: invoice.total!.currency,
    lines: invoice.lines.map((line) => ({
      ...treatmentOf(line),
      description: line.description,
      net: minorOf(line.net)!,
      tax: minorOf(line.tax)!,
    })),
    payments: payments.map((payment) => ({
      key: paymentKey(payment),
      id: payment.id,
      gateway: payment.gateway,
      date: payment.date,
      currency: payment.amount!.currency,
      applied: minorOf(payment.applied_amount ?? payment.amount)!,
    })),
  };
}

function dueDateOf({ due_date: due, billing_date: billed }: Invoice): Pick<Delivery, 'dueDate' | 'unusableDueDate'> {
  if (!due) return {};
  if (!isDate(due)) return { unusableDueDate: 'not_a_day' };
  return due < billed ? { unusableDueDate: 'before_billing_date' } : { dueDate: due };
}

export function readDelivery(
  whole: DeliveryRequest,
  now: Date,
  latest: string,
  setAside: SetAside = {},
  bookedAfter: readonly string[] = [],
): Delivery | { unreadable: true } {
  const { invoice } = whole;
  if (!invoice || !identifier.test(invoice.id)) return { unreadable: true };
  const number = withoutEndSpaces(invoice.number);
  const unchanged = (payment: Payment) => !!setAside[paymentKey(payment)]?.includes(digest(termsOf(payment)));
  const leftOut = whole.payments.filter(unchanged);
  const request = { ...whole, payments: whole.payments.filter((payment) => !unchanged(payment)) };
  const again = request.payments.filter((payment) => setAside[paymentKey(payment)]).map(({ id }) => id);
  const given = new Set(whole.payments.map(paymentKey));
  const gone = bookedAfter.filter((key) => !given.has(key)).sort();
  const content = contentOf(request, invoice, number);
  const delivery = {
    invoiceId: invoice.id,
    content: gone.length ? { ...content, hash: digest([content.hash, gone]) } : content,
    ...(gone.length > 0 && { removed: true as const }),
    ...dueDateOf(invoice),
    ...(again.length > 0 && { again }),
  };
  const sentAt = instantNotAhead(request.sent_at, now);
  if (sentAt === undefined) return { ...delivery, held: 'BAD_VALUE' };
  const contact = readContact(request.contact, now);
  if ('field' in contact) return { ...delivery, sentAt, held: 'BAD_VALUE' };
  const held = heldReason(request, invoice, number, latest, leftOut);
  return { ...delivery, sentAt, contact, held, sale: held ? undefined : saleOf(invoice, number, request.payments) };
}
