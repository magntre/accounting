import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { BalanceSheet } from '../../../../../libs/api/src/routes.ts';
import { closedNote, standing, uncodedNote, unsettledNotes } from './report-texts.ts';
import { convertedBalances, otherBalances, statementRows } from './statement.ts';

const sections: Record<string, string> = { assets: 'Assets', liabilities: 'Liabilities', equity: 'Equity' };

function rateMissing(unconverted: BalanceSheet['unconverted'], earlierDay: string): string {
  const days = [
    unconverted.some(({ yearEarlier }) => !yearEarlier) ? 'this day' : '',
    unconverted.some(({ yearEarlier }) => yearEarlier) ? `${earlierDay}, the earlier date` : '',
  ].filter(Boolean);
  if (!days.length) return '';
  return `An exchange rate is missing for ${days.join(' and for ')}. Add every missing one in Settings, Exchange rates, and these balances are counted at those rates.`;
}

export function balanceSheetView(report: BalanceSheet, compare: boolean) {
  const { row, block } = statementRows(report.decimals ?? 0);
  const booked = report.sections.some((section) => section.lines.length > 0);
  const off = [report.difference.amount, report.difference.earlier].some((money) => money && money.amount !== '0');
  const rows = [
    ...(booked ? report.sections.flatMap((section) => block(sections[section.key] ?? section.key, section)) : []),
    ...(off ? [row('result', 'Difference', report.difference)] : []),
  ];
  const unsure = off && !report.oneMoment;
  const again = report.changedWhileReading
    ? 'Something was booked while this was read, so press Show to read it again.'
    : 'The accounts were read one by one, so press Show to read it again.';
  const day = (date: string) => formatDay(date, 0);
  const warnings = [
    off && !unsure ? 'Assets less liabilities and equity should come to nothing, and do not. The books are wrong, or an account of the ledger is not in the chart. Ask the person who runs the server.' : '',
    report.changedWhileReading && !unsure ? 'Something was booked while this was read. Press Show to read it again.' : '',
    unsettledNotes(report.unsettled).refused,
  ];
  const notes = [
    unsure ? `Assets less liabilities and equity do not come to nothing. ${again} If the difference stays, the books are wrong, or an account of the ledger is not in the chart. Ask the person who runs the server.` : '',
    unsettledNotes(report.unsettled).waiting,
    closedNote(report, report.date),
    report.comparedWith ? `Compared with ${day(report.comparedWith)}.` : compare ? 'The books have no earlier balance date to compare with.' : '',
    report.oneMoment ? '' : 'The accounts were read one by one, so something booked meanwhile may be in only part of these figures.',
  ];
  return {
    title: `At ${day(report.date)}. ${standing(report, report.date, 'day')}`,
    warnings: warnings.filter(Boolean),
    notes: notes.filter(Boolean),
    uncoded: uncodedNote(report.uncoded, 'up to this day'),
    compared: report.comparedWith !== null,
    headings: [report.comparedWith === null ? 'Amount' : day(report.date), report.comparedWith === null ? '' : day(report.comparedWith)] as const,
    caption: `Amounts in ${report.currency}${report.decimals === null ? ', in the smallest unit' : ''}`,
    empty: !booked && !off && report.unconverted.length === 0,
    rows,
    converted: convertedBalances(report.converted, report.currency, report.decimals ?? 0, 'at the earlier date'),
    unconverted: otherBalances(report.unconverted, 'at the earlier date'),
    rateMissing: rateMissing(report.unconverted, report.comparedWith === null ? '' : day(report.comparedWith)),
  };
}
