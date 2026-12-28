import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { MenuFigures } from './figures-api.ts';

export interface Waiting {
  readonly label: string;
  readonly detail: string;
  readonly count: number;
  readonly late: boolean;
  readonly path?: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly parts?: readonly { readonly account: string; readonly query: Readonly<Record<string, string>>; readonly text: string }[];
}

type Accounts = NonNullable<MenuFigures['bankAccounts']>;

function returnRow(next: MenuFigures['gstReturn'], today: string): Waiting[] {
  if (!next || next.end >= today) return [];
  const day = (date: string) => formatDay(date, Number(today.slice(0, 4)));
  const due = day(next.due);
  const late = next.days < 0;
  const left = next.days === 0 ? `Due today, ${due}` : `Due ${due}, in ${next.days} ${next.days === 1 ? 'day' : 'days'}`;
  return [{ path: '/tax/return', query: { periodEnd: next.end }, label: `GST return, ${day(next.start)} to ${day(next.end)}`, detail: next.beforeBooks ? `${late ? 'Late: was due' : 'Due'} ${due}, and starts before these books. Once it is filed, open this and record it under Returns filed in the old system.` : late ? `Late: was due ${due}` : left, count: 1, late }];
}

function lineRow(accounts: Accounts, of: 'toCode' | 'held', one: string, many: string): Waiting[] {
  const waiting = accounts.filter((account) => account[of] > 0);
  const [first] = waiting;
  if (!first) return [];
  const count = waiting.reduce((added, account) => added + account[of], 0);
  const to = ({ id, heldLine }: Accounts[number]): Record<string, string> => (of === 'held' && heldLine ? { account: id, line: heldLine } : { account: id });
  const parts = waiting.length === 1 ? undefined : waiting.map((account) => ({ account: account.id, query: to(account), text: `${account[of]} in ${account.label}` }));
  const detail = parts ? parts.map(({ text }) => text).join(', ') : `In ${first.label}`;
  return [{ path: '/bank/lines', query: to(first), label: count === 1 ? one : many, detail, count, late: false, ...(parts && { parts }) }];
}

export function waitingRows({ gstReturn, bankAccounts = [], heldInvoices = 0, draftBills = 0, refusedBookings = 0, payRuns, openingGst }: MenuFigures, today: string): Waiting[] {
  const { held = 0, notBooked = 0, refused = 0 } = payRuns ?? {};
  const runs = held + notBooked + refused;
  return [
    ...(openingGst
      ? [{ path: '/settings/opening', label: 'GST on unpaid items not settled', detail: 'Paying or crediting them waits for this', count: 1, late: false }]
      : []),
    ...returnRow(gstReturn, today),
    ...lineRow(bankAccounts, 'toCode', 'Bank line to code', 'Bank lines to code'),
    ...lineRow(bankAccounts, 'held', 'Held bank line', 'Held bank lines'),
    ...(heldInvoices
      ? [{ path: '/sales/held', label: heldInvoices === 1 ? 'Held invoice' : 'Held invoices', detail: 'Waiting for your decision', count: heldInvoices, late: false }]
      : []),
    ...(draftBills
      ? [{ path: '/purchases/bills', query: { show: 'drafts' }, label: draftBills === 1 ? 'Draft bill to approve' : 'Draft bills to approve', detail: 'Not in the books yet', count: draftBills, late: false }]
      : []),
    ...(refusedBookings
      ? [{ path: '/overview/refused', label: refusedBookings === 1 ? 'Refused booking' : 'Refused bookings', detail: 'Why, and what to do', count: refusedBookings, late: false }]
      : []),
    ...(runs
      ? [{
          ...(refused && { path: '/overview/refused' }),
          label: runs === 1 ? 'Pay run not booked' : 'Pay runs not booked',
          detail: [
            ...(refused ? [`${refused} refused and waiting for you`] : []),
            ...(held ? [`${held} held until its set-up is fixed`] : []),
            ...(notBooked ? [`${notBooked} not yet booked`] : []),
          ].join(', '),
          count: runs,
          late: false,
        }]
      : []),
  ];
}
