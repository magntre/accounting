import { headingAt, headings, type FileRow } from '../bank/file-columns.ts';
import { typedAmount, wireAmount } from '../bank/parts-draft.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Account } from './books-api.ts';
import { column, inTheirFile, mostWords, quoted } from './chart-file.ts';
import { rowProblem } from './opening-texts.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';

export type Money = { readonly currency: string; readonly decimals: number };

export type Choice = {
  readonly at: number;
  readonly code: string;
  readonly sides: boolean;
  readonly amount: string;
  readonly debit: string;
  readonly credit: string;
  readonly totalColumn: string;
  readonly totalText: string;
  readonly accounts: Readonly<Record<string, string>>;
};

export type Balance = { readonly row: number; readonly code: string; readonly debit: bigint; readonly credit: bigint };

type Line = { readonly row: number; readonly theirs: string; readonly debit: bigint | undefined; readonly credit: bigint | undefined; readonly currency: string | undefined };

const ourHeadings = ['code,debit,credit', 'code,debit,credit,currency,home_value'];

export const isOurFile = (rows: readonly FileRow[]): boolean => rows[0]?.skip === 0 && ourHeadings.includes(rows[0].cells.join());

const totalWord = /^(grand )?totals?:?$/i;

export function chosenAt(rows: readonly FileRow[], at: number, before?: Choice): Choice {
  const row = rows[at]!;
  const names = headings(row);
  const code = column(names, before?.code, /^(account )?(code|number|no\.?)$/i, /code|number/i);
  const amount = column(names, before?.amount, /^(amount|balance|net)$/i, /amount|balance/i);
  const debit = column(names, before?.debit, /debit|^dr\.?$/i);
  const credit = column(names, before?.credit, /credit|^cr\.?$/i);
  const below = rows.slice(at + 1).flatMap(({ cells }) => cells.map((cell, place) => ({ cell: cell.trim(), name: row.cells[place] ?? '' })));
  const total = below.find(({ cell, name }) => totalWord.test(cell) && names.includes(name));
  const kept = before?.totalColumn && names.includes(before.totalColumn);
  return {
    at,
    code,
    sides: Boolean(debit && credit) || !amount,
    amount,
    debit,
    credit,
    totalColumn: kept ? before.totalColumn : (total?.name ?? ''),
    totalText: kept ? before.totalText : (total?.cell ?? ''),
    accounts: before?.accounts ?? {},
  };
}

export const firstChoice = (rows: readonly FileRow[], before?: Choice): Choice => chosenAt(rows, headingAt(rows), before);

const homeWritten = (written: string, { currency }: Money) =>
  /^-?$|\d/.test(written) || [currency, ...(currency === 'NZD' ? ['NZ$', '$'] : [])].includes(written);

const otherCurrency = (heading: string, { currency }: Money) =>
  (heading.toUpperCase().match(/\b[A-Z]{3}\b/g) ?? []).find((word) => word !== currency && Intl.supportedValuesOf('currency').includes(word));

function amountRead(written: string, { currency, decimals }: Money): bigint | undefined {
  const text = written.trim();
  if (text === '' || text === '-') return 0n;
  const [, bracketed] = /^\((.*)\)$/.exec(text) ?? [];
  const inner = bracketed ?? text;
  const plain = currency === 'NZD' ? inner.replace(/^([+\-−]?)\$/, '$1') : inner;
  if (bracketed !== undefined && !/^\d/.test(plain)) return undefined;
  const value = typedAmount(plain, decimals);
  return value !== undefined && bracketed !== undefined ? -value : value;
}

const named = ({ code, sides, amount, debit, credit }: Choice): readonly string[] => [code, ...(sides ? [debit, credit] : [amount])];

function linesOf(rows: readonly FileRow[], choice: Choice, money: Money) {
  const heading = rows[choice.at]!.cells;
  const places = named(choice).map((name) => (name ? heading.indexOf(name) : -1));
  if (places.includes(-1) || new Set(places).size < places.length) return undefined;
  const currencies = heading.flatMap((name, at) => (/currency|denomination|\b(ccy|curr?)\b/i.test(name) ? [at] : []));
  const marked = choice.totalText.trim().toLowerCase();
  const totalAt = choice.totalColumn && marked ? heading.indexOf(choice.totalColumn) : -1;
  const lines: Line[] = [];
  const totals: Line[] = [];
  for (const { skip, cells } of rows.slice(choice.at + 1)) {
    const [theirs, first, second] = places.map((place) => (cells[place] ?? '').trim());
    const one = amountRead(first!, money);
    const sides = choice.sides
      ? { debit: one, credit: amountRead(second!, money) }
      : { debit: one === undefined ? undefined : one > 0n ? one : 0n, credit: one === undefined ? undefined : one < 0n ? -one : 0n };
    const line = { row: skip + 1, theirs: theirs!, currency: currencies.map((at) => (cells[at] ?? '').trim().toUpperCase()).find((code) => !homeWritten(code, money)), ...sides };
    const isTotal = totalAt >= 0 && (cells[totalAt] ?? '').trim().toLowerCase().startsWith(marked);
    (isTotal ? totals : lines).push(line);
  }
  return { lines, totals };
}

const empty = ({ debit, credit }: Line) => debit === 0n && credit === 0n;

const chartCodes = (accounts: readonly Account[]) => new Set(accounts.map(({ code }) => code));

export function unknownCodes(rows: readonly FileRow[], choice: Choice, accounts: readonly Account[], money: Money): readonly string[] {
  const lines = linesOf(rows, choice, money)?.lines.filter((line) => !empty(line)) ?? [];
  const ours = chartCodes(accounts);
  return [...new Set(lines.map(({ theirs }) => theirs).filter((theirs) => theirs && !ours.has(theirs)))];
}

