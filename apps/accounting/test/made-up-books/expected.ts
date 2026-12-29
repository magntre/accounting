import { firstDay, lastDay, type Amount, type Foreign, type Payment } from './steps.ts';

export type Line = { net: bigint; tax: bigint; credited: bigint; credits: bigint; creditedHome: bigint };
export type Currency = 'NZD' | Foreign;
export type Invoice = {
  number: string;
  contact: number;
  day: string;
  supplied: string;
  currency: Currency;
  lines: Line[];
  paid: bigint;
  received: bigint;
  released?: bigint;
  unbooked: boolean;
  paidDays: string[];
  credits: { day: string; gross: bigint }[];
  countedOn?: string;
};

const dayLength = 86_400_000;
export const sumOf = <T>(items: T[], of: (item: T) => bigint) => items.reduce((all, item) => all + of(item), 0n);
const sum = (amounts: bigint[]) => sumOf(amounts, (amount) => amount);

export const gstOn = (net: bigint) => (net * 15n + 50n) / 100n;
export const gstWithin = (gross: bigint) => (gross * 3n + 11n) / 23n;
export const partOf = (tax: bigint, paid: bigint, whole: bigint) => (2n * tax * paid + whole - 1n) / (2n * whole);
export const total = ({ lines }: Pick<Invoice, 'lines'>) => sum(lines.map((line) => line.net + line.tax));
export const credited = ({ lines }: Pick<Invoice, 'lines'>) => sum(lines.map((line) => line.credited));
export const owing = (invoice: Invoice) => total(invoice) - credited(invoice) - invoice.paid;

const daysFrom = (from: string) => (Date.parse(lastDay) - Date.parse(from)) / dayLength + 1;
export const everyDayFrom = (from: string) => Array.from({ length: daysFrom(from) }, (_, chosen) => dayFrom(from, chosen));

export function dayFrom(from: string, chosen: number): string {
  const start = Date.parse(from);
  const days = daysFrom(from);
  return new Date(start + (chosen % days) * dayLength).toISOString().slice(0, 10);
}

export const paidOn = ({ day }: Payment, from = firstDay) => dayFrom(from, day);

export function amountOf(most: bigint, { size, hundredths }: Amount): bigint {
  const open = most > 0n ? most : 0n;
  if (size === 'over' || !open) return open + BigInt(hundredths);
  if (size === 'all') return open;
  const part = (open * BigInt(hundredths)) / 100n;
  return part || 1n;
}

export function paymentAnswer(invoice: Invoice, sent: bigint, amount: bigint) {
  if (sent + amount > total(invoice)) return 'HELD OVERPAID';
  return invoice.paid + amount > total(invoice) - credited(invoice) ? 'HELD BAD_VALUE' : 'ACCEPTED';
}

export const quoteOf = { USD: 'foreign_per_home', EUR: 'home_per_foreign' } as const;

export function thousandthsOn(currency: Foreign, day: string): bigint {
  const passed = (Date.parse(day) - Date.parse(firstDay)) / dayLength;
  return BigInt(currency === 'USD' ? 560 + ((passed * 7) % 80) : 1700 + ((passed * 13) % 200));
}

export function homeOf(amount: bigint, currency: Currency, day: string): bigint {
  if (currency === 'NZD') return amount;
  const rate = thousandthsOn(currency, day);
  return quoteOf[currency] === 'home_per_foreign' ? partOf(amount, rate, 1000n) : partOf(amount, 1000n, rate);
}

export type Carried = { foreign: bigint; home: bigint };
export type Payout = { currency: Foreign; taken: bigint; value: bigint; received: bigint; fee: bigint; feeHome: bigint };

export function payoutFrom(held: Carried, step: { currency: Foreign; amount: Amount; received: string; fee: number }): Payout | undefined {
  if (held.foreign <= 0n) return;
  const wanted = amountOf(held.foreign, step.amount);
  const taken = wanted < held.foreign ? wanted : held.foreign;
  const [received, fee] = [BigInt(step.received), (taken * BigInt(step.fee)) / 100n];
  const value = partOf(held.home, taken, held.foreign);
  return { currency: step.currency, taken, value, received, fee, feeHome: partOf(received, fee, taken - fee) };
}

