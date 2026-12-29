import { dateFormatOf, fullYear, writtenDay, type DateFormat } from '../../../../../libs/api/src/bank-text.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { Account, NewFixedAsset, OpeningEntry, OpeningLine } from '../../../../../libs/api/src/routes.ts';
import { headingAt, headings, type FileRow } from '../bank/file-columns.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { column, quoted } from './chart-file.ts';
import { totalWord } from './opening-file.ts';
import { orderExample, type DateOrder } from './date-order.ts';

export const mostAssets = 2000;
export const mostAccountNames = 50;
const mostMethodNames = 10;
const mostNamed = 20;

export const assetFileColumns = [
  { key: 'name', label: 'Asset name column', guesses: [/^(asset )?(name|description)$/i, /name|description|^asset$/i, /^item$/i] },
  { key: 'account', label: 'Asset account column, if any', none: 'One account for every row', guesses: [/^(asset )?account( code)?$/i, /account|class|group|categor/i] },
  { key: 'building', label: 'Building column, if any', none: 'No asset here is a building', guesses: [/building/i] },
  { key: 'bought', label: 'Bought on column', guesses: [/^(date )?(bought|purchased|acquired)$|^(purchase|acquisition) date$/i, /bought|purchase|acqui/i] },
  { key: 'available', label: 'In use from column, if any', none: 'The same day as bought', guesses: [/in use|available|start/i] },
  { key: 'cost', label: 'Cost column', guesses: [/^(original )?cost( price)?$/i, /cost/i] },
  { key: 'method', label: 'Method column', guesses: [/method/i, /^dep(reciation|n)?\.? type$/i] },
  { key: 'rate', label: 'Rate column', guesses: [/^(dep(reciation|n)? )?rate( ?%)?$/i, /rate/i, /^dep(reciation|n)?\.? ?%$/i] },
  { key: 'taxValue', label: 'Tax value at the year end column', guesses: [/(tax|closing|adjusted).*(value|wdv)/i, /tax value|book value|written down|wdv|closing/i] },
  { key: 'boost', label: 'Investment Boost claimed column, if any', none: 'No Investment Boost was claimed', guesses: [/boost/i] },
] as const;

export type AssetColumn = (typeof assetFileColumns)[number]['key'];

export type AssetChoice = Record<AssetColumn, string> & { at: number; order: '' | DateOrder };

export type Answers = { yearEnd: string; everyAccount: string; accounts: Readonly<Record<string, string>>; accumulated: Readonly<Record<string, string>>; methods: Readonly<Record<string, NewFixedAsset['method']>> };

export const noAnswers: Answers = { yearEnd: '', everyAccount: '', accounts: {}, accumulated: {}, methods: {} };

export function chosenColumns(rows: readonly FileRow[], at: number, before?: AssetChoice): AssetChoice {
  const names = headings(rows[at]!);
  const taken = new Set<string>();
  const picked = Object.fromEntries(
    assetFileColumns.map(({ key, guesses }) => {
      const found = column(names.filter((name) => !taken.has(name)), before?.[key], ...guesses);
      taken.add(found);
      return [key, found];
    }),
  ) as Record<AssetColumn, string>;
  return { ...picked, at, order: '' };
}

export const firstColumns = (rows: readonly FileRow[]) => chosenColumns(rows, headingAt(rows));

export type AssetEntry = { row: number } & Record<AssetColumn, string>;

function fileEntries(rows: readonly FileRow[], choice: AssetChoice) {
  const names = rows[choice.at]!.cells;
  return rows.slice(choice.at + 1).map(({ skip, cells }) => {
    const read = (name: string) => (name ? (cells[names.indexOf(name)] ?? '').trim() : '');
    const entry: AssetEntry = { row: skip + 1, ...(Object.fromEntries(assetFileColumns.map(({ key }) => [key, read(choice[key])])) as Record<AssetColumn, string>) };
    return { entry, total: !entry.bought && cells.some((cell) => totalWord.test(cell.trim())) };
  });
}

