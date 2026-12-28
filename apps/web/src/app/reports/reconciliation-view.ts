import type { BankReconciliation, Money, ReconciliationCause, ReconciliationItem, ReconciliationWhy } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { closedNote, figure, unsettledNotes } from './report-texts.ts';

export const headings: Record<ReconciliationWhy, string> = {
  uncoded: 'Bank lines not coded yet',
  held: 'Bank lines held',
  left_out: 'Bank lines left out',
  waiting: 'Bookings on their way to the ledger',
  refused: 'Bookings the ledger did not take',
  entry_later: 'Bank lines booked after this day',
  line_later: 'Booked before the bank took it',
  no_line: 'In the books with no bank line',
  differs: 'Entries that differ from their bank lines',
};

export const likely: Record<ReconciliationCause, string> = {
  no_opening: 'there is no opening balance',
  opening: 'the opening balance is wrong',
  missing_lines: 'days are missing from the bank lines',
  left_out: 'a line left out was one the bank never had',
};

const inMinorUnits = /^-?\d{1,15}$/;

export const statementGiven = (query: string | undefined) => (query !== undefined && inMinorUnits.test(query) ? query : undefined);

export function statementTyped(text: string, decimals: number): { statement: string | undefined } | undefined {
  if (!text.trim()) return { statement: undefined };
  const statement = statementGiven(typedAmount(text, decimals)?.toString());
  return statement === undefined ? undefined : { statement };
}

function wayTo({ account, date, statement }: BankReconciliation, why: ReconciliationWhy, item: ReconciliationItem): { path: string; query: Record<string, string> } {
  if (why === 'refused') return { path: '/overview/refused', query: {} };
  if (item.lineId) return { path: '/bank/lines', query: { account: account.id, line: item.lineId, show: 'all' } };
  const typed: Record<string, string> = statement?.from === 'typed' ? { statement: statement.amount.amount } : {};
  const query = { account: account.code, from: item.date, to: item.date, asOf: date, back: 'bank-reconciliation', bank: account.id, ...typed };
  return { path: '/reports/account-lines', query };
}

export function reconciliationView(report: BankReconciliation) {
  const { decimals, currency, statement, difference, unexplained } = report;
  const { refused, waiting } = unsettledNotes(report.unsettled);
  const amount = (money: Money) => figure(money, decimals);
  const causes = report.causes.map((cause) => likely[cause]);
  const newest = report.newestLine ? ` The newest bank line is of ${formatDay(report.newestLine, 0)}.` : '';
  const balances = [
    { key: 'statement', label: statement?.from === 'feed' ? 'On the statement, from the bank feed' : 'On the statement', value: statement ? amount(statement.amount) : 'Not given' },
    { key: 'books', label: 'In the books', value: amount(report.books) },
    ...(difference ? [{ key: 'difference', label: 'Difference, statement less books', value: amount(difference) }] : []),
  ];
  return {
    title: `${report.account.code} ${report.account.label}, at the end of ${formatDay(report.date, 0)}, in ${currency}.`,
    warnings: refused ? [refused] : [],
    waiting,
    closed: closedNote(report),
    opening: report.opening ? `Opening balance of ${amount(report.opening.amount)} on ${formatDay(report.opening.date, 0)}, counted in the books.` : '',
    balances,
    agreed: difference && BigInt(difference.amount) === 0n && !report.groups.length ? 'The books agree with the statement.' : '',
    ask: statement ? '' : 'Type the balance on the statement to see the difference.',
    groups: report.groups.map((group) => ({
      why: group.why,
      heading: headings[group.why],
      total: amount(group.total),
      items: group.items.map((item) => ({
        key: `${item.lineId} ${item.entryId}`,
        date: formatDay(item.date, 0),
        other: item.otherDate ? `${group.why === 'line_later' ? 'bank line' : 'booked'} ${formatDay(item.otherDate, 0)}` : '',
        description: item.description || 'No description',
        way: wayTo(report, group.why, item),
        amount: amount(item.amount),
      })),
    })),
    unexplained: unexplained ? amount(unexplained) : '',
    causes: causes.length ? `Perhaps ${causes.join(', or ')}.${newest}` : '',
  };
}