const creditedHome = ({ lines }: Pick<Invoice, 'lines'>) => sum(lines.map((line) => line.creditedHome));
export const homeLeft = (invoice: Invoice) => homeOf(total(invoice), invoice.currency, invoice.supplied) - creditedHome(invoice);

export const released = (invoice: Invoice) =>
  invoice.released ?? partOf(homeOf(total(invoice), invoice.currency, invoice.supplied), invoice.paid, total(invoice));

export function atHome(invoice: Invoice): Invoice {
  if (invoice.currency === 'NZD') return invoice;
  let [gross, tax, homeGross, homeTax] = [0n, 0n, 0n, 0n];
  const lines = invoice.lines.map((line) => {
    gross += line.net + line.tax;
    tax += line.tax;
    const upTo = [homeOf(gross, invoice.currency, invoice.supplied), homeOf(tax, invoice.currency, invoice.supplied)] as const;
    const own = { net: upTo[0] - homeGross - (upTo[1] - homeTax), tax: upTo[1] - homeTax, credited: line.creditedHome, credits: line.credits, creditedHome: line.creditedHome };
    [homeGross, homeTax] = upTo;
    return own;
  });
  return { ...invoice, currency: 'NZD', lines, paid: released(invoice) };
}

export const suppliedFrom = ({ day, paidDays, countedOn }: Pick<Invoice, 'day' | 'paidDays' | 'countedOn'>) =>
  countedOn ?? [day, ...paidDays].sort()[0]!;

export function datedRanges(invoice: Invoice): Map<string, { tax: bigint; off: bigint }> {
  const dated = new Map<string, { tax: bigint; off: bigint }>();
  const add = (day: string, tax: bigint, off: bigint) => {
    const held = dated.get(day) ?? { tax: 0n, off: 0n };
    dated.set(day, { tax: held.tax + tax, off: held.off + off });
  };
  if (invoice.unbooked) return dated;
  const whole = atHome({ ...invoice, lines: invoice.lines.map((line) => ({ ...line, credited: 0n, credits: 0n, creditedHome: 0n })) });
  add(suppliedFrom(invoice), sumOf(whole.lines, ({ tax }) => tax), 0n);
  const off = invoice.currency === 'NZD' ? 1n : BigInt(invoice.lines.length) + 1n;
  for (const { day, gross } of invoice.credits) add(day, -gstWithin(homeOf(gross, invoice.currency, invoice.supplied)), off);
  return dated;
}

export function taxRange(invoice: Pick<Invoice, 'lines'>) {
  const lines = invoice.lines.map(({ net, tax, credited, credits }) => {
    if (!credits) return { tax, off: 0n };
    const gross = net + tax - credited;
    return { tax: gstWithin(gross), off: gross ? credits : 0n };
  });
  return { tax: sum(lines.map((line) => line.tax)), off: sum(lines.map((line) => line.off)) };
}

export function dueRange(invoice: Pick<Invoice, 'lines' | 'paid'>) {
  const credits = sum(invoice.lines.map((line) => line.credits));
  if (!invoice.paid) return { tax: 0n, off: 0n };
  if (!credits && invoice.paid === total(invoice)) return { tax: sum(invoice.lines.map((line) => line.tax)), off: 0n };
  if (!credits && invoice.lines.length === 1) return { tax: partOf(invoice.lines[0]!.tax, invoice.paid, total(invoice)), off: 0n };
  return { tax: gstWithin(invoice.paid), off: BigInt(invoice.lines.length) + credits };
}

const taxOf = ({ lines }: Pick<Invoice, 'lines'>) => sum(lines.map((line) => line.tax));

export function billDueRange(bill: Invoice) {
  const kept = total(bill) - credited(bill);
  if (bill.currency === 'NZD') return dueRange({ ...bill, paid: bill.paid < kept ? bill.paid : kept });
  const abroad = dueRange(bill);
  const [home, whole] = [taxOf(atHome(bill)), taxOf(bill)];
  if (!abroad.off) return { tax: whole ? partOf(home, abroad.tax, whole) : 0n, off: 0n };
  const inHome = (amount: bigint) => homeOf(amount, bill.currency, bill.supplied);
  return { tax: inHome(abroad.tax), off: inHome(abroad.off) + BigInt(bill.lines.length) };
}
