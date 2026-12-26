import { formatDay } from '../../../../../libs/web/src/format.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import type { DocumentDetail, Kind } from './documents-api.ts';
import { documentLine, money, pageWords, paymentLines, type Books } from './documents-view.ts';

const sides = {
  sales: { party: 'Customer', left: 'Still owed to you', say: 'still owed to you', sold: 'What was sold' },
  purchases: { party: 'Supplier', left: 'Still to pay', say: 'still to pay', sold: 'What was bought' },
};

const inBooks = { booked: 'Yes', pending: 'On its way to the ledger', refused: '', none: '' };

export function documentView(document: DocumentDetail, kind: Kind, books: Books) {
  const side = sides[kind];
  const row = documentLine(document, kind, books);
  const figure = (value: DocumentDetail['total']) => money(value, document.decimals, books.currency);
  const full = (value: DocumentDetail['total']) => money(value, document.decimals, '');
  const owing = BigInt(document.owing.amount);
  const over = { ...document.owing, amount: String(-owing) };
  const day = (date: string) => formatDay(date, Number(books.today.slice(0, 4)));
  const owed =
    owing > 0n
      ? `${full(document.owing)} ${side.say}, of ${figure(document.total)}.`
      : owing < 0n
        ? `Paid over by ${full(over)}, on ${figure(document.total)}.`
        : `Paid in full, ${full(document.total)}.`;
  const { contact } = document;
  return {
    title: [pageWords[kind].one, document.number, document.party].filter(Boolean).join(' '),
    owed,
    due: owing > 0n ? `${row.due}.` : '',
    late: row.late,
    sold: side.sold,
    currency: document.currency,
    lines: document.lines.map((line) => {
      const account = `${line.account.code} ${line.account.name}`;
      const count = line.quantity !== null && line.unitPrice !== null ? `${line.quantity} × ${figure(line.unitPrice)}` : '';
      const code = line.taxCode === null ? '' : (codeLabels[line.taxCode] ?? line.taxCode);
      return {
        what: line.description || line.account.name,
        under: [line.description ? account : `Account ${line.account.code}`, code, count].filter(Boolean).join(', '),
        net: figure(line.net),
        tax: figure(line.tax),
        gross: figure(line.gross),
      };
    }),
    net: figure(document.net),
    tax: figure(document.tax),
    total: figure(document.total),
    payments: paymentLines(document, kind, books).map((payment, at) => {
      const { bankLine, refusal } = document.payments[at]!;
      return { ...payment, bankLine: bankLine && { id: bankLine.id, account: bankLine.account, label: `Bank line of ${day(bankLine.date)}` }, refusal };
    }),
    left: owing < 0n ? { label: 'Paid over by', amount: figure(over) } : { label: side.left, amount: figure(document.owing) },
    refusal: document.booking.state === 'refused' ? (document.booking.refusal ?? 'the ledger did not take it') : '',
    notBooked: row.notBooked,
    about: [
      [side.party, document.party],
      ['GST number', contact?.taxNumber],
      ['Email', contact?.email],
      ['Address', contact && [...contact.addressLines, contact.country].filter(Boolean).join(', ')],
      [`${pageWords[kind].one} date`, day(document.date)],
      ['Due', document.dueDate === null ? 'No due date' : day(document.dueDate)],
      ['Reference', document.reference],
      ['Note', document.note],
      ['In the books', inBooks[document.booking.state]],
      ['Came from', document.sent ? 'Sent by another system' : ''],
    ].flatMap(([label, value]) => (value ? [{ label: label!, value }] : [])),
  };
}
