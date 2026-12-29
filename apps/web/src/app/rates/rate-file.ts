import { dateFormatOf, fullYear, writtenDay, type DateFormat } from '../../../../../libs/api/src/bank-text.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { headingAt, headings, type FileRow } from '../bank/file-columns.ts';
import { largestFile } from '../books/books-api.ts';
import { ourFile, rateHeader, type NewRate, type RateView } from './rates-api.ts';

export { ourFile };

export const mostRates = 2000;

export type Way = RateView['quote'];
export type Choice = {
  readonly at: number;
  readonly date: string;
  readonly currency: string;
  readonly rate: string;
  readonly format: DateFormat;
  readonly way: Way | '';
  readonly source: string;
};
export type ReadRate = Omit<NewRate, 'quote'> & { readonly row: number; readonly quote: string };

export const isOurFile = (rows: readonly FileRow[]): boolean => rows[0]?.skip === 0 && rows[0].cells.join() === rateHeader;

const cellAt = (rows: readonly FileRow[], at: number, column: string) => {
  const place = column ? rows[at]!.cells.indexOf(column) : -1;
  return ({ cells }: FileRow) => (cells[place] ?? '').trim();
};

export function chosenAt(rows: readonly FileRow[], at: number, before?: Choice): Choice {
  const names = headings(rows[at]!);
  const pick = (given: string | undefined, exact: RegExp, alike: RegExp, taken: readonly string[] = []) => {
    if (given && names.includes(given)) return given;
    const free = names.filter((name) => !taken.includes(name));
    const found = [exact, alike].map((words) => free.filter((name) => words.test(name.trim()))).find((found) => found.length === 1);
    return found?.[0] ?? '';
  };
  const date = pick(before?.date, /^(date|day)$/i, /date|day/i);
  const currency = pick(before?.currency, /^(currency|ccy)$/i, /currency|ccy/i, [date]);
  return {
    at,
    date,
    currency,
    rate: pick(before?.rate, /^(exchange )?rate$/i, /rate/i, [date, currency]),
    format: dateFormatOf(rows.slice(at + 1).map(cellAt(rows, at, date)), before?.format),
    way: before?.way ?? '',
    source: before?.source ?? '',
  };
}

export const firstChoice = (rows: readonly FileRow[], before?: Choice): Choice => chosenAt(rows, headingAt(rows), before);

export function readRates(rows: readonly FileRow[], choice: Choice): readonly ReadRate[] {
  const { at, date, currency, rate } = choice;
  const ours = isOurFile(rows) && at === 0;
  if (new Set([date, currency, rate]).size < 3 || !date || !currency || !rate) return [];
  const [day, code, figure, quote, source] = [date, currency, rate, 'quote', 'source'].map((column) => cellAt(rows, at, column));
  return rows.slice(at + 1).map((each) => ({
    row: each.skip + 1,
    date: writtenDay(fullYear(day!(each)), choice.format) ?? day!(each),
    currency: code!(each).toUpperCase(),
    rate: figure!(each),
    quote: ours ? quote!(each) : choice.way,
    source: ours ? source!(each) : choice.source.trim(),
  }));
}

export function unfinished(rows: readonly FileRow[], choice: Choice): string | null {
  const rates = readRates(rows, choice);
  if (!choice.date || !choice.currency || !choice.rate || new Set([choice.date, choice.currency, choice.rate]).size < 3) {
    return 'Choose a column of its own for the date, the currency and the rate.';
  }
  if (!rates.length) return 'There are no rates under that row.';
  if (rates.length > mostRates) return `That is ${rates.length} rates, and one load holds up to ${mostRates}. Split the file.`;
  if (!(isOurFile(rows) && choice.at === 0)) {
    if (!choice.way) return 'Say which way round the rates are written.';
    if (!choice.source.trim()) return 'Say where the rates are from.';
  }
  return ourFile(rates).size > largestFile ? 'That is more than one load holds. Split the file, or shorten where it is from.' : null;
}

export function unread(rows: readonly FileRow[] | null): string | null {
  return rows ? null : 'The file could not be read. Save it as CSV UTF-8 and choose it again. Nothing was sent.';
}

const reasons: Readonly<Record<string, string>> = {
  bad_date: 'the date could not be read. Check how dates are written',
  future_date: 'the date is after today',
  currency: 'rates are kept for USD and EUR, other than your own currency',
  bad_quote: 'the quote is home_per_foreign or foreign_per_home',
  bad_rate: 'a rate is a number above zero, such as 1.6234, without commas',
  bad_source: 'where it is from is missing or over 200 characters',
  repeated_rate: 'the file has this currency and date twice',
  rate_range: 'far from what that currency has been worth. Check which way round the rates are read',
  rate_change: 'a big step from the rate before it. Check it',
  no_range: 'rates of this currency cannot be checked. Ask the person who runs the server',
};

export function rowReason({ code, row }: ErrorDetail, rates: readonly ReadRate[]): string {
  const theirs = row === undefined ? undefined : rates[row - 2]?.row;
  const said = Object.hasOwn(reasons, code) ? reasons[code]! : 'this row was refused';
  return theirs === undefined ? said : `Row ${theirs}: ${said}.`;
}
