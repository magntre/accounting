import type { CashMonths, CashSide, Money } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { monthHeading } from './profit-view.ts';
import { closedNote, figure, standing, uncodedNote, unsettledNotes } from './report-texts.ts';
import type { StatementRow } from './statement.ts';

export function cashMonthsView(report: CashMonths) {
  const { decimals, currency } = report;
  const places = decimals ?? 0;
  const monthly = report.months.length > 1;
  const row = (kind: StatementRow['kind'], name: string, months: Money[] = [], total?: Money, code = ''): StatementRow => ({
    kind,
    name,
    code,
    amount: total ? figure(total, places) : '',
    earlier: '',
    change: '',
    months: monthly ? months.map((amount) => figure(amount, places)) : [],
  });
  const side = (name: string, totalName: string, { rows, total }: CashSide) =>
    rows.length ? [row('section', name), ...rows.map((entry) => row('account', entry.name, entry.months, entry.total, entry.code)), row('total', totalName, total.months, total.total)] : [];
  const apart = (name: string, figures: Money[]) =>
    figures.some(({ amount }) => amount !== '0')
      ? [row('line', name, figures, { currency, amount: String(figures.reduce((sum, { amount }) => sum + BigInt(amount), 0n)) })]
      : [];
  const { refused, waiting } = unsettledNotes(report.unsettled);
  const moved = report.moneyIn.rows.length + report.moneyOut.rows.length > 0;
  return {
    title: `${formatDay(report.from, 0)} to ${formatDay(report.to, 0)}. ${standing(report, report.to, 'period')}`,
    accounts: report.accounts.length
      ? `The money in ${report.accounts.map(({ name }) => name).join(', ')}.`
      : `No bank account in ${currency} is set up, so there is no money to follow. Add one under Bank.`,
    warnings: [report.changedWhileReading ? 'Something was booked while this was read. Press Show to read it again.' : '', refused].filter(Boolean),
    notes: [waiting, closedNote(report, report.to)].filter(Boolean),
    uncoded: uncodedNote(report.uncoded),
    months: monthly ? report.months.map(monthHeading) : [],
    heading: monthly ? 'Total' : 'Amount',
    caption: `Amounts in ${currency}${decimals === null ? ', in the smallest unit' : ''}`,
    still: report.accounts.length && !moved ? 'No money came in or went out in these days.' : '',
    rows: report.accounts.length
      ? [
          row('result', 'At the start', report.start, report.start[0]),
          ...apart('Opening balances entered', report.opened),
          ...apart('On its way between your accounts', report.between),
          ...apart('Moved to or from your accounts in other currencies', report.exchanged),
          ...side('Money in', 'Total money in', report.moneyIn),
          ...side('Money out', 'Total money out', report.moneyOut),
          row('result', 'At the end', report.end, report.end.at(-1)),
        ]
      : [],
    unconverted: report.unconverted.length ? `Money in ${report.unconverted.join(', ')} is not in these figures.` : '',
  };
}
