export type AmountColumns = string | { in: string; out: string };

export const amountShape = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/;

export const amountColumns = (amount: AmountColumns): [string] | [string, string] => (typeof amount === 'string' ? [amount] : [amount.in, amount.out]);

export const fullYear = (text: string): string =>
  text.trim().replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})$/, (_, dayAndMonth: string, year: string) => `${dayAndMonth}20${year}`);

export type Sided = { text: string; side?: 'in' | 'out' } | 'both' | 'neither';

export function sided(fields: Readonly<Record<string, string>>, amount: AmountColumns): Sided {
  if (typeof amount === 'string') return { text: (fields[amount] ?? '').trim() };
  const moneyIn = (fields[amount.in] ?? '').trim();
  const moneyOut = (fields[amount.out] ?? '').trim();
  if (moneyIn && moneyOut) return 'both';
  if (moneyIn) return { text: moneyIn, side: 'in' };
  return moneyOut ? { text: moneyOut, side: 'out' } : 'neither';
}
