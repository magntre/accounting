import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { Account } from './books-api.ts';
import { rowProblem } from './opening-texts.ts';

export type Box = 'debit' | 'credit' | 'home';
export type Typed = ReadonlyMap<string, Readonly<Partial<Record<Box, string>>>>;

export function typedAccounts(accounts: readonly Account[]) {
  const open = accounts.filter(({ code, stopped }) => code !== 'OPENING' && !stopped);
  const earned = ({ type }: Account) => type === 'income' || type === 'expense';
  return { held: open.filter((account) => !earned(account)), earned: open.filter(earned) };
}

const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;

export function typedFile(accounts: readonly Account[], typed: Typed, foreign: ReadonlyMap<string, string>) {
  const { held, earned } = typedAccounts(accounts);
  const filled = [...held, ...earned].flatMap(({ code }) => {
    const { debit = '', credit = '', home = '' } = typed.get(code) ?? {};
    const boxes = [debit.trim(), credit.trim(), home.trim()];
    return boxes.some(Boolean) ? [{ code, boxes }] : [];
  });
  const rows = filled.map(({ code, boxes: [debit, credit, home] }) => [code, debit, credit, foreign.get(code) ?? '', home].map(quoted).join());
  return { codes: filled.map(({ code }) => code), text: ['code,debit,credit,currency,home_value', ...rows, ''].join('\n') };
}

export const typedWords = (said: string) => said.replace('Correct the file and check it again.', 'Correct the boxes and check again.');

const boxNames: Readonly<Record<string, string>> = { debit: 'Debit', credit: 'Credit', home_value: 'Worth' };

export function typedProblem(detail: ErrorDetail, codes: readonly string[], names: ReadonlyMap<string, string>): string {
  const { row, column, ...rest } = detail;
  const code = row === undefined ? undefined : codes[row - 2];
  if (code === undefined) return rowProblem(detail);
  const box = column !== undefined && Object.hasOwn(boxNames, column) ? `, ${boxNames[column]}` : '';
  const words = rowProblem(column === 'home_value' ? { ...rest, column } : rest);
  return `${code} ${names.get(code) ?? ''}${box}: ${words.replace(/^home_value: /, '')}`;
}