export const matched = (theirs: string, { accounts }: Choice): string => (Object.hasOwn(accounts, theirs) ? accounts[theirs]! : '');

export function readBalances(rows: readonly FileRow[], choice: Choice, accounts: readonly Account[], money: Money) {
  const read = linesOf(rows, choice, money);
  const ours = chartCodes(accounts);
  const balances: Balance[] = (read?.lines.filter((line) => !empty(line)) ?? []).map(({ row, theirs, debit, credit }) => ({
    row,
    code: ours.has(theirs) ? theirs : matched(theirs, choice),
    debit: debit ?? 0n,
    credit: credit ?? 0n,
  }));
  return { balances, left: read?.lines.filter(empty).map(({ row }) => row) ?? [], totals: read?.totals.map(({ row }) => row) ?? [] };
}

const sum = (lines: readonly Line[], side: 'debit' | 'credit') => lines.reduce((total, line) => total + (line[side] ?? 0n), 0n);

export function unfinished(rows: readonly FileRow[], choice: Choice, accounts: readonly Account[], money: Money): string | null {
  const read = linesOf(rows, choice, money);
  if (!read) return choice.sides ? 'Choose a column of its own for the code, the debits and the credits.' : 'Choose a column of its own for the code and the amount.';
  const { lines, totals } = read;
  const inTheirs = named(choice).slice(1).find((name) => otherCurrency(name, money));
  if (inTheirs) return `The column ${inTheirs} is in ${otherCurrency(inTheirs, money)}, and these columns are read as ${money.currency}. Type the balances below instead, or use a file with our headings.`;
  const unread = [...lines, ...totals].find(({ debit, credit }) => debit === undefined || credit === undefined);
  if (unread) return `Row ${unread.row}: the amount cannot be read. Check the columns chosen.`;
  const minus = choice.sides && lines.find(({ debit, credit }) => debit! < 0n || credit! < 0n);
  if (minus) return `Row ${minus.row}: a minus or brackets in a debit or credit column is not read. Put the amount in the other column in the file.`;
  const foreign = lines.find((line) => !empty(line) && line.currency);
  if (foreign) return `Row ${foreign.row} is in ${foreign.currency}, and these columns are read as ${money.currency}. Type the balances below instead, or use a file with our headings.`;
  const marks = !choice.sides && rows.slice(choice.at + 1).find(({ cells }) => cells.some((cell) => /^(dr|cr)\.?$/i.test(cell.trim())));
  if (marks) return `Row ${marks.skip + 1} says Dr or Cr beside the amount, which is not read with one column. Choose a debit and a credit column, or use a file with our headings.`;
  const codes = chartCodes(accounts);
  const unmarked = lines.find((line) => !empty(line) && !codes.has(line.theirs) && /\btotals?\b/i.test(line.theirs));
  if (unmarked) return `Row ${unmarked.row} looks like a total row, so it is not matched to an account. Name it under Total row.`;
  const marked = choice.totalText.trim();
  if (marked && !choice.totalColumn) return 'Choose the column that marks the total row.';
  if (marked && !totals.length) return `No row starts with "${marked}" in ${choice.totalColumn}.`;
  if (totals.length > 1) return `Rows ${totals.map(({ row }) => row).join(', ')} all read as the total row. Only one row may.`;
  const account = totals.find(({ theirs }) => codes.has(theirs) || /\d/.test(theirs));
  if (account) return `Row ${account.row} has the code of an account, so it cannot be the total row.`;
  const amounts = lines.filter((line) => !empty(line));
  const nameless = amounts.find(({ theirs }) => !theirs);
  if (nameless) return `Row ${nameless.row} has an amount and no account code. If it is a total, say so under Total row.`;
  if (totals.length) {
    const figure = (minor: bigint) => formatFigure(String(minor), money.decimals);
    const [total] = totals;
    const [debits, credits] = [sum(amounts, 'debit'), sum(amounts, 'credit')];
    const agrees = choice.sides ? total!.debit === debits && total!.credit === credits : total!.debit! - total!.credit! === debits - credits;
    if (!agrees) {
      const said = (debit: bigint, credit: bigint) =>
        choice.sides ? `debits ${figure(debit)} and credits ${figure(credit)}` : `${figure(debit > credit ? debit - credit : credit - debit)} ${debit < credit ? 'credit' : 'debit'}`;
      return `The total row, row ${total!.row}, says ${said(total!.debit!, total!.credit!)}. The rows read add up to ${said(debits, credits)}.`;
    }
  }
  const unknown = unknownCodes(rows, choice, accounts, money);
  if (unknown.length > mostWords) return `${unknown.length} codes in the file are not in the chart of accounts. Add the accounts first, or check the code column.`;
  if (unknown.some((theirs) => !matched(theirs, choice))) return 'Choose an account for each code that is not in the chart.';
  return amounts.length ? null : 'No row has an amount, so there is nothing to check.';
}

export function ourFile(balances: readonly Balance[], { decimals }: Money): Blob {
  const written = (minor: bigint) => (minor === 0n ? '' : wireAmount(minor, decimals));
  const lines = balances.map(({ code, debit, credit }) => [code, written(debit), written(credit)].map(quoted).join());
  return new Blob([['code,debit,credit', ...lines].join('\n') + '\n']);
}

export function theirProblem(detail: ErrorDetail, sent: readonly Balance[]): string {
  const theirs = inTheirFile(detail, sent);
  if (detail.code !== 'currency') return rowProblem(theirs);
  return `Row ${theirs.row}: this account holds money in another currency, and these columns do not say how much of it. Type the balances below instead, or use a file with our headings.`;
}
