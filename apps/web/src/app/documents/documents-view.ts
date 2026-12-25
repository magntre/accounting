import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Money } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import type { DocumentDetail, DocumentRow, Kind } from './documents-api.ts';

export const pageWords = {
  sales: { heading: 'Invoices', one: 'Invoice', many: 'invoices', lead: 'Sales invoices still owed, or with a payment that is not in the books.' },
  purchases: { heading: 'Bills', one: 'Bill', many: 'bills', lead: 'Bills still to pay, or with a payment that is not in the books.' },
};

export type Books = { readonly currency: string; readonly today: string };

function money({ amount, currency }: Money, decimals: number | null, home: string): string {
  if (decimals === null) return 'Unreadable';
  const figure = formatFigure(amount, decimals);
  return currency === home ? figure : `${figure} ${currency}`;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function documentLine(row: DocumentRow, kind: Kind, { currency, today }: Books) {
  const day = (date: string) => formatDay(date, Number(today.slice(0, 4)));
  const owing = BigInt(row.owing.amount);
  const from = row.dueDate ?? row.date;
  const late = owing > 0n && from < today ? daysBetween(from, today) : 0;
  const due = row.dueDate === null ? 'No due date' : `Due ${day(row.dueDate)}`;
  const number = row.number || `${pageWords[kind].one} with no number`;
  return {
    id: row.id,
    name: row.party || number,
    number,
    dated: `${number}, dated ${day(row.date)}`,
    due: late ? `${due}, ${late} ${late === 1 ? 'day' : 'days'} overdue${row.dueDate === null ? ' from its date' : ''}` : due,
    late: late > 0,
    overpaid: owing < 0n,
    notBooked: BigInt(row.notBooked.amount) === 0n ? '' : `${money(row.notBooked, row.decimals, currency)} of payments is not in the books.`,
    total: money(row.total, row.decimals, currency),
    owing: money(row.owing, row.decimals, currency),
  };
}

const states = {
  booked: '',
  pending: 'On its way to the ledger',
  not_booked: 'Not in the books: the ledger did not take it',
  reversed: 'Reversed',
};

export function paymentLines({ payments, decimals }: DocumentDetail, kind: Kind, { currency, today }: Books) {
  return payments.map((payment) => ({
    day: formatDay(payment.date, Number(today.slice(0, 4))),
    from: payment.from === 'bank' ? 'Bank line' : `Sent with the ${pageWords[kind].one.toLowerCase()}`,
    state: states[payment.booked],
    wrong: payment.booked === 'not_booked',
    amount: money(payment.amount, decimals, currency),
  }));
}

export function documentsProblem(error: ApiError): string {
  if (error.status === 403) return 'You are not allowed to see this.';
  if (error.status === 404) return 'This is no longer in the books. Load the page again.';
  if (error.status === 0) return 'The app is not answering. Check your connection.';
  return 'This could not be loaded. Nothing was changed.';
}
