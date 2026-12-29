import { headingAt, headings, type FileRow } from '../bank/file-columns.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { accountTypes } from './chart-texts.ts';

export const leftOut = 'leave';
export const mostWords = 30;
export const tooLarge = 'The file is over 256 KB, the most a chart file can be. Nothing was sent.';
const mostRows = 5000;
export const mostAccounts = 500;

export type Choice = { readonly at: number; readonly code: string; readonly name: string; readonly type: string; readonly words: Readonly<Record<string, string>> };
export type ReadAccount = { readonly row: number; readonly code: string; readonly name: string; readonly type: string };

const known: Readonly<Record<string, string>> = {
  asset: 'asset', assets: 'asset', inventory: 'asset', prepayment: 'asset', 'current asset': 'asset', 'fixed asset': 'asset', 'non-current asset': 'asset',
  liability: 'liability', liabilities: 'liability', 'current liability': 'liability', 'non-current liability': 'liability', 'term liability': 'liability',
  equity: 'equity',
  income: 'income', revenue: 'income', sales: 'income', 'other income': 'income',
  expense: 'expense', expenses: 'expense', overhead: 'expense', overheads: 'expense', 'other expense': 'expense', 'direct costs': 'expense', 'cost of sales': 'expense',
};

export const isOurFile = (rows: readonly FileRow[]): boolean => rows[0]?.skip === 0 && rows[0].cells.join() === 'code,name,type';

export function unread(rows: readonly FileRow[] | null): string | null {
  if (!rows) return 'The file could not be read. Save it as CSV UTF-8 and choose it again. Nothing was sent.';
  if (isOurFile(rows)) return null;
  return rows.length > mostRows ? 'The file has too many rows to read. Keep only the accounts and choose it again.' : null;
}

export function column(names: readonly string[], given: string | undefined, ...guesses: readonly RegExp[]): string {
  if (given && names.includes(given)) return given;
  const found = guesses.map((words) => names.filter((name) => words.test(name.trim().replace(/^\*/, '')))).find((found) => found.length === 1);
  return found?.[0] ?? '';
}

export function chosenAt(rows: readonly FileRow[], at: number, before?: Choice): Choice {
  const names = headings(rows[at]!);
  return {
    at,
    code: column(names, before?.code, /^(account )?(code|number|no\.?)$/i, /code|number/i),
    name: column(names, before?.name, /^(account )?name$/i, /name|^account$/i),
    type: column(names, before?.type, /^(account )?type$/i, /type/i),
    words: Object.fromEntries(Object.entries(before?.words ?? {}).filter(([, ours]) => ours !== leftOut)),
  };
}

export const firstChoice = (rows: readonly FileRow[], before?: Choice): Choice => chosenAt(rows, headingAt(rows), before);

function cellsOf(rows: readonly FileRow[], { at, code, name, type }: Choice): readonly ReadAccount[] {
  const places = [code, name, type].map((column) => (column ? rows[at]!.cells.indexOf(column) : -1));
  if (places.includes(-1) || new Set(places).size < 3) return [];
  return rows.slice(at + 1).map(({ skip, cells }) => {
    const [theirCode, theirName, theirType] = places.map((place) => (cells[place] ?? '').trim());
    return { row: skip + 1, code: theirCode!, name: theirName!, type: theirType! };
  });
}

export const typeWords = (rows: readonly FileRow[], choice: Choice): readonly string[] => [...new Set(cellsOf(rows, choice).map(({ type }) => type))];

export const meaning = (word: string, { words }: Choice): string =>
  (Object.hasOwn(words, word) ? words[word] : Object.hasOwn(known, word.toLowerCase()) ? known[word.toLowerCase()] : '') ?? '';

export function readAccounts(rows: readonly FileRow[], choice: Choice) {
  const all = cellsOf(rows, choice);
  const empty = ({ code, name, type }: ReadAccount) => !code && !name && !type;
  const out = (account: ReadAccount) => empty(account) || meaning(account.type, choice) === leftOut;
  return {
    accounts: all.filter((account) => !out(account)).map((account) => ({ ...account, type: meaning(account.type, choice) })),
    left: all.filter(out).map(({ row }) => row),
  };
}

export function unfinished(rows: readonly FileRow[], choice: Choice): string | null {
  if (!cellsOf(rows, choice).length) return 'Choose a column of its own for the code, the name and the type.';
  const words = typeWords(rows, choice);
  if (words.length > mostWords) return `That type column has ${words.length} different values. Check it is the type column.`;
  if (words.some((word) => !meaning(word, choice))) return 'Say what each type in the file is.';
  const { length } = readAccounts(rows, choice).accounts;
  if (length > mostAccounts) return `That is ${length} accounts, and one chart file holds up to ${mostAccounts}.`;
  return length ? null : 'Every row is left out, so there is nothing to check.';
}

export const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;

export const ourFile = (accounts: readonly ReadAccount[]): Blob =>
  new Blob([['code,name,type', ...accounts.map(({ code, name, type }) => [code, name, type].map(quoted).join())].join('\n') + '\n']);

export const inTheirFile = (detail: ErrorDetail, accounts: readonly { readonly row: number }[]): ErrorDetail =>
  detail.row === undefined ? detail : { ...detail, row: accounts[detail.row - 2]?.row };

export const typeLabel = (type: string): string => accountTypes.find((known) => known.type === type)?.label ?? type;
