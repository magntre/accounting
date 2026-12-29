import { createHash } from 'node:crypto';
import { ownSigned } from '../bank/allocation.ts';
import type { PaidLine, TaxRules, TaxSettings } from '../countries/tax.ts';
import { moneyIn, type Held } from '../fx/carried.ts';
import { halfDown } from '../fx/rate.ts';
import type { Sale, SaleLine, SalePayment } from './delivery.ts';
import type { BookReason } from './intake.ts';

export type Books = {
  currency: string;
  settings?: TaxSettings;
  tax: Pick<TaxRules, 'split' | 'paidInPart' | 'documentTaxDue'>;
  dueSinceIssue?: boolean;
  returnedGstAccount?: string;
  accounts: { receivable: string; sales: string; tax: string; taxPending: string; opening?: string };
  gateway: (gateway: string, currency: string) => string | undefined;
  foreign?: Foreign;
};
export type Foreign = {
  currency: string;
  toHome: (minor: bigint, date: string) => bigint | undefined;
  clearing: string;
  result: string;
};
export type EntryLine = { account: string; side: 'debit' | 'credit'; amount: bigint; currency?: string };
export type Entry = { key: string; date: string; lines: EntryLine[] };
export type Amounts = { net: bigint; tax: bigint; gross: bigint };
export type Shares = Amounts & { dueGross: bigint; dueTax: bigint };
export type BookedLine = SaleLine & Shares & { home: Shares };
export type Due = Amounts & { line: number; home: Amounts };
export type Movement = { account: string; date: string; foreign: bigint; home: bigint };
export type BookedPayment = { key: string; entry: Entry; dues: Due[]; movement?: Movement; released?: bigint };
export type Booking = { lines: BookedLine[]; invoice?: Entry; issued: Due[]; payments: BookedPayment[] };
export type Unbookable = { reason: BookReason | 'BAD_VALUE' };

const total = (amounts: bigint[]) => amounts.reduce((sum, amount) => sum + amount, 0n);
export const billKey = (id: string) => `acc:bill/${id}/1`;
export const typedKey = (id: string) => `acc:inv/${id}/1`;
export const keyOf = (kind: 'inv' | 'pay', sender: string) =>
  `acc:${kind}/${createHash('sha256').update(sender).digest('hex').slice(0, 32)}/1`;

export function entry(key: string, date: string, debits: [account: string, amount: bigint, currency?: string][]): Entry {
  const lines = debits
    .filter(([, amount]) => amount !== 0n)
    .map(([account, amount, currency]): EntryLine => ({
      account,
      side: amount > 0n ? 'debit' : 'credit',
      amount: amount > 0n ? amount : -amount,
      ...(currency && { currency }),
    }));
  return { key, date, lines };
}

function refusedForTax(lines: BookedLine[], date: string, { currency, tax }: Books, settings: TaxSettings) {
  const documentGross = { minor: total(lines.map((line) => line.home.gross)), currency };
  return lines.some(({ code, reason, home }) =>
    'refused' in tax.split({ code, reason, gross: { minor: home.gross, currency }, documentGross, date }, settings),
  );
}

function asRunningTotal(amounts: bigint[], convert: (minor: bigint) => bigint | undefined): bigint[] | undefined {
  let running = 0n;
  const upTo = amounts.map((amount) => convert((running += amount)));
  if (!upTo.every((value) => value !== undefined)) return undefined;
  return upTo.map((value, index) => value - (upTo[index - 1] ?? 0n));
}

export function atHome(amounts: { net: bigint; tax: bigint }[], convert: (minor: bigint) => bigint | undefined): Amounts[] | undefined {
  const grosses = asRunningTotal(amounts.map(({ net, tax }) => net + tax), convert);
  const taxes = asRunningTotal(amounts.map(({ tax }) => tax), convert);
  if (!grosses || !taxes) return undefined;
  return grosses.map((gross, index) => ({ net: gross - taxes[index]!, tax: taxes[index]!, gross }));
}

