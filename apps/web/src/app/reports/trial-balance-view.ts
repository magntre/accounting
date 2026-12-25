import type { TrialBalance } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../format.ts';
import { figure } from './report-texts.ts';

export function trialBalanceView(report: TrialBalance) {
  const standing = report.final ? `Final: the books are locked to ${formatDay(report.lockedThrough, 0)}.` : 'These figures may still change.';
  const warnings: string[] = [];
  if (report.unsettled.count > 0) warnings.push(`Bookings not in these figures, still waiting or refused by the ledger: ${report.unsettled.count}.`);
  if (!report.oneMoment) warnings.push('Bookings were made while this was read, so the figures may not match each other. Show it again.');
  return {
    title: `As at the end of ${formatDay(report.date, 0)}. ${standing}`,
    warnings,
    empty: report.accounts.length === 0,
    tables: report.totals.map((total) => ({
      currency: total.currency,
      caption: `Amounts in ${total.currency}${total.decimals === null ? ', in its smallest unit' : ''}`,
      rows: report.accounts
        .filter((row) => row.currency === total.currency)
        .map((row) => ({
          key: row.ledgerKey,
          code: row.code,
          name: row.name ?? `Not in the chart: ${row.ledgerKey}`,
          debit: figure(row.debit, row.decimals),
          credit: figure(row.credit, row.decimals),
        })),
      debits: figure(total.debits, total.decimals),
      credits: figure(total.credits, total.decimals),
      wrong: total.balanced === false ? `Debits and credits in ${total.currency} do not match. An administrator has to look at it.` : '',
      unchecked: total.balanced === null ? `Whether debits and credits in ${total.currency} match was not checked.` : '',
    })),
  };
}