export const entries = (rows: readonly FileRow[], choice: AssetChoice): readonly AssetEntry[] => fileEntries(rows, choice).flatMap(({ entry, total }) => (total ? [] : [entry]));

export const totalRows = (rows: readonly FileRow[], choice: AssetChoice): readonly AssetEntry[] => fileEntries(rows, choice).flatMap(({ entry, total }) => (total ? [entry] : []));

const amountIn = (text: string, currency: string, decimals: number) => typedAmount(currency === 'NZD' ? text.replace(/^([+-]?)\$/, '$1') : text, decimals);

export function totalProblems(totals: readonly AssetEntry[], read: readonly AssetEntry[], choice: AssetChoice, currency: string, decimals: number): readonly string[] {
  if (totals.length > 1) return [`Rows ${totals.map(({ row }) => row).join(', ')} of the file all read as a total row. Leave one, for the whole file.`];
  const [total] = totals;
  if (!total) return [];
  return (['cost', 'taxValue', 'boost'] as const).flatMap((key) => {
    if (!total[key]) return [];
    const claimed = amountIn(total[key], currency, decimals);
    if (claimed === undefined) return [`Row ${total.row} of the file is the total row, and its “${choice[key]}” cannot be read.`];
    const amounts = read.map((entry) => (entry[key] ? amountIn(entry[key], currency, decimals) : 0n));
    if (amounts.includes(undefined)) return [];
    const sum = amounts.reduce<bigint>((all, amount) => all + amount!, 0n);
    const figure = (minor: bigint) => formatFigure(String(minor), decimals);
    return claimed === sum ? [] : [`The total row, row ${total.row}, says ${figure(claimed)} for “${choice[key]}”. The rows read add up to ${figure(sum)}.`];
  });
}

export function keptColumns(rows: readonly FileRow[], names: readonly string[], before: AssetChoice): AssetChoice | undefined {
  const at = rows.findIndex((row) => JSON.stringify(headings(row)) === JSON.stringify(names));
  if (at < 0) return undefined;
  const kept = { ...before, at };
  return dateAsked(entries(rows, kept), kept) ? kept : { ...kept, order: '' };
}

export function accountFor(word: string, answers: Answers, choices: readonly Account[]): string {
  if (Object.hasOwn(answers.accounts, word)) return answers.accounts[word]!;
  const alike = choices.filter(({ code, name }) => code === word || name.toLowerCase() === word.toLowerCase());
  return alike.length === 1 ? alike[0]!.code : '';
}

export function accountWords(read: readonly AssetEntry[], choices: readonly Account[]): readonly string[] {
  const codes = new Set(choices.map(({ code }) => code));
  return [...new Set(read.map(({ account }) => account))].filter((word) => word && !codes.has(word));
}

const accountOf = (entry: AssetEntry, choice: AssetChoice, answers: Answers, choices: readonly Account[]) =>
  choice.account ? accountFor(entry.account, answers, choices) : answers.everyAccount;

const methodWords = new Map<string, NewFixedAsset['method']>([
  ...['dv', 'd.v.', 'diminishing', 'diminishing value'].map((word) => [word, 'diminishing_value'] as const),
  ...['sl', 's.l.', 'straight line', 'straight-line'].map((word) => [word, 'straight_line'] as const),
]);

const methodFor = (word: string, answers: Answers): NewFixedAsset['method'] | undefined =>
  methodWords.get(word.toLowerCase()) ?? (Object.hasOwn(answers.methods, word) ? answers.methods[word] : undefined);

const foreignMethods = (read: readonly AssetEntry[]) => [...new Set(read.map(({ method }) => method))].filter((word) => word && !methodWords.has(word.toLowerCase()));

export function unknownMethods(read: readonly AssetEntry[]): readonly string[] {
  const words = foreignMethods(read);
  return words.length > mostMethodNames ? [] : words;
}

const datesOf = (read: readonly AssetEntry[], choice: AssetChoice) => read.flatMap(({ bought, available }) => (choice.available ? [bought, available] : [bought]));

