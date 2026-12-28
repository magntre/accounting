import { amountColumns, amountShape, fewerSigns, fullYear, sided, type Sided } from '../../../../libs/api/src/bank-text.ts';
import { readCsv } from '../csv.ts';
import { isDate } from '../dates.ts';
import { atMost, parseAmount } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import type { Mapping } from './mapping.ts';

export const maxRows = 5000;
export const longestDescription = 500;

export type Line = { row: number; date: string; amount: bigint; description: string };

export function positionIn(all: Line[]): (line: Line) => number {
  const newestFirst = all.length > 0 && all[0].date > all[all.length - 1].date;
  return ({ row }) => (newestFirst ? -row : row);
}
export type Statement = { lines: Line[]; zero: number; early: number };
export type StatementOptions = { currency: string; firstDate: string; today: string; maxBytes: number };

export function signedAmount(text: string, currency: string): bigint | undefined {
  const match = amountShape.exec(text.trim());
  if (!match) return undefined;
  const [, sign, whole, fraction = ''] = match;
  const amount = parseAmount(`${whole.replaceAll(',', '')}${fraction}`, currency);
  return amount === undefined || sign !== '-' ? amount : -amount;
}

const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const dayFirst = (day: string, month: number, year: string) => `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;

function namedMonth(written: string): string | undefined {
  const [, day, , word = '', year] = /^(\d{1,2})([ -])([a-z]+)\2(\d{4})$/i.exec(written) ?? [];
  const given = word.toLowerCase();
  const month = 1 + months.findIndex((name) => given === name || given === name.slice(0, 3) || (given === 'sept' && name === 'september'));
  return month ? dayFirst(day, month, year) : undefined;
}

export function lineDate(text: string, format: Mapping['date']['format']): string | undefined {
  const written = text.trim();
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(written);
  const numeric = format === 'YYYY-MM-DD' ? written : parts && dayFirst(parts[1], Number(parts[2]), parts[3]);
  const date = namedMonth(written) ?? numeric;
  return date && isDate(date) ? date : undefined;
}

function movement(given: Exclude<Sided, string>, currency: string): bigint | undefined {
  const amount = signedAmount(given.text, currency);
  if (amount === undefined || !given.side) return amount;
  if (given.side === 'in') return given.text.startsWith('-') ? undefined : amount;
  return amount > 0n ? -amount : amount;
}

const tidy = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

export function readStatement(bytes: Uint8Array, mapping: Mapping, options: StatementOptions): Statement | Refused {
  const { currency, firstDate, today, maxBytes } = options;
  const header = [...new Set([mapping.date.column, ...amountColumns(mapping.amount), ...mapping.description])];
  const file = readCsv(bytes, { header, maxBytes, maxRows, skip: mapping.skip });
  if ('refused' in file) return file;
  const problems: Refusal[] = [];
  const statement: Statement = { lines: [], zero: 0, early: 0 };
  const [moneyIn, moneyOut = moneyIn] = amountColumns(mapping.amount);
  const paidOut: { row: number; text: string }[] = [];
  for (const { row, fields } of file.rows) {
    const bad = (column: string, code: string, message: string) => problems.push({ code, row, column, message });
    const date = lineDate(fullYear(fields[mapping.date.column]), mapping.date.format);
    const given = sided(fields, mapping.amount);
    const amount = typeof given === 'string' ? undefined : movement(given, currency);
    const description = tidy(mapping.description.map((name) => fields[name]).join(' '));
    if (!date) bad(mapping.date.column, 'bad_date', `a date is written ${mapping.date.format}`);
    else if (date > today) bad(mapping.date.column, 'future_date', 'the date is after today');
    if (typeof given !== 'string' && given.side === 'out' && amount !== undefined) paidOut.push({ row, text: given.text });
    if (given === 'both') bad(moneyOut, 'both_amounts', 'money in and money out are both filled');
    else if (given === 'neither') bad(moneyIn, 'neither_amount', 'neither money in nor money out is filled');
    else if (amount === undefined && given.side === 'in' && signedAmount(given.text, currency) !== undefined) {
      bad(moneyIn, 'signed_money_in', 'money in has no minus sign');
    } else if (amount === undefined) {
      bad(given.side === 'out' ? moneyOut : moneyIn, 'bad_amount', `an amount is a sign if any, then digits with the decimals of the currency, ${atMost(currency)}`);
    }
    if (description.length > longestDescription) {
      problems.push({ code: 'long_description', row, message: `the description is over ${longestDescription} characters` });
    }
    if (!date || amount === undefined) continue;
    if (!amount) statement.zero += 1;
    else if (date < firstDate) statement.early += 1;
    else statement.lines.push({ row, date, amount, description });
  }
  for (const { row } of fewerSigns(paidOut)) {
    const message = 'money out has a minus on some lines and not on others: money that came back goes in the money in column, without the minus';
    problems.push({ code: 'mixed_minus', row, column: moneyOut, message });
  }
  return problems.length ? refused(...problems.toSorted((a, b) => a.row! - b.row!)) : statement;
}
