import { formatAmount, formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Converted, Figure, StatementSection, Unconverted } from '../../../../../libs/api/src/routes.ts';
import { shortRate } from '../bank/coding-texts.ts';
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

export function convertedBalances(converted: Converted[], home: string, decimals: number, earlier: string) {
  return converted.map((given) => {
    const { currency, value, rate, quote, rateDate } = given;
    const [one, other] = quote === 'home_per_foreign' ? [currency, home] : [home, currency];
    const worth = formatFigure(value.amount.replace('-', ''), decimals);
    return { ...otherBalance(given, earlier), worth: `${worth} ${home}`, rate: `1 ${one} = ${shortRate(rate)} ${other} of ${formatDay(rateDate, 0)}` };
  });
}

export const otherBalances = (unconverted: Unconverted[], earlier: string) => unconverted.map((other) => otherBalance(other, earlier));

function otherBalance(other: Unconverted, earlier: string) {
  return {
    code: other.code,
    name: `${other.code} ${other.name}${other.yearEarlier ? `, ${earlier}` : ''}`,
    balance: [
      other.debit ? `${figure(other.debit, other.decimals)} ${other.currency} debit` : '',
      other.credit ? `${figure(other.credit, other.decimals)} ${other.currency} credit` : '',
    ]
      .filter(Boolean)
      .join(', '),
    yearEarlier: other.yearEarlier,
  };
}
