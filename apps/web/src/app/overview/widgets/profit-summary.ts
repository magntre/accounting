import { formatDay } from '../../../../../../libs/web/src/format.ts';
import type { Figure, ProfitAndLoss } from '../../../../../../libs/api/src/routes.ts';
import { figure, unsettledNotes } from '../../reports/report-texts.ts';

export function profitSummary(report: ProfitAndLoss) {
  const row = (label: string, { amount }: Figure) => ({ label, amount: figure(amount, report.decimals) });
  const sales = report.sections.find((section) => section.key === 'sales' && section.lines.length > 0);
  const booked = report.sections.some((section) => section.lines.length > 0);
  const { refused, waiting } = unsettledNotes(report.unsettled);
  const notes = [
    refused,
    waiting,
    report.changedWhileReading ? 'Something was booked while this was read.' : '',
    report.oneMoment ? '' : 'The accounts were read one by one, so something booked meanwhile may be in only part of these figures.',
    report.unconverted.length ? 'Some accounts in other currencies are not in these figures.' : '',
  ];
  return {
    period: `${formatDay(report.from, 0)} to ${formatDay(report.to, 0)}, in ${report.currency}${report.decimals === null ? ', in the smallest unit' : ''}. ${report.final ? 'Final: the ledger takes no more entries for this period.' : 'These figures may still change.'}`,
    rows: booked ? [...(sales ? [row('Sales', sales)] : []), row('Net profit', report.netProfit)] : [],
    notes: notes.filter(Boolean),
  };
}
