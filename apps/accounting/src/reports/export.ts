import type { AccountLinesPage, Money, TrialBalance, Unsettled } from '../../../../libs/api/src/routes.ts';
import { writeCsv, type Cell } from '../csv.ts';
import { formatAmount, knownCurrency } from '../money.ts';

type Noted = { unsettled: Unsettled; final: boolean };

function amount(money: Money | null): Cell {
  if (!money) return '';
  if (!knownCurrency(money.currency)) return `${money.amount} minor units`;
  return { number: formatAmount(BigInt(money.amount), money.currency) };
}

function notes({ unsettled: { count }, final }: Noted, oneMoment = true): string {
  const waiting = count ? `${count} postings up to this date are not booked in the ledger` : '';
  const open = final ? '' : 'not final: the period is not locked';
  const piecemeal = oneMoment ? '' : 'accounts of the chart only, read one by one and not at one moment';
  return [waiting, open, piecemeal].filter(Boolean).join('; ');
}

export function trialBalanceCsv(report: TrialBalance): string {
  const { accounts, totals, oneMoment } = report;
  const note = notes(report, oneMoment);
  return writeCsv(
    ['code', 'name', 'type', 'currency', 'debit', 'credit', 'note'],
    [
      ...accounts.map(({ code, name, type, ledgerKey, currency, debit, credit }) => [
        code ?? '',
        name ?? `not ours: ${ledgerKey}`,
        type ?? '',
        currency,
        amount(debit),
        amount(credit),
        note,
      ]),
      ...totals.map(({ currency, debits, credits }) => ['', 'Total', '', currency, amount(debits), amount(credits), note]),
    ],
  );
}

export function accountLinesCsv(pages: AccountLinesPage[]): string {
  const { account } = pages[0];
  const note = notes(pages.at(-1)!);
  return writeCsv(
    ['date', 'code', 'name', 'entry', 'entry id', 'currency', 'debit', 'credit', 'note'],
    pages.flatMap(({ lines }) =>
      lines.map(({ date, key, entryId, debit, credit }) => [
        date,
        account.code,
        account.name,
        key,
        entryId,
        (debit ?? credit)!.currency,
        amount(debit),
        amount(credit),
        note,
      ]),
    ),
  );
}
