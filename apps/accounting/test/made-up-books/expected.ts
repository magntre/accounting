import { firstDay, lastDay, type Amount, type Payment } from './steps.ts';

export type Line = { net: bigint; tax: bigint; credited: bigint; credits: bigint };
export type Invoice = { number: string; contact: number; day: string; lines: Line[]; paid: bigint; unbooked: boolean };

const dayLength = 86_400_000;
const sum = (amounts: bigint[]) => amounts.reduce((total, amount) => total + amount, 0n);

export const gstOn = (net: bigint) => (net * 15n + 50n) / 100n;
export const gstWithin = (gross: bigint) => (gross * 3n + 11n) / 23n;
export const partOf = (tax: bigint, paid: bigint, whole: bigint) => (2n * tax * paid + whole - 1n) / (2n * whole);
export const total = ({ lines }: Invoice) => sum(lines.map((line) => line.net + line.tax));
export const credited = ({ lines }: Invoice) => sum(lines.map((line) => line.credited));
export const owing = (invoice: Invoice) => total(invoice) - credited(invoice) - invoice.paid;

export function dayFrom(from: string, chosen: number): string {
  const start = Date.parse(from);
  const days = (Date.parse(lastDay) - start) / dayLength + 1;
  return new Date(start + (chosen % days) * dayLength).toISOString().slice(0, 10);
}

export const paidOn = ({ day }: Payment) => dayFrom(firstDay, day);

export function amountOf(most: bigint, { size, hundredths }: Amount): bigint {
  const open = most > 0n ? most : 0n;
  if (size === 'over' || !open) return open + BigInt(hundredths);
  if (size === 'all') return open;
  const part = (open * BigInt(hundredths)) / 100n;
  return part || 1n;
}

export function paymentAnswer(invoice: Invoice, amount: bigint) {
  const paid = invoice.paid + amount;
  if (paid > total(invoice)) return 'HELD OVERPAID';
  return paid > total(invoice) - credited(invoice) ? 'HELD BAD_VALUE' : 'ACCEPTED';
}

export function taxRange(invoice: Invoice) {
  const lines = invoice.lines.map(({ net, tax, credited, credits }) => {
    if (!credits) return { tax, off: 0n };
    const gross = net + tax - credited;
    return { tax: gstWithin(gross), off: gross ? credits : 0n };
  });
  return { tax: sum(lines.map((line) => line.tax)), off: sum(lines.map((line) => line.off)) };
}

export function dueRange(invoice: Invoice) {
  const credits = sum(invoice.lines.map((line) => line.credits));
  if (!invoice.paid) return { tax: 0n, off: 0n };
  if (!credits && invoice.paid === total(invoice)) return { tax: sum(invoice.lines.map((line) => line.tax)), off: 0n };
  if (!credits && invoice.lines.length === 1) return { tax: partOf(invoice.lines[0]!.tax, invoice.paid, total(invoice)), off: 0n };
  return { tax: gstWithin(invoice.paid), off: BigInt(invoice.lines.length) + credits };
}
