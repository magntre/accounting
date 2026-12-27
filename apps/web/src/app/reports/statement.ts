import { formatAmount } from '../../../../../libs/web/src/format.ts';
import type { Figure, StatementSection, Unconverted } from '../../../../../libs/api/src/routes.ts';
import { figure } from './report-texts.ts';

export type StatementRow = {
  readonly kind: 'section' | 'line' | 'account' | 'total' | 'result';
  readonly name: string;
  readonly code: string;
  readonly amount: string;
  readonly earlier: string;
  readonly change: string;
  readonly months: string[];
};

export function statementRows(decimals: number) {
  const row = (kind: StatementRow['kind'], name: string, given?: Figure, code = ''): StatementRow => ({
    kind,
    name,
    code,
    amount: given ? figure(given.amount, decimals) : '',
    earlier: given ? figure(given.earlier, decimals) : '',
    change: given?.change ? formatAmount(given.change.amount, decimals) : '',
    months: given?.months?.map((month) => figure(month, decimals)) ?? [],
  });
  const block = (name: string, section: StatementSection) => [
    row('section', name),
    ...section.lines.flatMap((line) => [row('line', line.name, line), ...line.accounts.map((account) => row('account', account.name, account, account.code))]),
    row('total', `Total ${name.toLowerCase()}`, section),
  ];
  return { row, block };
}

export function otherBalances(unconverted: Unconverted[], earlier: string) {
  return unconverted.map((other) => ({
    code: other.code,
    name: `${other.code} ${other.name}${other.yearEarlier ? `, ${earlier}` : ''}`,
    balance: [
      other.debit ? `${figure(other.debit, other.decimals)} ${other.currency} debit` : '',
      other.credit ? `${figure(other.credit, other.decimals)} ${other.currency} credit` : '',
    ]
      .filter(Boolean)
      .join(', '),
    yearEarlier: other.yearEarlier,
  }));
}
