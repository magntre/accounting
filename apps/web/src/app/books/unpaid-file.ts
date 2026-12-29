import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { dateFormatOf, fullYear, writtenDay, type DateFormat } from '../../../../../libs/api/src/bank-text.ts';
import { headingAt, headings, type FileRow } from '../bank/file-columns.ts';
import { wireAmount } from '../bank/parts-draft.ts';
import { taxed } from '../documents/repeat-draft.ts';
import { column, quoted } from './chart-file.ts';
import { orderExample } from './date-order.ts';
import { amountRead, currencyHeading, homeWritten, otherCurrency, totalWord, type Money } from './opening-file.ts';
import type { Kind } from './unpaid-typed.ts';
import { creditWords } from './unpaid-texts.ts';

export type Held = 'held' | 'not_held';
export type Order = '' | DateFormat;
export type ColumnKey = 'number' | 'party' | 'date' | 'gross' | 'tax' | 'due';
export type ItemChoice = { readonly at: number; readonly kind: Kind; readonly order: Order; readonly account: string; readonly code: string } & Readonly<Record<ColumnKey, string>> & {
    readonly totalColumn: string;
    readonly totalText: string;
    readonly codes: Readonly<Record<string, string>>;
    readonly held: Readonly<Record<string, Held>>;
  };
export type ItemChange = (now: ItemChoice) => ItemChoice;
type Line = { readonly row: number; readonly gross: bigint; readonly tax: bigint };
export type Item = {
  readonly key: string;
  readonly number: string;
  readonly party: string;
  readonly date: string;
  readonly due: string;
  readonly gross: bigint;
  readonly tax: bigint;
  readonly code: string;
  readonly held: Held | undefined;
  readonly lines: readonly Line[];
};

export const largestTheirs = 256 * 1024;
const mostRows = 5000;
export const mostSent = 1000;
const ourHeadings = 'kind,number,party,date,account,code,gross,tax,supply_info';

export const isOurItems = (rows: readonly FileRow[]): boolean => rows[0]?.skip === 0 && rows[0].cells.join().startsWith(ourHeadings);

export function unread(rows: readonly FileRow[] | null): string | null {
  if (!rows) return 'The file could not be read. Save it as CSV UTF-8 and choose it again. Nothing was sent.';
  return !isOurItems(rows) && rows.length > mostRows ? 'The file has too many rows to read. Keep only what is unpaid and choose it again.' : null;
}

export const forKind = (choice: ItemChoice, kind: Kind): ItemChoice => ({ ...choice, kind, account: '', code: '', codes: {}, held: {} });

export const picked = (choice: ItemChoice, key: ColumnKey, column: string): ItemChoice => ({
  ...choice,
  [key]: column,
  ...((key === 'date' || key === 'due') && { order: '' }),
  ...((key === 'number' || key === 'party') && { codes: {}, held: {} }),
});

export function answered(choice: ItemChoice, keys: readonly string[], held: string): ItemChoice {
  const rest = Object.entries(choice.held).filter(([key]) => !keys.includes(key));
  const given = held === 'held' || held === 'not_held' ? keys.map((key) => [key, held] as const) : [];
  return { ...choice, held: Object.fromEntries([...rest, ...given]) };
}

export const unregistered = (choice: ItemChoice): ItemChoice => ({ ...choice, tax: '', code: '', codes: {}, held: {} });

