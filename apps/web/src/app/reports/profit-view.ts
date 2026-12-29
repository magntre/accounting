import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { ProfitAndLoss } from '../../../../../libs/api/src/routes.ts';
import { closedNote, standing, uncodedNote, unsettledNotes } from './report-texts.ts';
import { otherBalances, statementRows } from './statement.ts';

const sections: Record<string, string> = { sales: 'Sales', direct_costs: 'Direct costs', other_income: 'Other income', expenses: 'Expenses', income_tax: 'Income tax' };

export function monthHeading({ from, to }: { from: string; to: string }): string {
  const [year, month, last] = to.split('-').map(Number);
  const first = Number(from.slice(8));
  const named = formatDay(from, 0).replace(/^\d+ /, '');
  return first === 1 && last === new Date(Date.UTC(year, month, 0)).getUTCDate() ? named : `${first}–${last} ${named}`;
}

export function profitView(report: ProfitAndLoss, compare: boolean) {
  const decimals = report.decimals ?? 0;
  const { row, block: blockOf } = statementRows(decimals);
  const block = (key: string) =>
    report.sections.filter((section) => section.key === key && section.lines.length > 0).flatMap((section) => blockOf(sections[key] ?? key, section));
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
    closedNote(report, report.to),
    report.comparedWith ? `Compared with ${days(report.comparedWith)}.` : compare ? 'The books cannot give the same days a year earlier, so nothing is compared.' : '',
    report.oneMoment ? '' : 'The accounts were read one by one, so something booked meanwhile may be in only part of these figures.',
  ];
  return {
    months: report.months.map(monthHeading),
    title: `${days(report)}. ${standing(report, report.to, 'period')}`,
    warnings: warnings.filter(Boolean),
    notes: notes.filter(Boolean),
    uncoded: uncodedNote(report.uncoded),
    compared: report.comparedWith !== null,
    caption: `Amounts in ${report.currency}${report.decimals === null ? ', in the smallest unit' : ''}`,
    empty: !booked && report.unconverted.length === 0,
    rows,
    unconverted: otherBalances(report.unconverted, 'a year earlier'),
  };
}
