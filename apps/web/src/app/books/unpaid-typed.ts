import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { Money, OpeningItemRemoved } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { typedAmount, wireAmount } from '../bank/parts-draft.ts';
import type { JournalChoices } from '../journals/journals-api.ts';
import { emptyLine, taxed, type Choices, type LineText } from '../documents/repeat-draft.ts';
import { fileProblem } from './file-texts.ts';
import { problem, rowProblem } from './unpaid-texts.ts';

export type Kind = 'invoice' | 'bill';
export type TypedItem = {
  readonly kind: Kind;
  readonly number: string;
  readonly party: string;
  readonly date: string;
  readonly dueDate: string;
  readonly currency: string;
  readonly lines: readonly LineText[];
};

export const emptyItem = (kind: Kind, currency: string): TypedItem => ({ kind, number: '', party: '', date: '', dueDate: '', currency, lines: [emptyLine(1)] });

export const typedChoices = (kind: Kind, { registered, accounts, taxCodes }: JournalChoices): Choices => ({
  registered,
  accounts: accounts.filter(({ role }) => !role || role === 'sales'),
  taxCodes: taxCodes.filter(({ direction }) => direction !== (kind === 'invoice' ? 'purchase' : 'sale')),
});

export function typedAgain({ kind, number, party, date, dueDate, lines }: OpeningItemRemoved, typing: Pick<Typing, 'home' | 'decimals'>): TypedItem {
  const figure = ({ amount, currency }: Money) => wireAmount(BigInt(amount), decimalsOf(currency, typing));
  return {
    ...{ kind, number, party, date, dueDate: dueDate ?? '', currency: lines[0]!.gross.currency },
    lines: lines.map((line, index) => ({
      ...emptyLine(index + 1),
      account: line.account,
      taxCode: line.code ?? '',
      amount: figure(line.gross),
      tax: line.code && taxed(line.code) ? figure(line.tax) : null,
      supplyInfo: line.supplyInfo ?? '',
      worth: line.worth ? figure(line.worth) : '',
    })),
  };
}

const filled = (line: LineText) => [line.account, line.taxCode, line.amount.trim(), line.tax, line.supplyInfo, line.worth].some(Boolean);

export const started = ({ number, party, date, dueDate, lines }: TypedItem) => [number.trim(), party.trim(), date, dueDate].some(Boolean) || lines.some(filled);

const columns = ['kind', 'number', 'party', 'date', 'account', 'code', 'gross', 'tax', 'supply_info', 'due_date', 'currency', 'home_value'];

export type Typing = { readonly registered: boolean; readonly home: string; readonly decimals: number };

export const decimalsOf = (currency: string, { home, decimals }: Pick<Typing, 'home' | 'decimals'>) => (currency === home ? decimals : 2);

const plain = (text: string, decimals: number) => {
  const minor = typedAmount(text, decimals);
  return minor === undefined ? text.trim() : wireAmount(minor, decimals);
};

const quoted = (field: string) => `"${field.replaceAll('"', '""')}"`;

export const sent = (item: Pick<TypedItem, 'lines'>): readonly LineText[] => (item.lines.some(filled) ? item.lines.filter(filled) : item.lines.slice(0, 1));

export function typedFile(item: TypedItem, typing: Typing): string {
  const { registered, home } = typing;
  const foreign = item.currency !== home;
  const rows = sent(item).map((line) => {
    const code = registered ? line.taxCode : '';
    const tax = taxed(code) ? plain(line.tax ?? '', decimalsOf(item.currency, typing)) : '';
    const held = item.kind === 'bill' && /[1-9]/.test(tax) ? (line.supplyInfo ?? '') : '';
    const fields = [
      ...[item.kind, item.number, item.party, item.date, line.account, code],
      ...[plain(line.amount, decimalsOf(item.currency, typing)), tax, held, item.dueDate],
      ...[foreign ? item.currency : '', foreign ? plain(line.worth ?? '', typing.decimals) : ''],
    ];
    return fields.map(quoted).join(',');
  });
  return `${[columns.join(','), ...rows].join('\n')}\n`;
}

const lineColumns = ['account', 'code', 'gross', 'tax', 'supply_info', 'home_value'];

const typedWords: Readonly<Record<string, string>> = {
  account: 'Choose an account.',
  supply_info: 'Say whether you hold the tax invoice.',
  number: 'Enter the invoice or bill number, at most 50 characters.',
  tax_above: 'The GST is more than this amount can hold. Enter the GST inside what is still unpaid, not the GST on the whole invoice or bill.',
  tax_amount: 'The GST does not fit the code. Enter the GST the invoice or bill shows, or none for a code without GST.',
};

const badAmounts: Readonly<Record<string, string>> = {
  gross: 'Enter the amount, such as 1234.50.',
  tax: 'Enter the GST in it as an amount, such as 150.00.',
  home_value: 'Enter what it was worth in your books, with the same sign as the amount.',
};

export const lineNumbers = ({ lines }: TypedItem): readonly number[] => (lines.length > 1 ? sent({ lines }).map((line) => lines.indexOf(line) + 1) : []);

const dateWords = (column: string | undefined, date: string) =>
  column === 'due_date' ? 'Give a due date that is not before the date, or leave it empty.' : date ? 'Give a date that is not after the opening date.' : 'Give the date.';

function typedRow(detail: ErrorDetail, numbers: readonly number[], date: string): string {
  const { row, column, ...rest } = detail;
  const own = detail.code === 'bad_amount' ? badAmounts[column ?? ''] : detail.code === 'bad_date' ? dateWords(column, date) : typedWords[detail.code];
  const words = own ?? rowProblem({ ...rest, ...(column === 'date' || column === 'due_date' ? { column } : {}) });
  const line = column && lineColumns.includes(column) ? numbers[(row ?? 0) - 2] : undefined;
  return line === undefined ? words : `Line ${line}: ${words}`;
}

export const typedProblems = (details: readonly ErrorDetail[], numbers: readonly number[], date: string) => [...new Set(details.map((detail) => typedRow(detail, numbers, date)))];

export function typedProblem(step: 'check' | 'save', error: ApiError): string {
  if (error.details.some((detail) => detail.row !== undefined)) return `Nothing was ${step === 'save' ? 'saved' : 'checked'}. Correct it and check it again.`;
  return error.details.length ? problem(step, error) : fileProblem(error, step === 'save', { done: 'saved', unsure: 'We could not tell whether it was saved. Check it again: what is saved shows as saved already.' });
}
