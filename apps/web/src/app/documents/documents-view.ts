import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Money } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { documentShows, type Asked, type DocumentRow, type DocumentShow, type Kind, type Paid } from './documents-api.ts';

export const pageWords = {
  sales: { heading: 'Invoices', one: 'Invoice', many: 'invoices', party: 'Customer', leads: { open: 'Sales invoices still owed, or with a payment that is not in the books.', paid: 'Sales invoices with nothing left to pay.', all: 'All your sales invoices.' } },
  purchases: { heading: 'Bills', one: 'Bill', many: 'bills', party: 'Supplier', leads: { open: 'Bills still to pay, or with a payment that is not in the books.', paid: 'Bills with nothing left to pay.', all: 'All your bills.' } },
};

export const creditOwed = { sales: 'You owe the customer', purchases: 'Supplier owes you' };

export const showWords: Record<DocumentShow, string> = { open: 'Open', paid: 'Settled', all: 'All' };

export function askedFor(show: unknown, search: unknown): Asked {
  const [first] = [search].flat();
  return { show: documentShows.find((each) => each === show) ?? 'open', search: typeof first === 'string' ? first.trim().slice(0, 100) : '' };
}

export function emptyList(kind: Kind, { show, search }: Asked, more: boolean): string {
  const { one, many, party } = pageWords[kind];
  const which = show === 'all' ? '' : `${showWords[show].toLowerCase()} `;
  if (search) return `No ${which}${one.toLowerCase()} ${more ? 'found yet ' : ''}with that in its number or ${party.toLowerCase()} name.`;
  return `No ${which}${many}${more ? ' found yet. Show more looks further back' : ''}.`;
}

export type Books = { readonly currency: string; readonly today: string };

export function money({ amount, currency }: Money, decimals: number | null, home: string): string {
  if (decimals === null) return 'Unreadable';
  const figure = formatFigure(amount, decimals);
  return currency === home ? figure : `${figure} ${currency}`;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function credited({ paid, credited }: DocumentRow): string {
  if (BigInt(credited.amount) === 0n) return '';
  return BigInt(paid.amount) === 0n ? 'Credited in full' : 'Paid and credited';
}

export function documentLine(row: DocumentRow, kind: Kind, { currency, today }: Books) {
  const day = (date: string) => formatDay(date, Number(today.slice(0, 4)));
  const owing = BigInt(row.owing.amount);
  const late = owing > 0n && row.dueDate !== null && row.dueDate < today ? daysBetween(row.dueDate, today) : 0;
  const dueDay = row.dueDate === null ? 'No due date' : day(row.dueDate);
  const due = row.dueDate === null ? dueDay : `Due ${dueDay}`;
  const overdue = late ? `${late} ${late === 1 ? 'day' : 'days'} overdue` : '';
  const named = row.number || `${pageWords[kind].one} with no number`;
  return {
    id: row.id,
    name: row.party || named,
    number: row.number || 'No number',
    day: day(row.date),
    dated: `${named}, dated ${day(row.date)}`,
    due: overdue ? `${due}, ${overdue}` : due,
    dueDay,
    overdue,
    late: late > 0,
    over: row.isVoid ? 'Void' : row.leftOut ? 'Left out of the books' : row.voidRefused ? 'Void was refused' : row.unheld ? 'Not in the books' : owing < 0n ? (BigInt(row.credited.amount) > 0n ? creditOwed[kind] : 'Overpaid') : owing === 0n ? credited(row) : '',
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
  dealt: 'Not booked from this payment: marked as dealt with',
};

const otherFrom = { sales: 'Refund paid out', purchases: 'Paid another way' };

const unsigned = (amount: string) => amount.replace(/^-/, '');

function paidFrom({ from, setOff, held, amount }: Paid['payments'][number], kind: Kind): string {
  if (held) return 'Paid from money held';
  if (setOff) return amount.amount.startsWith('-') ? 'Credit used on' : 'Set off with the credit on';
  if (from === 'bank') return 'Bank line';
  return from === 'other' ? otherFrom[kind] : `Sent with the ${pageWords[kind].one.toLowerCase()}`;
}

export function paymentLines({ payments, decimals }: Paid, kind: Kind, { currency, today }: Books) {
  return payments.map((payment) => ({
    day: formatDay(payment.date, Number(today.slice(0, 4))),
    from: paidFrom(payment, kind),
    ...(payment.setOff && { other: { bill: payment.setOff.bill, label: payment.setOff.number ? `bill ${payment.setOff.number}` : 'another bill' } }),
    state: payment.undoing ? 'Being taken back: still counted until the ledger has the reversal' : [states[payment.booked], payment.note].filter(Boolean).join(': '),
    ...(payment.from === 'other' && payment.booked === 'booked' && !payment.undoing && {
      takeBack: payment.id,
      ...(payment.held && { held: true as const }),
      takenOn: payment.date,
      back: money({ ...payment.amount, amount: unsigned(payment.amount.amount) }, decimals, currency),
    }),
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
