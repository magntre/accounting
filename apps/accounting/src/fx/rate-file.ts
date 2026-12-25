import { readCsv } from '../csv.ts';
import { isDate } from '../dates.ts';
import { foreignCurrencies } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { isQuote, quotes, scaledRate, type Rate } from './rate.ts';

export const rateFile = { header: ['date', 'currency', 'quote', 'rate', 'source'], maxBytes: 256 * 1024, maxRows: 2000 };
export const longestSource = 200;

export type RateRow = Rate & { row: number; source: string };

export function judgeRate(fields: Record<string, string>, row: number, today: string): RateRow | Refusal[] {
  const { date, currency, quote, rate: quoted, source } = fields;
  const problems: Refusal[] = [];
  const bad = (column: string, code: string, message: string) => problems.push({ code, row, column, message });
  if (!isDate(date)) bad('date', 'bad_date', 'a date is written YYYY-MM-DD');
  else if (date > today) bad('date', 'future_date', 'the date is after today');
  if (!foreignCurrencies.includes(currency)) {
    bad('currency', 'currency', `the currency is ${foreignCurrencies.join(' or ')}`);
  }
  if (!isQuote(quote)) bad('quote', 'bad_quote', `the quote is ${quotes.join(' or ')}`);
  if (scaledRate(quoted) === undefined) {
    bad('rate', 'bad_rate', 'a rate is above zero, with at most 10 digits on each side of a point and one on both');
  }
  if (!new RegExp(`^(?=.*\\S)[^\\p{C}\\p{Zl}\\p{Zp}]{1,${longestSource}}$`, 'u').test(source)) {
    bad('source', 'bad_source', `a source is 1 to ${longestSource} characters`);
  }
  return problems.length || !isQuote(quote) ? problems : { row, date, currency, quote, quoted, source };
}

export function readRateFile(bytes: Uint8Array, today: string): { rates: RateRow[] } | Refused {
  const file = readCsv(bytes, rateFile);
  if ('refused' in file) return file;
  const rates: RateRow[] = [];
  const problems: Refusal[] = [];
  const seen = new Set<string>();
  for (const { row, fields } of file.rows) {
    const judged = judgeRate(fields, row, today);
    if (Array.isArray(judged)) problems.push(...judged);
    else if (seen.has(`${judged.currency} ${judged.date}`)) {
      problems.push({ code: 'repeated_rate', row, message: 'the file has this currency and date twice' });
    } else {
      seen.add(`${judged.currency} ${judged.date}`);
      rates.push(judged);
    }
  }
  if (!file.rows.length) problems.push({ code: 'no_rows', message: 'the file has no rates' });
  return problems.length ? refused(...problems) : { rates };
}