function inHome(lines: SaleLine[], date: string, { foreign }: Books): BookedLine[] | undefined {
  const home = atHome(lines, (minor) => (foreign ? foreign.toHome(minor, date) : minor));
  const none = { dueGross: 0n, dueTax: 0n };
  return home && lines.map((line, index) => ({ ...line, gross: line.net + line.tax, ...none, home: { ...home[index]!, ...none } }));
}

export const suppliedOn = ({ date, payments }: Pick<Sale, 'date' | 'payments'>) =>
  payments.reduce((earliest, payment) => (payment.date < earliest ? payment.date : earliest), date);

export function bookInvoice(invoiceId: string, sale: Sale, books: Books): Booking | Unbookable {
  if (sale.currency !== (books.foreign?.currency ?? books.currency)) return { reason: 'NO_RATE' };
  const supplied = suppliedOn(sale);
  const lines = inHome(sale.lines.filter(({ net, tax }) => net + tax !== 0n), supplied, books);
  if (!lines) return { reason: 'BAD_VALUE' };
  const gross = total(sale.lines.map(({ net, tax }) => net + tax));
  const tax = total(sale.lines.map((line) => line.tax));
  if (gross === 0n && tax !== 0n) return { reason: 'BAD_VALUE' };
  if (!books.settings && tax !== 0n) return { reason: 'BAD_VALUE' };
  if (books.settings && refusedForTax(lines, sale.date, books, books.settings)) return { reason: 'BAD_VALUE' };
  const dueSinceIssue = !!books.settings && books.tax.documentTaxDue(books.settings.basis, 'invoice') === 'issued';
  const returned = books.returnedGstAccount !== undefined;
  const given = { ...books, dueSinceIssue };
  const invoice = gross ? invoiceEntry(keyOf('inv', invoiceId), sale.date, lines, given) : undefined;
  const issued = dueSinceIssue && !returned && invoice ? lines.map(wholeDue) : [];
  const payments = bookPayments(sale.currency, lines, 0n, sale.payments, given);
  return 'reason' in payments ? payments : { lines: payments.lines, invoice, issued, payments: payments.booked };
}

const wholeDue = ({ net, tax, gross, home }: BookedLine, line: number): Due =>
  ({ line, net, tax, gross, home: { net: home.net, tax: home.tax, gross: home.gross } });

function invoiceEntry(key: string, date: string, lines: BookedLine[], books: Books): Entry {
  const { accounts, foreign } = books;
  const { receivable, sales } = accounts;
  const gst = books.returnedGstAccount ?? (books.dueSinceIssue ? accounts.tax : accounts.taxPending);
  const gross = total(lines.map((line) => line.gross));
  const home = total(lines.map((line) => line.home.gross));
  const tax = total(lines.map((line) => line.home.tax));
  if (!foreign) return saleEntry(key, date, { receivable, taxPending: gst }, [[sales, home - tax]], tax);
  return entry(key, date, [
    [receivable, gross],
    [foreign.clearing, -gross],
    [foreign.clearing, home, books.currency],
    [sales, tax - home, books.currency],
    [gst, -tax, books.currency],
  ]);
}

export function saleEntry(key: string, date: string, { receivable, taxPending }: Record<'receivable' | 'taxPending', string>, sold: [account: string, net: bigint][], tax: bigint): Entry {
  return entry(key, date, [
    [receivable, total(sold.map(([, net]) => net)) + tax],
    ...sold.map(([account, net]): [string, bigint] => [account, -net]),
    [taxPending, -tax],
  ]);
}

export function repaying(held: Held, payment: BookedPayment, { currency, foreign }: Books): BookedPayment {
  const { movement, entry: booked } = payment;
  const settled = held.foreign > 0n || (held.foreign === 0n && held.home === 0n);
  if (!foreign || !movement || settled) return payment;
  const { home, remainder } = moneyIn(held, movement.foreign, movement.home);
  const cleared = entry(booked.key, booked.date, [
    [foreign.clearing, -remainder, currency],
    [foreign.result, remainder, currency],
  ]);
  return { ...payment, movement: { ...movement, home }, entry: { ...booked, lines: [...booked.lines, ...cleared.lines] } };
}

