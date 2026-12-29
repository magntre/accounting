import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { largestAmount, type ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { Account } from './books-api.ts';
import { foreignDecimals, typedAmount } from '../bank/parts-draft.ts';
import { quoted } from './chart-file.ts';
import { rowProblem } from './opening-texts.ts';

export type Box = 'debit' | 'credit' | 'home';
export type Typed = ReadonlyMap<string, Readonly<Partial<Record<Box, string>>>>;

export function typedAccounts(accounts: readonly Account[]) {
  const open = accounts.filter(({ code, stopped }) => code !== 'OPENING' && !stopped);
  const earned = ({ type }: Account) => type === 'income' || type === 'expense';
  return { held: open.filter((account) => !earned(account)), earned: open.filter(earned) };
}

const grouped = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
export const plain = (value = '') => (grouped.test(value.trim()) ? value.trim().replaceAll(',', '') : value.trim());

export const sendable = (written: string, decimals: number) => {
  const sent = plain(written);
  return /^\d+(\.\d+)?$/.test(sent) ? typedAmount(sent, decimals) : undefined;
};

export const openingCsv = (rows: readonly (readonly string[])[]) =>
  ['code,debit,credit,currency,home_value', ...rows.map((cells) => cells.map(quoted).join()), ''].join('\n');

export type Split = ReadonlyMap<string, readonly (readonly string[])[]>;

export function typedFile(accounts: readonly Account[], typed: Typed, foreign: ReadonlyMap<string, string>, split: Split = new Map()) {
  const { held, earned } = typedAccounts(accounts);
  const filled = [...held, ...earned].flatMap(({ code }) => {
    const { debit, credit, home } = typed.get(code) ?? {};
    const boxes = [plain(debit), plain(credit), plain(home)];
    return boxes.some(Boolean) ? [{ code, boxes }] : [];
  });
  const rows = filled.flatMap(({ code, boxes: [debit, credit, home] }) =>
    (split.get(code) ?? [[debit, credit, foreign.get(code) ?? '', home]]).map((cells) => ({ code, cells })),
  );
  return { codes: rows.map(({ code }) => code), text: openingCsv(rows.map(({ code, cells }) => [code, ...cells])) };
}

export const anyTyped = (typed: Typed) => [...typed.values()].some((boxes) => Object.values(boxes).some((value) => value.trim()));

export function typedTotals(accounts: readonly Account[], typed: Typed, foreign: ReadonlyMap<string, string>, decimals: number): string {
  const { held, earned } = typedAccounts(accounts);
  const total = { debit: 0n, credit: 0n };
  let left = 0;
  for (const { code } of [...held, ...earned]) {
    const boxes = typed.get(code) ?? {};
    for (const side of ['debit', 'credit'] as const) {
      const written = boxes[side]?.trim();
      if (!written) continue;
      const own = sendable(written, foreign.has(code) ? foreignDecimals : decimals);
      const counted = foreign.has(code) ? sendable(boxes.home ?? '', decimals) : own;
      if (own === undefined || (own && !counted)) left += 1;
      else if (own) total[side] += counted!;
    }
  }
  const figure = (minor: bigint) => formatFigure(String(minor), decimals);
  const apart = total.debit - total.credit;
  const more = apart === 0n ? '' : `, ${figure(apart < 0n ? -apart : apart)} more in ${apart < 0n ? 'credits' : 'debits'}`;
  const missed = left === 0 ? '' : ` Not counted yet: ${left === 1 ? '1 amount that is' : `${left} amounts that are`} unfinished.`;
  return `Debits ${figure(total.debit)}, credits ${figure(total.credit)}${more}.${missed}`;
}

export const typedWords = (said: string) => said.replace('Correct the file and check it again.', 'Correct the boxes and check again.');

const boxNames: Readonly<Record<string, string>> = { debit: 'Debit', credit: 'Credit', home_value: 'Worth' };

export function typedProblem(detail: ErrorDetail, codes: readonly string[], names: ReadonlyMap<string, string>): string {
  const { row, column, ...rest } = detail;
  const code = row === undefined ? undefined : codes[row - 2];
  if (code === undefined) return rowProblem(detail);
  const box = column !== undefined && Object.hasOwn(boxNames, column) ? `, ${boxNames[column]}` : '';
  const unread = column !== 'home_value' && rest.code === 'bad_amount';
  const words = unread ? `Enter an amount such as 18,450.00, at most ${largestAmount}, without a minus sign.` : rowProblem(column === 'home_value' ? { ...rest, column } : rest);
  return `${code} ${names.get(code) ?? ''}${box}: ${words.replace(/^home_value: /, '')}`;
}
