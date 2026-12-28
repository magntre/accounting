import type { AgeKey, Money, Owed, OwedSide } from '../../../../../libs/api/src/routes.ts';
import { formatDay, numbered } from '../../../../../libs/web/src/format.ts';
import { closedNote, figure, standing, unsettledNotes } from './report-texts.ts';
import { shownNote } from '../list-page.ts';

export const ages: readonly { readonly key: AgeKey; readonly label: string; readonly late: string }[] = [
  { key: 'notDue', label: 'Not yet due', late: 'not yet due' },
  { key: 'to30', label: '1 to 30 days', late: '1 to 30 days overdue' },
  { key: 'to60', label: '31 to 60 days', late: '31 to 60 days overdue' },
  { key: 'to90', label: '61 to 90 days', late: '61 to 90 days overdue' },
  { key: 'over90', label: 'Over 90 days', late: 'over 90 days overdue' },
];

const words = {
  receivable: { heading: 'Owed to you', nothing: 'Nothing is owed to you at this day.', document: 'Invoice' },
  payable: { heading: 'You owe', nothing: 'You owe nothing at this day.', document: 'Bill' },
};

function ageing(document: { date: string; dueDate: string | null; age: AgeKey }, owed: boolean) {
  const age = ages.find(({ key }) => key === document.age)!;
  if (document.dueDate) return [`due ${formatDay(document.dueDate, 0)}`, ...(owed ? [age.late] : [])].join(', ');
  const counted = owed && document.age !== 'notDue' ? `: ${age.label.toLowerCase()} old` : '';
  return `no due date, so counted from its date, ${formatDay(document.date, 0)}${counted}`;
}

const some = (money: Money) => BigInt(money.amount) !== 0n;

function table(side: OwedSide, currency: string, decimals: number | null, kind: keyof typeof words) {
  const said = (amount: bigint) => figure({ amount: String(amount), currency }, decimals);
  const shown = (money: Money) => (some(money) ? figure(money, decimals) : '');
  const total = side.totals.find((each) => each.currency === currency);
  const control = side.control.find((each) => each.currency === currency);
  const contacts = side.contacts.flatMap(({ name, documents }) => {
    const held = documents.filter((document) => document.currency === currency);
    if (!held.length) return [];
    const sum = (age?: AgeKey) => held.filter((document) => !age || document.age === age).reduce((added, document) => added + BigInt(document.owing.amount), 0n);
    return [
      {
        name,
        ages: ages.map(({ key }) => (sum(key) ? said(sum(key)) : '')),
        owing: said(sum()),
        documents: held.map((document) => ({
          id: document.id,
          number: numbered(words[kind].document, document.number),
          when: ageing(document, some(document.owing)),
          part: !some(document.paid) ? ''
            : document.unheld ? `${figure(document.paid, decimals)} paid`
            : `${figure(document.paid, decimals)} of ${figure(document.total, decimals)} paid`,
          unbooked: document.voidRefused
            ? 'Voided, but the books did not take that, so it is still counted'
            : document.unheld && some(document.paid) ? 'Not in the books, but what was paid against it is counted'
            : some(document.notBooked) ? `A payment of ${figure(document.notBooked, decimals)} is not in the books` : '',
          ages: ages.map(({ key }) => (key === document.age ? shown(document.owing) : '')),
          owing: figure(document.owing, decimals),
        })),
      },
    ];
  });
  const account = side.code ? `account ${side.code}` : '';
  return {
    currency,
    caption: `Amounts in ${currency}${decimals === null ? ', in its smallest unit' : ''}`,
    contacts,
    totals: total ? { ages: ages.map(({ key }) => shown(total[key])), owing: figure(total.owing, decimals) } : undefined,
    unbooked: total && some(total.notBooked) ? `Payments of ${figure(total.notBooked, decimals)} ${currency} are not in the books, so they are not taken off what is owed.` : '',
    matches: control && account && !some(control.difference) ? `The ${currency} total matches ${account} in the books.` : '',
    differs:
      control && some(control.difference)
        ? `${account ? `In the books, ${account} holds` : 'The books hold'} ${figure(control.ledger, decimals)} ${currency} and these documents come to ${figure(control.documents, decimals)}: a difference of ${figure(control.difference, decimals)}. The cause is usually one of these: an amount entered on the account by hand, a payment made before its ${words[kind].document.toLowerCase()}, an opening balance with no ${words[kind].document.toLowerCase()}s typed in for it, or a booking still on its way to the books.`
        : '',
    account: control && some(control.difference) ? side.code : undefined,
    unchecked: !account && total ? 'No account in the chart is set for this, so the total is not checked against the books.' : '',
  };
}

export type OwedTable = ReturnType<typeof table>;

export function owedVisible<Contact extends { documents: readonly unknown[] }>(contacts: readonly Contact[], shown: number, printing: boolean) {
  let room = printing ? Infinity : shown;
  const visible = contacts.flatMap((contact) => {
    if (room <= 0) return [];
    const documents: Contact['documents'] = contact.documents.slice(0, room);
    room -= documents.length;
    return [{ ...contact, documents }];
  });
  const all = contacts.reduce((count, contact) => count + contact.documents.length, 0);
  return { contacts: visible, more: all > shown ? shownNote(shown, all, 'The totals count them all.') : '' };
}

function sideView(side: OwedSide, kind: keyof typeof words) {
  const held = new Map([...side.control, ...side.totals].map(({ currency, decimals }) => [currency, decimals]));
  const tables = [...held].sort(([left], [right]) => left.localeCompare(right)).map(([currency, decimals]) => table(side, currency, decimals, kind));
  const notCounted = (side.notInBooks ?? []).map(({ id, number, party, decimals, total }) => ({
    id,
    said: `${numbered(words[kind].document, number)}, ${party}, ${figure(total, decimals)} ${total.currency}: not in the books, so not counted here.`,
  }));
  return { key: kind, heading: words[kind].heading, nothing: side.contacts.length ? '' : words[kind].nothing, notCounted, tables };
}

export function owedView(report: Owed) {
  const warnings: string[] = [];
  const { refused, waiting } = unsettledNotes(report.unsettled, 'the books');
  if (refused) warnings.push(refused);
  if (!report.oneMoment) warnings.push('Bookings were made while this was read, so the figures may not match each other. Show it again.');
  return {
    title: `As at the end of ${formatDay(report.date, 0)}. ${standing(report, report.date, 'day')}`,
    warnings,
    waiting,
    closed: closedNote(report, report.date),
    sides: [sideView(report.receivable, 'receivable'), sideView(report.payable, 'payable')],
  };
}
