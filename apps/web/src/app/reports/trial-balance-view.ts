import type { TrialBalance } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { closedNote, figure, standing, unsettledNotes } from './report-texts.ts';

export function trialBalanceView(report: TrialBalance) {
  const warnings: string[] = [];
  const { refused, waiting } = unsettledNotes(report.unsettled);
  if (refused) warnings.push(refused);
  if (!report.oneMoment) warnings.push('Bookings were made while this was read, so the figures may not match each other. Show it again.');
  return {
    title: `As at the end of ${formatDay(report.date, 0)}. ${standing(report, report.date, 'day')}`,
    warnings,
    waiting,
    closed: closedNote(report, report.date),
    empty: report.accounts.length === 0,
    tables: [...report.totals].sort((left, right) => Number(right.home) - Number(left.home)).map((total) => ({
      currency: total.currency,
      caption: `Amounts in ${total.currency}${total.decimals === null ? ', in its smallest unit' : ''}`,
      rows: report.accounts
        .filter((row) => row.currency === total.currency)
        .map((row) => ({
          key: row.ledgerKey,
          code: row.code,
          name: row.name ?? `Not in the chart, system reference ${row.ledgerKey}`,
          debit: figure(row.debit, row.decimals),
          credit: figure(row.credit, row.decimals),
        })),
      debits: figure(total.debits, total.decimals),
      credits: figure(total.credits, total.decimals),
      wrong: total.balanced === false ? `Debits and credits in ${total.currency} do not match. The person who runs the server has to look at it.` : '',
      unchecked: total.balanced === null ? `Whether debits and credits in ${total.currency} match was not checked.` : '',
    })),
  };
}
