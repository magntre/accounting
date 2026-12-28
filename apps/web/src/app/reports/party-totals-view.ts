import type { PartyTotals, PartyTotalsSide } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { closedNote, figure, standing, unsettledNotes } from './report-texts.ts';

export function partyTotalsView(report: PartyTotals) {
  const { decimals, currency } = report;
  const { refused, waiting } = unsettledNotes(report.unsettled);
  const side = (key: 'sales' | 'spending', heading: string, who: string, held: PartyTotalsSide) => ({
    key,
    heading,
    who,
    empty: held.rows.length ? '' : `No ${key} ${key === 'sales' ? 'are' : 'is'} booked in these days or this year.`,
    rows: held.rows.map((row) => ({ name: row.name ?? 'No name', period: figure(row.period, decimals), year: figure(row.year, decimals) })),
    total: { period: figure(held.total.period, decimals), year: figure(held.total.year, decimals) },
  });
  const sides = [side('sales', 'Sales by customer', 'Customer', report.sales), side('spending', 'Spending by supplier', 'Supplier', report.spending)];
  const unnamed = [report.sales, report.spending].some(({ rows }) => rows.some(({ name }) => name === null));
  return {
    title: `${formatDay(report.from, 0)} to ${formatDay(report.to, 0)}, in ${currency}. The year to date is from ${formatDay(report.yearFrom, 0)}. ${standing(report, report.to, 'period')}`,
    warnings: refused ? [refused] : [],
    notes: [waiting, closedNote(report, report.to)].filter(Boolean),
    sides,
    unnamed: unnamed ? '"No name" is money booked with no contact, such as a journal written by hand.' : '',
    unconverted: report.unconverted.length ? `Money in ${report.unconverted.join(', ')} is not in these totals.` : '',
  };
}
