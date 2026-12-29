import { boxNineJournal } from '../tax/nz-boxes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { typedAmount, wireAmount } from '../bank/parts-draft.ts';
import type { JournalChoices, JournalDetail, JournalRequest } from './journals-api.ts';

export type Side = 'debit' | 'credit';

export type DraftLine = {
  readonly key: number;
  readonly account: string;
  readonly tax: string;
  readonly reason: string;
  readonly supplyInfo: string;
  readonly debit: string;
  readonly credit: string;
};

export const emptyLine = (key: number): DraftLine => ({ key, account: '', tax: '', reason: '', supplyInfo: '', debit: '', credit: '' });

export const isEmpty = ({ account, debit, credit }: DraftLine) => !account && !debit.trim() && !credit.trim();

export const typedSide = (line: DraftLine, side: Side, text: string): DraftLine =>
  side === 'debit' ? { ...line, debit: text, credit: text.trim() ? '' : line.credit } : { ...line, credit: text, debit: text.trim() ? '' : line.debit };

export const comesBack = ({ credit }: DraftLine) => credit.trim() !== '';

export const askedAgain = (before: readonly DraftLine[], after: readonly DraftLine[]): DraftLine[] =>
  after.map((line) => {
    const was = before.find(({ key }) => key === line.key);
    return was && comesBack(was) !== comesBack(line) ? { ...line, supplyInfo: '' } : line;
  });

const counted = (text: string, decimals: number) => {
  const amount = typedAmount(text, decimals) ?? 0n;
  return amount > 0n ? amount : 0n;
};

export function totals(lines: readonly DraftLine[], decimals: number): { debit: bigint; credit: bigint } {
  const sum = (side: Side) => lines.reduce((total, line) => total + counted(line[side], decimals), 0n);
  return { debit: sum('debit'), credit: sum('credit') };
}

const unreadable = (text: string, decimals: number) => text.trim() !== '' && !counted(text, decimals);

export function difference(lines: readonly DraftLine[], decimals: number): string {
  const wrong = lines.findIndex(({ debit, credit }) => unreadable(debit, decimals) || unreadable(credit, decimals));
  if (wrong >= 0) return `Line ${wrong + 1}: write the amount as a number above zero, with no more decimals than the currency has.`;
  const { debit, credit } = totals(lines, decimals);
  if (debit === credit) return '';
  const short = debit > credit ? 'Credits' : 'Debits';
  return `${short} are ${formatFigure(String(debit > credit ? debit - credit : credit - debit), decimals)} short. A journal is written only when debits equal credits.`;
}

export function proposed(lines: readonly DraftLine[], key: number, decimals: number): DraftLine[] {
  const index = lines.findIndex((line) => line.key === key);
  const line = lines[index];
  if (!line || index === 0 || line.debit || line.credit) return [...lines];
  const { debit, credit } = totals(lines, decimals);
  if (debit === credit) return [...lines];
  const side: Side = debit > credit ? 'credit' : 'debit';
  const amount = formatFigure(String(debit > credit ? debit - credit : credit - debit), decimals);
  return lines.with(index, { ...line, [side]: amount });
}

const coded = new Set(['tax', 'gateway_clearing']);

export const boxNine = boxNineJournal.code;

export const giveBack: JournalChoices['taxCodes'][number] = { code: boxNine, direction: 'sale', label: boxNineJournal.label, supplyInfo: false, reasons: [] };

export const pickable = (accounts: JournalChoices['accounts']) => accounts.filter(({ role }) => role !== 'money_held');

export function codesFor({ accounts, taxCodes }: Pick<JournalChoices, 'accounts' | 'taxCodes'>, account: string): JournalChoices['taxCodes'] {
  const role = accounts.find(({ code }) => code === account)?.role;
  if (!role || !coded.has(role)) return taxCodes;
  const outside = taxCodes.filter(({ code }) => code === 'outside');
  return role === 'tax' && outside.length ? [...outside, giveBack] : outside;
}

export function request(id: string, date: string, reason: string, lines: readonly DraftLine[], registered: boolean, decimals: number): JournalRequest {
  return {
    id,
    date,
    reason,
    lines: lines
      .slice(0, lines.findLastIndex((line) => !isEmpty(line)) + 1)
      .map((line) => {
        const side: Side = line.credit.trim() ? 'credit' : 'debit';
        const amount = typedAmount(line[side], decimals);
        return {
          account: line.account,
          side,
          amount: amount === undefined ? line[side].trim() : wireAmount(amount, decimals),
          ...(registered && line.tax ? { tax: line.tax } : {}),
          ...(registered && line.reason ? { reason: line.reason } : {}),
          ...(registered && line.supplyInfo ? { supplyInfo: line.supplyInfo } : {}),
        };
      }),
  };
}

export function copied(written: JournalDetail['written'], decimals: number): DraftLine[] {
  return written.map(({ account, side, amount, tax = '', reason = '', supplyInfo = '' }, key) =>
    typedSide({ ...emptyLine(key), account, tax, reason, supplyInfo }, side, formatFigure(amount.amount, decimals)),
  );
}
