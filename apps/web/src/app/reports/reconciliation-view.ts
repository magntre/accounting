import type { BankReconciliation, Money, ReconciliationCause, ReconciliationItem, ReconciliationWhy } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { typedAmount } from '../bank/parts-draft.ts';
import { closedNote, figure, today, unsettledNotes } from './report-texts.ts';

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

const unfinished: ReconciliationWhy[] = ['uncoded', 'held', 'waiting', 'refused', 'differs'];

const refusals: Record<string, string | undefined> = {
  day_not_reached: 'That day has not ended yet.',
  no_statement: 'Type the balance on the statement first.',
  books_changed: 'The books changed since this page was shown. Look at the figures again.',
  not_all_booked: 'Code and book every bank line up to that day, and correct any entry that differs from its line.',
  not_explained: 'Part of the difference is not explained.',
  unbooked: 'A booking up to that day is not in the ledger yet.',
};

export const reconciledProblem = (code: string | undefined, otherwise: string) => (code && Object.hasOwn(refusals, code) && refusals[code]) || otherwise;

function apart(statement: Money, books: Money, decimals: number | null): string {
  const by = BigInt(statement.amount) - BigInt(books.amount);
  return by ? figure({ amount: String(by < 0n ? -by : by), currency: books.currency }, decimals) : '';
}

function lastReconciled({ reconciled, decimals }: BankReconciliation, timeZone: string) {
  if (!reconciled) return null;
  const { id, date, statement, books, by, at, changed } = reconciled;
  const amount = (money: Money) => figure(money, decimals);
  const on = formatDay(today(timeZone, new Date(at)), 0);
  const entered = !changed?.books
    ? ''
    : changed.books.amount === books.amount
      ? `Entries up to that day have been added since. The books still hold ${amount(books)}.`
      : `The books up to that day have changed since: they held ${amount(books)} then and hold ${amount(changed.books)} now.`;
  const explained = apart(statement, books, decimals);
  const held = explained ? `, with ${explained} of differences explained. The books held ${amount(books)}` : '';
  return {
    id,
    said: `Reconciled to ${amount(statement)} at the end of ${formatDay(date, 0)}${held}. Recorded by ${by} on ${on}.`,
    changed: [entered, changed?.lines ? 'The bank lines up to that day have changed since.' : ''].filter(Boolean),
  };
}

function toRecord(report: BankReconciliation, day: string) {
  const { date, statement, unexplained, groups, reconciled, books, account, decimals } = report;
  if (!statement) return { asked: null, label: '', note: '', needs: '' };
  if (date >= day) return { asked: null, label: '', note: '', needs: 'This can be recorded as reconciled once this day is over.' };
  const already = reconciled?.date === date && !reconciled.changed && reconciled.statement.amount === statement.amount.amount;
  if (already) return { asked: null, label: '', note: '', needs: '' };
  if (unexplained?.amount !== '0' || groups.some(({ why }) => unfinished.includes(why))) {
    const needs = 'This can be recorded as reconciled when every bank line up to this day is coded and booked, no entry differs from its line and nothing is left unexplained.';
    return { asked: null, label: '', note: '', needs };
  }
  const explained = apart(statement.amount, books, decimals);
  return {
    asked: { account: account.id, date, statement: statement.amount.amount, books: books.amount },
    label: `Record as reconciled to ${figure(statement.amount, decimals)}`,
    note: explained ? `This records it with ${explained} of differences explained. The books hold ${figure(books, decimals)}.` : '',
    needs: '',
  };
}

export function reconciliationView(report: BankReconciliation, timeZone = 'UTC', day = today(timeZone)) {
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
    reconciled: lastReconciled(report, timeZone),
    record: toRecord(report, day),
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