export function bookPayments(
  saleCurrency: string,
  standing: BookedLine[],
  paidBefore: bigint,
  payments: SalePayment[],
  books: Books,
  releasedBefore?: bigint,
): { lines: BookedLine[]; booked: BookedPayment[] } | Unbookable {
  const { currency, foreign } = books;
  const gross = total(standing.map((line) => line.gross));
  const homeGross = total(standing.map((line) => line.home.gross));
  const releasedAt = (paid: bigint) => (gross && halfDown(homeGross * paid, gross));
  const bookable = foreign?.currency ?? currency;
  if (payments.length && saleCurrency !== bookable) return { reason: 'NO_RATE' };
  let lines = standing;
  let paid = paidBefore;
  let carriedOff = releasedBefore ?? releasedAt(paidBefore);
  const booked: BookedPayment[] = [];
  for (const payment of payments.toSorted((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))) {
    if (payment.currency !== bookable) return { reason: 'NO_RATE' };
    const clearing = books.gateway(payment.gateway, payment.currency);
    if (!clearing) return { reason: 'UNKNOWN_GATEWAY' };
    paid += payment.applied;
    if (books.settings && books.dueSinceIssue && paid > gross) return { reason: 'BAD_VALUE' };
    const upTo = releasedAt(paid) > carriedOff ? releasedAt(paid) : carriedOff;
    const released = upTo - carriedOff;
    carriedOff = upTo;
    const value = foreign ? foreign.toHome(payment.applied, payment.date) : released;
    if (value === undefined) return { reason: 'BAD_VALUE' };
    let dues: Due[] = [];
    if (books.settings && !books.dueSinceIssue) {
      const moved = movedBy(lines, paid, bookable, books);
      const movedHome = foreign ? movedBy(lines.map((line) => line.home), carriedOff, currency, books) : moved;
      if (!moved || !movedHome) return { reason: 'BAD_VALUE' };
      dues = moved.flatMap(({ net, tax, gross }, line) => {
        const home = movedHome[line]!;
        return gross || tax || home.gross || home.tax ? [{ line, net, tax, gross, home }] : [];
      });
      lines = lines.map((line, index) => ({
        ...line,
        ...paidUp(line, moved[index]!),
        home: { ...line.home, ...paidUp(line.home, movedHome[index]!) },
      }));
    }
    const due = total(dues.map(({ home }) => home.tax));
    const { receivable } = books.accounts;
    const gain: [string, bigint, string?][] = foreign
      ? [[foreign.clearing, value - released, currency], [foreign.result, released - value, currency]]
      : [];
    const homeCurrency = foreign && currency;
    const paidGst: [string, bigint, string?][] = books.dueSinceIssue
      ? []
      : [[books.accounts.taxPending, due, homeCurrency], [books.accounts.tax, -due, homeCurrency]];
    booked.push({
      key: payment.key,
      dues,
      movement: foreign && { account: clearing, date: payment.date, foreign: payment.applied, home: value },
      ...(foreign && { released }),
      entry: entry(keyOf('pay', payment.key), payment.date, [
        [clearing, payment.applied],
        [receivable, -payment.applied],
        ...paidGst,
        ...gain,
      ]),
    });
  }
  return { lines, booked };
}

const paidUp = ({ dueGross, dueTax }: Shares, moved: Amounts) => ({ dueGross: dueGross + moved.gross, dueTax: dueTax + moved.tax });

function movedBy(lines: Shares[], paid: bigint, currency: string, { tax }: Books): Amounts[] | undefined {
  const paidLines: PaidLine[] = lines.map(({ gross, tax, dueGross, dueTax }) => ({ currency, gross, tax, dueGross, dueTax }));
  const moved = tax.paidInPart(paidLines, { minor: paid, currency });
  return 'refused' in moved ? undefined : ownSigned(lines, moved).map(({ net, tax, gross }) => ({ net, tax, gross }));
}
