import { formatAmount, formatDay } from '../format.ts';
import type { Figure, ProfitAndLoss } from '../../../../../libs/api/src/routes.ts';
import { figure, unsettledNotes } from './report-texts.ts';

const sections: Record<string, string> = { sales: 'Sales', direct_costs: 'Direct costs', other_income: 'Other income', expenses: 'Expenses', income_tax: 'Income tax' };

export type ProfitRow = {
  readonly kind: 'section' | 'line' | 'account' | 'total' | 'result';
  readonly name: string;
  readonly code: string;
  readonly amount: string;
  readonly earlier: string;
  readonly change: string;
};

export function profitView(report: ProfitAndLoss, compare: boolean) {
  const decimals = report.decimals ?? 0;
  const row = (kind: ProfitRow['kind'], name: string, given?: Figure, code = ''): ProfitRow => ({
    kind,
    name,
    code,
    amount: given ? figure(given.amount, decimals) : '',
    earlier: given ? figure(given.earlier, decimals) : '',
    change: given?.change ? formatAmount(given.change.amount, decimals) : '',
  });
  const block = (key: string) =>
    report.sections
      .filter((section) => section.key === key && section.lines.length > 0)
      .flatMap((section) => {
        const name = sections[key] ?? key;
        return [
          row('section', name),
          ...section.lines.flatMap((line) => [row('line', line.name, line), ...line.accounts.map((account) => row('account', account.name, account, account.code))]),
          row('total', `Total ${name.toLowerCase()}`, section),
        ];
      });
  const booked = report.sections.some((section) => section.lines.length > 0);
  const tax = block('income_tax');
  const rows = booked
    ? [
        ...block('sales'),
        ...block('direct_costs'),
        row('result', 'Gross profit', report.grossProfit),
        ...block('other_income'),
        ...block('expenses'),
        row('result', tax.length ? 'Net profit before tax' : 'Net profit', report.netProfit),
        ...(tax.length ? [...tax, row('result', 'Net profit after tax', report.netProfitAfterTax)] : []),
      ]
    : [];
  const days = ({ from, to }: { from: string; to: string }) => `${formatDay(from, 0)} to ${formatDay(to, 0)}`;
  const warnings = [
    report.changedWhileReading ? 'Something was booked while this was read. Press Show to read it again.' : '',
    unsettledNotes(report.unsettled).refused,
  ];
  const notes = [
    unsettledNotes(report.unsettled).waiting,
    report.comparedWith ? `Compared with ${days(report.comparedWith)}.` : compare ? 'The books cannot give the same days a year earlier, so nothing is compared.' : '',
    report.oneMoment ? '' : 'The accounts were read one by one, so something booked meanwhile may be in only part of these figures.',
  ];
  return {
    title: `${days(report)}. ${report.final ? 'Final: the books are locked for this period.' : 'These figures may still change.'}`,
    warnings: warnings.filter(Boolean),
    notes: notes.filter(Boolean),
    compared: report.comparedWith !== null,
    caption: `Amounts in ${report.currency}${report.decimals === null ? ', in the smallest unit' : ''}`,
    empty: !booked && report.unconverted.length === 0,
    rows,
    unconverted: report.unconverted.map((other) => ({
      code: other.code,
      name: `${other.code} ${other.name}${other.yearEarlier ? ', a year earlier' : ''}`,
      balance: [
        other.debit ? `${figure(other.debit, other.decimals)} ${other.currency} debit` : '',
        other.credit ? `${figure(other.credit, other.decimals)} ${other.currency} credit` : '',
      ]
        .filter(Boolean)
        .join(', '),
      yearEarlier: other.yearEarlier,
    })),
  };
}
