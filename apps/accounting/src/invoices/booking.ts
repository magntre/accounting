import { createHash } from 'node:crypto';
import type { PaidLine, TaxRules, TaxSettings } from '../countries/tax.ts';
import type { Sale, SaleLine, SalePayment } from './delivery.ts';
import type { BookReason } from './intake.ts';

export type Books = {
  currency: string;
  settings?: TaxSettings;
  tax: Pick<TaxRules, 'split' | 'paidInPart'>;
  accounts: { receivable: string; sales: string; tax: string; taxPending: string };
  gateway: (gateway: string, currency: string) => string | undefined;
};
export type EntryLine = { account: string; side: 'debit' | 'credit'; amount: bigint };
export type Entry = { key: string; date: string; lines: EntryLine[] };
export type BookedLine = SaleLine & { gross: bigint; dueGross: bigint; dueTax: bigint };
export type Due = { line: number; net: bigint; tax: bigint; gross: bigint };
export type BookedPayment = { key: string; entry: Entry; dues: Due[] };
export type Booking = { lines: BookedLine[]; invoice?: Entry; payments: BookedPayment[] };
export type Unbookable = { reason: BookReason | 'BAD_VALUE' };

const total = (amounts: bigint[]) => amounts.reduce((sum, amount) => sum + amount, 0n);
export const keyOf = (kind: 'inv' | 'pay', sender: string) =>
  `acc:${kind}/${createHash('sha256').update(sender).digest('hex').slice(0, 32)}/1`;

export function entry(key: string, date: string, debits: [account: string, amount: bigint][]): Entry {
  const lines = debits
    .filter(([, amount]) => amount !== 0n)
    .map(([account, amount]): EntryLine =>
      amount > 0n ? { account, side: 'debit', amount } : { account, side: 'credit', amount: -amount },
    );
  return { key, date, lines };
}

function refusedForTax(lines: BookedLine[], gross: bigint, date: string, { currency, tax }: Books, settings: TaxSettings) {
  const documentGross = { minor: gross, currency };
  return lines.some(
    (line) =>
      'refused' in tax.split({ code: line.code, reason: line.reason, gross: { minor: line.gross, currency }, documentGross, date }, settings),
  );
}

export function bookInvoice(invoiceId: string, sale: Sale, books: Books): Booking | Unbookable {
  const lines = sale.lines
    .map((line) => ({ ...line, gross: line.net + line.tax, dueGross: 0n, dueTax: 0n }))
    .filter((line) => line.gross !== 0n);
  const gross = total(lines.map((line) => line.gross));
  const tax = total(lines.map((line) => line.tax));
  if (sale.currency !== books.currency) return { reason: 'NO_RATE' };
  if (gross === 0n && tax !== 0n) return { reason: 'BAD_VALUE' };
  if (!books.settings && tax !== 0n) return { reason: 'BAD_VALUE' };
  if (books.settings && refusedForTax(lines, gross, sale.date, books, books.settings)) return { reason: 'BAD_VALUE' };
  const { receivable, sales, taxPending } = books.accounts;
  const invoice = gross
    ? entry(keyOf('inv', invoiceId), sale.date, [
        [receivable, gross],
        [sales, tax - gross],
        [taxPending, -tax],
      ])
    : undefined;
  const payments = bookPayments(lines, 0n, sale.payments, books);
  return 'reason' in payments ? payments : { lines: payments.lines, invoice, payments: payments.booked };
}

export function bookPayments(
  standing: BookedLine[],
  paidBefore: bigint,
  payments: SalePayment[],
  books: Books,
): { lines: BookedLine[]; booked: BookedPayment[] } | Unbookable {
  let lines = standing;
  let paid = paidBefore;
  const booked: BookedPayment[] = [];
  for (const payment of payments.toSorted((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))) {
    if (payment.currency !== books.currency) return { reason: 'NO_RATE' };
    const clearing = books.gateway(payment.gateway, payment.currency);
    if (!clearing) return { reason: 'UNKNOWN_GATEWAY' };
    paid += payment.applied;
    let dues: Due[] = [];
    if (books.settings) {
      const paidLines: PaidLine[] = lines.map(({ gross, tax, dueGross, dueTax }) => ({
        currency: books.currency,
        gross,
        tax,
        dueGross,
        dueTax,
      }));
      const moved = books.tax.paidInPart(paidLines, { minor: paid, currency: books.currency });
      if ('refused' in moved) return { reason: 'BAD_VALUE' };
      dues = moved.flatMap(({ net, tax, gross }, line) => (gross || tax ? [{ line, net, tax, gross }] : []));
      lines = lines.map((line, index) => ({
        ...line,
        dueGross: line.dueGross + moved[index]!.gross,
        dueTax: line.dueTax + moved[index]!.tax,
      }));
    }
    const due = total(dues.map(({ tax }) => tax));
    const { receivable, tax, taxPending } = books.accounts;
    booked.push({
      key: payment.key,
      dues,
      entry: entry(keyOf('pay', payment.key), payment.date, [
        [clearing, payment.applied],
        [receivable, -payment.applied],
        [taxPending, due],
        [tax, -due],
      ]),
    });
  }
  return { lines, booked };
}