export function itemsAt(rows: readonly FileRow[], at: number, before?: ItemChoice): ItemChoice {
  const row = rows[at]!;
  const names = headings(row);
  const below = rows.slice(at + 1).flatMap(({ cells }) => cells.map((cell, place) => ({ cell: cell.trim(), name: row.cells[place] ?? '' })));
  const total = below.find(({ cell, name }) => totalWord.test(cell) && names.includes(name));
  const kept = before?.totalColumn && names.includes(before.totalColumn);
  return {
    at,
    kind: before?.kind ?? 'invoice',
    order: '',
    account: before?.account ?? '',
    code: before?.code ?? '',
    number: column(names, before?.number, /^((invoice|bill|document) )?(number|no\.?|#)$/i, /invoice|bill|reference|number/i),
    party: column(names, before?.party, /^(customer|supplier|contact|name)( name)?$/i, /customer|supplier|contact|name/i),
    date: column(names, before?.date, /^((invoice|bill|issue) )?date$/i, /issued|date/i),
    gross: column(names, before?.gross, /^(amount due|balance|outstanding|owing|unpaid)$/i, /^(?!due$)(?!.*\b(date|days|ex|excl|excluding|net|before)\b)(?!(?!.*\binc).*\b(gst|tax)\b).*(unpaid|\bdue\b|balance|outstanding|owing)/i),
    tax: column(names, before?.tax, /^(gst|tax)( amount)?$/i, /gst|tax amount/i),
    due: column(names, before?.due, /^due( date)?$/i, /due date/i),
    totalColumn: kept ? before.totalColumn : (total?.name ?? ''),
    totalText: kept ? before.totalText : (total?.cell ?? ''),
    codes: {},
    held: {},
  };
}

export const firstItems = (rows: readonly FileRow[], before?: ItemChoice): ItemChoice => itemsAt(rows, headingAt(rows), before);

function cellsOf(rows: readonly FileRow[], choice: ItemChoice) {
  const heading = rows[choice.at]!.cells;
  const needed = [choice.number, choice.party, choice.date, choice.gross];
  const places = [...needed, choice.tax, choice.due].map((name) => (name ? heading.indexOf(name) : -1));
  const taken = places.filter((place) => place >= 0);
  if (needed.some((name) => !name) || new Set(taken).size < taken.length) return undefined;
  const marked = choice.totalText.trim().toLowerCase();
  const totalAt = choice.totalColumn && marked ? heading.indexOf(choice.totalColumn) : -1;
  const currencies = heading.flatMap((name, at) => (currencyHeading.test(name) ? [at] : []));
  return rows.slice(choice.at + 1).map(({ skip, cells }) => {
    const [number, party, date, gross, tax, due] = places.map((place) => (cells[place] ?? '').trim());
    return {
      row: skip + 1,
      number: number!,
      party: party!,
      date: fullYear(date!),
      gross: gross!,
      tax: tax!,
      due: fullYear(due!),
      currencies: currencies.map((at) => (cells[at] ?? '').trim().toUpperCase()),
      total: totalAt >= 0 && (cells[totalAt] ?? '').trim().toLowerCase().startsWith(marked),
    };
  });
}

export const named = ({ number, party }: { readonly number: string; readonly party: string }): string => `${number} (${party})`;

export const orderAsked = (rows: readonly FileRow[], choice: ItemChoice): string | undefined =>
  orderExample((cellsOf(rows, choice) ?? []).flatMap(({ date, due }) => [date, due]));

export function readItems(rows: readonly FileRow[], choice: ItemChoice, money: Money) {
  const cells = cellsOf(rows, choice) ?? [];
  const format = choice.order || dateFormatOf(cells.flatMap(({ date, due }) => [date, due]));
  const items = new Map<string, Item>();
  const left: number[] = [];
  const totals: number[] = [];
  let problem: string | null = null;
  let claimed: bigint | undefined;
  const refuse = (row: number, words: string) => (problem ??= `Row ${row}: ${words}`);
  for (const { row, number, party, date, gross, tax, due, currencies, total } of cells) {
    const amount = amountRead(gross, money);
    const within = amountRead(tax, money);
    if (total) {
      totals.push(row);
      claimed = amount;
      if (amount === undefined) refuse(row, 'the total cannot be read.');
      continue;
    }
    if (!number && !party && !date && amount === 0n && within === 0n) continue;
    const foreign = currencies.find((written) => !homeWritten(written, money));
    const missing = [!number && 'number', !party && 'customer or supplier', !date && 'date'].filter(Boolean);
    const day = writtenDay(date, format);
    const dueDay = due ? writtenDay(due, format) : '';
    if (amount === undefined || within === undefined) refuse(row, 'the amount cannot be read. Check the columns chosen.');
    else if (amount === 0n && within === 0n && !missing.length) left.push(row);
    else if (amount === 0n) refuse(row, 'it has no amount, so it is not an invoice or bill. Take headings and other such rows out of the file.');
    else if (missing.length) refuse(row, `it has an amount and no ${missing.join(' or ')}. Each row needs its own. If it is a total, say so under Total row.`);
    else if (day === undefined || dueDay === undefined) refuse(row, 'the date cannot be read.');
    else if (foreign) refuse(row, `it is in ${foreign}, and these columns are read as ${money.currency}. Type that one by hand, or use a file with our headings.`);
    else {
      const key = JSON.stringify([party, number]);
      const before = items.get(key);
      items.set(key, {
        key,
        number,
        party,
        date: before?.date ?? day,
        due: before?.due ?? dueDay,
        gross: (before?.gross ?? 0n) + amount,
        tax: (before?.tax ?? 0n) + within,
        code: Object.hasOwn(choice.codes, key) ? choice.codes[key]! : choice.code,
        held: Object.hasOwn(choice.held, key) ? choice.held[key] : undefined,
        lines: [...(before?.lines ?? []), { row, gross: amount, tax: within }],
      });
      if (before && (before.date !== day || before.due !== dueDay)) refuse(row, `${named(before)} has another date than its first row.`);
      if (before?.lines.some((line) => line.gross === amount)) refuse(row, `${named(before)} already has a row with this amount. Keep one row if it is the whole invoice or bill, or add the rows into one.`);
    }
  }
  const found = [...items.values()];
  const sum = found.reduce((all, { gross }) => all + gross, 0n);
  if (totals.length > 1) problem ??= `Rows ${totals.join(', ')} all read as the total row. Only one row may.`;
  if (choice.totalText.trim() && !choice.totalColumn) problem ??= 'Choose the column that marks the total row.';
  if (choice.totalText.trim() && choice.totalColumn && !totals.length) problem ??= `No row starts with "${choice.totalText.trim()}" in ${choice.totalColumn}.`;
  if (claimed !== undefined && claimed !== sum) {
    const figure = (minor: bigint) => formatFigure(String(minor), money.decimals);
    problem ??= `The total row, row ${totals[0]}, says ${figure(claimed)}. The rows read add up to ${figure(sum)}.`;
  }
  return { items: found, left, totals, sum, problem };
}

export const asksHeld = ({ kind }: ItemChoice, { tax, code }: Item): boolean => kind === 'bill' && tax !== 0n && taxed(code);

export const unheld = (items: readonly Item[], choice: ItemChoice): Item[] => items.filter((item) => asksHeld(choice, item) && !item.held);

export function itemsUnfinished(rows: readonly FileRow[], choice: ItemChoice, money: Money, registered: boolean): string | null {
  if (!cellsOf(rows, choice)) return 'Choose a column of its own for the number, the customer or supplier, the date and the amount.';
  const inTheirs = [choice.gross, choice.tax].find((name) => name && otherCurrency(name, money));
  if (inTheirs) return `The column ${inTheirs} is in ${otherCurrency(inTheirs, money)}, and these columns are read as ${money.currency}. Type these by hand, or use a file with our headings.`;
  const example = orderAsked(rows, choice);
  if (example && !choice.order) return `Say how the dates are written: ${example} can be read two ways.`;
  const { items, problem } = readItems(rows, choice, money);
  if (problem) return problem;
  if (!items.length) return 'No invoice or bill with an amount was read.';
  if (items.reduce((all, { lines }) => all + lines.length, 0) > mostSent) return 'That is more than 1,000 rows with an amount. Split the file.';
  const credit = items.find(({ gross }) => gross < 0n);
  if (credit) return creditWords(credit.lines.find((line) => line.gross < 0n)!.row, choice.kind, formatFigure(String(-credit.gross), money.decimals), credit.party);
  if (!choice.account) return 'Choose the account.';
  const uncoded = registered ? items.filter(({ code }) => !code) : [];
  if (uncoded.length) return `Choose a GST code for ${uncoded.map(named).slice(0, 10).join(', ')}.`;
  const untaxed = !choice.tax && items.find(({ code }) => taxed(code));
  if (untaxed) return `Choose the column that holds the GST, or a code without GST for ${named(untaxed)}.`;
  const waiting = unheld(items, choice);
  return waiting.length ? `Say whether you hold the tax invoice for ${waiting.map(named).slice(0, 10).join(', ')}.` : null;
}

export function itemsFile(items: readonly Item[], choice: ItemChoice, { decimals }: Money) {
  const lines = items.flatMap((item) => item.lines.map((line) => ({ item, line })));
  const written = lines.map(({ item, line }) => {
    const { code } = item;
    const tax = line.tax === 0n && !taxed(code) ? '' : wireAmount(line.tax, decimals);
    const held = asksHeld(choice, item) && line.tax !== 0n ? (item.held ?? '') : '';
    return [choice.kind, item.number, item.party, item.date, choice.account, code, wireAmount(line.gross, decimals), tax, held, item.due].map(quoted).join(',');
  });
  return { file: new Blob([`${ourHeadings},due_date\n${written.join('\n')}\n`]), rows: lines.map(({ line }) => ({ row: line.row })) };
}
