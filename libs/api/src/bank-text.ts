export type AmountColumns = string | { in: string; out: string };

export const amountShape = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/;

export const amountColumns = (amount: AmountColumns): [string] | [string, string] => (typeof amount === 'string' ? [amount] : [amount.in, amount.out]);

export const dateFormats = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] as const;

export type DateFormat = (typeof dateFormats)[number];

const yearFirst = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/;
const yearLast = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/;

export const fullYear = (text: string): string =>
  text.trim().replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})$/, (_, dayAndMonth: string, year: string) => `${dayAndMonth}20${year}`);

const inOrder = (year: string, month: string, day: string) => `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

export function numericDay(text: string, format: DateFormat): string | undefined {
  const written = text.trim();
  if (format === 'YYYY-MM-DD') {
    const [, year, , month, day] = yearFirst.exec(written) ?? [];
    return year && inOrder(year, month!, day!);
  }
  const [, first, , second, year] = yearLast.exec(written) ?? [];
  if (!year) return undefined;
  return format === 'DD/MM/YYYY' ? inOrder(year, second!, first!) : inOrder(year, first!, second!);
}

const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function namedMonth(written: string): string | undefined {
  const [, day, , word = '', year] = /^(\d{1,2})([ -])([a-z]+)\2(\d{4})$/i.exec(written) ?? [];
  const given = word.toLowerCase();
  const month = 1 + months.findIndex((name) => given === name || given === name.slice(0, 3) || (given === 'sept' && name === 'september'));
  return month ? inOrder(year!, String(month), day!) : undefined;
}

export const writtenDay = (text: string, format: DateFormat): string | undefined => namedMonth(text.trim()) ?? numericDay(text, format);

export function dateFormatOf(written: readonly string[], now: DateFormat = 'DD/MM/YYYY'): DateFormat {
  const dates = written.map(fullYear).filter((date) => yearFirst.test(date) || yearLast.test(date));
  if (!dates.length) return now;
  if (yearFirst.test(dates[0]!)) return 'YYYY-MM-DD';
  const parts = dates.map((date) => yearLast.exec(date) ?? []);
  const dayFirst = parts.some((each) => Number(each[1]) > 12);
  const monthFirst = parts.some((each) => Number(each[3]) > 12);
  if (dayFirst !== monthFirst) return dayFirst ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
  return now === 'YYYY-MM-DD' ? 'DD/MM/YYYY' : now;
}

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
