import type { AccountLinesPage, BalanceSheet, Figure, Money, ProfitAndLoss, TrialBalance, Unsettled } from '../../../../libs/api/src/routes.ts';
import { writeCsv, type Cell } from '../csv.ts';
import { formatAmount, knownCurrency } from '../money.ts';
import type { GeneralLedger } from './general-ledger.ts';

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
    ['date', 'code', 'name', 'entry', 'entry id', 'currency', 'debit', 'credit', 'note', 'description'],
    pages.flatMap(({ lines }) =>
      lines.map(({ date, key, entryId, description, documents, debit, credit }) => [
        date,
        account.code,
        account.name,
        key,
        entryId,
        (debit ?? credit)!.currency,
        amount(debit),
        amount(credit),
        note,
        [description, ...documents.map(({ kind, number, party }) => `${kind} ${number} ${party}`)].filter(Boolean).join('; '),
      ]),
    ),
  );
}

function balanced({ lines }: GeneralLedger): boolean {
  const net = new Map<string, bigint>();
  for (const { side, amount, currency } of lines) {
    net.set(currency, (net.get(currency) ?? 0n) + (side === 'SIDE_DEBIT' ? BigInt(amount) : -BigInt(amount)));
  }
  return [...net.values()].every((left) => !left);
}

export function generalLedgerCsv(report: GeneralLedger): string {
  const unbalanced = balanced(report)
    ? ''
    : 'debits and credits differ: the books changed during the export or an entry uses an account outside the chart';
  const piecemeal = 'accounts of the chart only, read separately and not at one moment';
  const note = [notes(report), piecemeal, unbalanced].filter(Boolean).join('; ');
  const header = 'date,code,name,description,contact,document,debit,credit,currency,home amount,entry id,note';
  return writeCsv(
    header.split(','),
    report.lines.map(({ date, code, name, description, contacts, documents, side, amount: minor, currency, entryId }) => {
      const written = amount({ amount: minor, currency });
      const debit = side === 'SIDE_DEBIT';
      return [
        date,
        code,
        name,
        description,
        contacts,
        documents,
        debit ? written : '',
        debit ? '' : written,
        currency,
        currency === report.homeCurrency ? written : '',
        entryId,
        note,
      ];
    }),
  );
}

function statementCsv(
  report: ProfitAndLoss | BalanceSheet,
  before: string,
  totals: [string, Figure][],
  months: string[] = [],
): string {
  const { sections, unconverted, currency, changedWhileReading, oneMoment } = report;
  const changed = changedWhileReading ? 'the books changed while they were read' : '';
  const note = [notes(report, oneMoment), changed].filter(Boolean).join('; ');
  const row = (section: string, line: string, box: string | null, code: string, name: string, figure: Figure) => [
    section,
    line,
    box ?? '',
    code,
    name,
    currency,
    amount(figure.amount),
    amount(figure.earlier),
    amount(figure.change),
    note,
    ...months.map((_, at) => amount(figure.months![at])),
  ];
  return writeCsv(
    ['section', 'line', 'box', 'code', 'name', 'currency', 'amount', before, 'change', 'note', ...months],
    [
      ...sections.flatMap((section) => [
        ...section.lines.flatMap((line) => [
          ...line.accounts.map((account) => row(section.key, line.name, line.box, account.code, account.name, account)),
          row(section.key, line.name, line.box, '', 'Line total', line),
        ]),
        row(section.key, '', null, '', 'Section total', section),
      ]),
      ...totals.map(([name, figure]) => row('', '', null, '', name, figure)),
      ...unconverted.map((held) => [
        'not converted',
        '',
        '',
        held.code,
        held.name,
        held.currency,
        held.yearEarlier ? '' : amount(held.debit ?? held.credit),
        held.yearEarlier ? amount(held.debit ?? held.credit) : '',
        '',
        `${held.debit ? 'debit' : 'credit'}, not in the totals`,
        ...months.map(() => ''),
      ]),
    ],
  );
}

export function profitAndLossCsv(report: ProfitAndLoss): string {
  const totals: [string, Figure][] = [
    ['Gross profit', report.grossProfit],
    ['Net profit before tax', report.netProfit],
    ['Net profit after tax', report.netProfitAfterTax],
  ];
  const months = report.months.map(({ from, to }) => `${from} to ${to}`);
  return statementCsv(report, 'year earlier', totals, months);
}

export function balanceSheetCsv(report: BalanceSheet): string {
  return statementCsv(report, 'previous balance date', [['Assets less liabilities and equity', report.difference]]);
}
