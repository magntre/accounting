export type AmountColumns = string | { in: string; out: string };

export const amountShape = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/;

export const amountColumns = (amount: AmountColumns): [string] | [string, string] => (typeof amount === 'string' ? [amount] : [amount.in, amount.out]);

export const fullYear = (text: string): string =>
  text.trim().replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})$/, (_, dayAndMonth: string, year: string) => `${dayAndMonth}20${year}`);

export type Sided = { text: string; side?: 'in' | 'out' } | 'both' | 'neither';

const nothing = (text: string) => text === '' || (amountShape.test(text) && !/[1-9]/.test(text));

export function sided(fields: Readonly<Record<string, string>>, amount: AmountColumns): Sided {
  if (typeof amount === 'string') return { text: (fields[amount] ?? '').trim() };
  const moneyIn = (fields[amount.in] ?? '').trim();
  const moneyOut = (fields[amount.out] ?? '').trim();
  if (!nothing(moneyIn)) return nothing(moneyOut) ? { text: moneyIn, side: 'in' } : 'both';
  if (!nothing(moneyOut)) return { text: moneyOut, side: 'out' };
  return moneyIn || moneyOut ? { text: moneyIn || moneyOut } : 'neither';
}

export function fewerSigns<T extends { text: string }>(moneyOut: readonly T[]): T[] {
  const minus = moneyOut.filter(({ text }) => text.startsWith('-'));
  const plain = moneyOut.filter(({ text }) => !text.startsWith('-'));
  return minus.length <= plain.length ? minus : plain;
}