export const dateAsked = (read: readonly AssetEntry[], choice: AssetChoice): string | undefined => orderExample(datesOf(read, choice));

const buildingWords = new Map([
  ...['yes', 'y', 'true'].map((word) => [word, 'yes'] as const),
  ...['', 'no', 'n', 'false'].map((word) => [word, 'no'] as const),
]);

function day(text: string, format: DateFormat): string | undefined {
  const written = writtenDay(fullYear(text), format);
  return written && !Number.isNaN(Date.parse(written)) && new Date(written).toISOString().startsWith(written) ? written : undefined;
}

const header = 'name,account,accumulated,building,bought,available,cost,method,rate,at,tax_value,boost_to_date';

export type Written = { csv: string; rows: readonly number[]; bought: readonly [string, string]; rates: readonly [string, string] } | { unread: readonly string[] };

export function written(read: readonly AssetEntry[], choice: AssetChoice, answers: Answers, choices: readonly Account[]): Written {
  const unread: string[] = [];
  const days: string[] = [];
  const rates: string[] = [];
  const format = choice.order || dateFormatOf(datesOf(read, choice));
  const lines = read.map((entry) => {
    const wrong = (what: string) => unread.push(`Row ${entry.row} of the file: ${what}`);
    const account = accountOf(entry, choice, answers, choices);
    const method = methodFor(entry.method, answers);
    const building = buildingWords.get(entry.building.toLowerCase());
    const bought = day(entry.bought, format);
    const available = choice.available ? day(entry.available, format) : bought;
    if (!account) wrong(entry.account ? `choose an account for “${entry.account}”.` : 'it has no asset account.');
    if (!bought) wrong('the day it was bought is not read.');
    else if (!available) wrong('the day it was in use from is not read.');
    if (!method) wrong(entry.method ? `choose the method for “${entry.method}”.` : 'it has no method.');
    if (!building) wrong(`the building column says “${entry.building}”. Write yes or no.`);
    const rate = entry.rate.replace(/\s*%$/, '');
    const fields = [entry.name, account, answers.accumulated[account] ?? '', building, bought, available, entry.cost, method, rate, answers.yearEnd, entry.taxValue, entry.boost];
    days.push(bought ?? '');
    rates.push(rate);
    return fields.map((field = '') => (/[",\r\n]/.test(field) ? quoted(field) : field)).join(',');
  });
  if (unread.length) return { unread };
  days.sort();
  rates.sort((one, other) => Number(one) - Number(other));
  return { csv: [header, ...lines].join('\n'), rows: read.map(({ row }) => row), bought: [days[0] ?? '', days.at(-1) ?? ''], rates: [rates[0] ?? '', rates.at(-1) ?? ''] };
}

export const tooManyNames = (read: readonly AssetEntry[]): boolean => new Set(read.map(({ account }) => account)).size > mostAccountNames;

export function stillNeeded(choice: AssetChoice, answers: Answers, read: readonly AssetEntry[]): string | null {
  const column = assetFileColumns.find((each) => !('none' in each) && !choice[each.key]);
  if (column) return `Choose the ${column.label.toLowerCase()}.`;
  if (!read.length) return 'The file has no rows under its headings.';
  if (read.length > mostAssets) return `The file has more than ${mostAssets.toLocaleString('en-NZ')} rows, the most the register takes.`;
  if (choice.account && tooManyNames(read)) return `The account column has more than ${mostAccountNames} different names. Check it is the right column.`;
  if (foreignMethods(read).length > mostMethodNames) return `The method column has more than ${mostMethodNames} different words. Check it is the right column.`;
  const example = dateAsked(read, choice);
  if (example && !choice.order) return `Say how the dates are written: ${example} can be read two ways.`;
  if (!answers.yearEnd) return 'Give the year end the tax values are at.';
  return choice.account || answers.everyAccount ? null : 'Choose the asset account.';
}

const rowProblems = new Map<string, string>([
  ['name', 'it needs a name of at most 100 characters.'],
  ['account_unfit', 'its account cannot hold an asset. Choose an asset account that is not a bank account and that the books use for nothing else.'],
  ['same_account', 'accumulated depreciation is on the same account as the asset.'],
  ['invalid_date', 'check its dates.'],
  ['available_before_bought', 'the day it was in use from is before the day it was bought.'],
  ['invalid_rate', 'the rate is not a percentage from 0 to 100 with at most two decimals.'],
  ['available_after_register', 'it was not yet in use at the year end.'],
  ['boost_too_early', 'it has Investment Boost, which starts with assets first in use on 22 May 2025.'],
  ['already_registered', 'the register already has an asset with this name, day bought and cost.'],
  ['listed_twice', 'the file already has an asset with this name, day bought and cost further up.'],
]);

const wholeProblems = new Map<string, string>([
  ['no_balance_date', 'The books have no balance date yet, so the financial year is not known.'],
  ['not_a_year_end', 'The year end you gave is not the last day of a financial year.'],
  ['too_many_assets', 'The register cannot take that many: it holds 2,000 assets, removed ones counted.'],
]);

const amountLabels: Readonly<Record<string, AssetColumn>> = { cost: 'cost', tax_value: 'taxValue', boost_to_date: 'boost' };

export const firstNamed = (problems: readonly string[], found = problems.length): readonly string[] =>
  found < mostNamed ? problems : [...problems.slice(0, mostNamed), `Only the first ${mostNamed} problems are looked at: there may be more.`];

export function fileProblems(details: readonly ErrorDetail[], rows: readonly number[], choice: AssetChoice): readonly string[] {
  const said = details.map(({ code, row, column }) => {
    const whole = wholeProblems.get(code);
    if (whole) return whole;
    const at = rows[(row ?? 0) - 2];
    if (at === undefined) return undefined;
    if (code !== 'invalid_amount') return rowProblems.has(code) ? `Row ${at} of the file: ${rowProblems.get(code)}` : undefined;
    const heading = choice[amountLabels[column ?? ''] ?? 'cost'];
    return `Row ${at} of the file: check “${heading}”. It must be a number, the cost more than zero, and the tax value and Boost together no more than the cost.`;
  });
  const named = [...new Set(said.filter((each) => each !== undefined))];
  return named.length ? firstNamed(named, details.filter(({ code }) => !wholeProblems.has(code)).length) : named;
}

export const openingLines = (entry: OpeningEntry | null): readonly OpeningLine[] | null =>
  entry && !entry.reversed && (entry.state === 'booked' || entry.state === 'pending') ? entry.lines : null;

export type Beside = { codes: readonly string[]; taxValue: bigint; opening: bigint | null };

export function beside(read: readonly AssetEntry[], choice: AssetChoice, answers: Answers, choices: readonly Account[], lines: readonly OpeningLine[] | null, currency: string, decimals: number): readonly Beside[] {
  const groups = new Map<string, { codes: Set<string>; accounts: Set<string>; taxValue: bigint }>();
  for (const entry of read) {
    const code = accountOf(entry, choice, answers, choices);
    const accumulated = answers.accumulated[code] ?? '';
    const key = accumulated || code;
    const group = groups.get(key) ?? { codes: new Set<string>(), accounts: new Set<string>(), taxValue: 0n };
    group.codes.add(code);
    group.accounts.add(code);
    if (accumulated) group.accounts.add(accumulated);
    group.taxValue += amountIn(entry.taxValue, currency, decimals) ?? 0n;
    groups.set(key, group);
  }
  const balance = (code: string) => (lines ?? []).filter((line) => line.code === code).reduce((sum, { side, amount, home }) => sum + (side === 'debit' ? 1n : -1n) * BigInt((home ?? amount).amount), 0n);
  return [...groups.values()].map(({ codes, accounts, taxValue }) => ({ codes: [...codes], taxValue, opening: lines && [...accounts].reduce((sum, code) => sum + balance(code), 0n) }));
}
