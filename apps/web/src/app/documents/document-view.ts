import { keptWords } from '../books/unpaid-texts.ts';
import { askServer, closedFor, codeToTell } from '../../../../../libs/api/src/refusals.ts';
import { refusalWords } from '../journals/journals-texts.ts';
import { today } from '../reports/report-texts.ts';
import { clock, formatDay } from '../../../../../libs/web/src/format.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import type { DocumentDetail, Kind } from './documents-api.ts';
import { documentLine, money, pageWords, paymentLines, type Books } from './documents-view.ts';

const sides = {
  sales: { party: 'Customer', left: 'Still owed to you', say: 'still owed to you', sold: 'What was sold' },
  purchases: { party: 'Supplier', left: 'Still to pay', say: 'still to pay', sold: 'What was bought' },
};

const whyNot = (refusal: string | null) => {
  const named = refusal && refusalWords(refusal) !== refusalWords('');
  const why = named ? `Why: ${refusalWords(refusal)}.` : '';
  return closedFor(refusal) ? why : [why, codeToTell(refusal) || askServer].filter(Boolean).join(' ');
};

const notBookedWhy = (refusal: string | null, bookable: boolean) => {
  const why = `${refusalWords(refusal ?? '')}.`;
  if (closedFor(refusal)) return why;
  const told = codeToTell(refusal) || (bookable ? '' : askServer);
  return [why, told, 'Do not enter it again.'].filter(Boolean).join(' ');
};

const reversals = {
  booked: { state: 'The reversal is in the books.', wrong: false },
  pending: { state: 'The reversal is on its way to the ledger.', wrong: false },
  refused: { state: `The reversal is not in the books: the ledger did not take it. ${askServer}`, wrong: true },
  none: { state: 'Nothing was in the books to reverse.', wrong: false },
  locked: { state: 'The reversal is not in the books: they are closed on the bill\'s date. Book the reversal to have it on the first open day.', wrong: true },
};

export type HeldBack = { words: string; credit?: string };

export function heldBack(document: DocumentDetail, payment: DocumentDetail['payments'][number], mayUndo: boolean): HeldBack | undefined {
  const { from, booked, undoing, adjustedBy } = payment;
  if (!mayUndo || document.voided || booked !== 'booked' || undoing) return undefined;
  if (adjustedBy) {
    const credit = adjustedBy.number;
    return { words: `To take this back, undo credit note ${credit} first: it changed the GST of this payment.`, credit };
  }
  if (from !== 'other' || document.actions.includes('undo_payment')) return undefined;
  return { words: 'This cannot be taken back while GST it counts is written off. Press Undo write-off first.' };
}

type Said = (name: string | null, amount: string, kind: Kind) => string;

const settled = (amount: string, kind: Kind) => (amount.startsWith('−') ? { back: amount.slice(1), refund: kind === 'sales' } : null);

const happened: Record<DocumentDetail['history'][number]['what'], Said> = {
  entered: () => 'Entered',
  received: () => 'From another system',
  approved: () => 'Approved',
  booked: () => 'Booked in the books',
  file_added: (name) => (name ? `File added: ${name}` : 'File added'),
  file_removed: (name) => (name ? `File removed: ${name}` : 'File removed'),
  paid: (_, amount, kind) => {
    const owed = settled(amount, kind);
    if (!owed) return `Paid ${amount}`;
    return owed.refund ? `Refunded ${owed.back}` : `Set-off of ${owed.back}`;
  },
  payment_undone: (_, amount, kind) => {
    const owed = settled(amount, kind);
    if (!owed) return `Payment of ${amount} taken back`;
    return owed.refund ? `Refund of ${owed.back} taken back` : `Set-off of ${owed.back} taken back`;
  },
  credited: (name, amount) => `Credit note ${name}: ${amount}`,
  credit_undone: (name, amount) => `Credit note ${name} undone: ${amount}`,
  debt_written_off: (_, amount) => `Written off as a bad debt: ${amount}`,
  debt_write_off_undone: (_, amount) => `Bad debt write-off taken back: ${amount}`,
  debt_recovered: (_, amount) => `Recovered after the write-off: ${amount}`,
  debt_recovery_undone: (_, amount) => `Recovery taken back: ${amount}`,
  supply_information: () => 'Tax invoice recorded',
  supply_information_withdrawn: () => 'Tax invoice marked as not held',
  tax_written_off: (reason, amount) => `GST of ${amount} not claimed: ${reason}`,
  tax_write_off_undone: (_, amount) => `GST of ${amount} not claimed: undone`,
  voided: () => 'Voided',
  numbered: () => 'Bill number added',
};

const credits = {
  booked: { state: '', wrong: false },
  pending: { state: 'On its way to the ledger', wrong: false },
  not_booked: { state: `The ledger did not take it as sent. ${askServer}`, wrong: true },
};

const inBooks = { booked: 'Yes', pending: 'On its way to the ledger', refused: '', none: '' };

function reversalOf({ state, refusal }: DocumentDetail['booking']): keyof typeof reversals {
  if (refusal?.startsWith('ALREADY_REVERSED')) return 'booked';
  return refusal?.startsWith('PERIOD_LOCKED') ? 'locked' : state;
}

export const waitingForLedger = ({ booking, voided, payments, credits }: Pick<DocumentDetail, 'booking' | 'voided' | 'payments' | 'credits'>) =>
  booking.state === 'pending' ||
  voided?.booking.state === 'pending' ||
  payments.some((payment) => payment.booked === 'pending' || payment.undoing) ||
  [...payments, ...credits].some(({ writeOffs }) => writeOffs?.written.some(({ booked, undoing }) => booked === 'pending' || undoing)) ||
  credits.some((credit) => credit.booked === 'pending' || credit.undoing);

export type TaxItem = { readonly id: string; readonly due: string; readonly undo: boolean; readonly said: string };

type Written = NonNullable<DocumentDetail['payments'][number]['writeOffs']>['written'][number];

function saidWritten({ booked, refusal, undoing, conflicted, line, reason }: Written, figure: string, day: string): string {
  const tax = `GST of ${figure} on line ${line}`;
  if (conflicted) return `${tax}: the books hold another entry for the write-off of ${day}, so an operator has to settle it, and until then the GST stays out of your returns: ${reason}`;
  if (booked === 'not_booked') return `${tax} is not written off: the books did not take the write-off of ${day}${refusal ? ` (${refusalWords(refusal)})` : ''}: ${reason}`;
  const waiting = undoing ? ', its undo on the way to the ledger' : booked === 'pending' ? ', on its way to the ledger' : '';
  return `${tax} written off on ${day}${waiting}: ${reason}`;
}

export function taxItems(offered: DocumentDetail['payments'][number]['writeOffs'], home: string, day: (date: string) => string): TaxItem[] {
  if (!offered) return [];
  const figure = ({ amount, decimals }: { amount: DocumentDetail['total']; decimals: number | null }) => money(amount, decimals, home);
  return [
    ...offered.written.map((each) => ({ id: each.id, due: '', undo: each.undoable, said: saidWritten(each, figure(each), day(each.day)) })),
    ...offered.writable.map((each) => ({ id: each.due, due: each.due, undo: false, said: `GST of ${figure(each)} on line ${each.line} is not claimed yet: its tax invoice is missing.` })),
  ];
}

export function offersInvoice(actions: DocumentDetail['actions'], items: readonly TaxItem[]): boolean {
  return actions.includes('supply_information') && (!items.length || items.some(({ due }) => due));
}

function settledWords({ paid, credited, total, credits }: DocumentDetail, full: (value: DocumentDetail['total']) => string): string {
  if (BigInt(credited.amount) === 0n) return `Paid in full, ${full(total)}.`;
  if (credits.some(({ kind }) => kind === 'bad_debt')) return `Nothing left to pay: ${full(paid)} paid, ${full(credited)} written off or credited.`;
  if (BigInt(paid.amount) === 0n) return `Credited in full, ${full(total)}.`;
  return `Nothing left to pay: ${full(paid)} paid, ${full(credited)} credited.`;
}

function closedWith({ tax, box }: NonNullable<DocumentDetail['credits'][number]['closing']>, kind: Kind, foreign: boolean, home: string): string {
  const amount = BigInt(tax.amount);
  const named = money({ ...tax, amount: String(amount < 0n ? -amount : amount) }, 2, foreign ? '' : home);
  if (!box) return `${named} of GST moved to the GST account as rounding.`;
  if (!amount) return 'With it, an amount on your GST return changed. The GST stayed the same.';
  const more = amount > 0n ? 'more' : 'less';
  if (kind === 'purchases') return `With it, ${named} ${more} GST was claimed on your GST return.`;
  return `With it, GST of ${named} ${more} was counted on your GST return.`;
}

const keptOn = { paid: 'A payment is recorded on it, so it cannot be removed unless you undo that.', credited: keptWords.credited };

const carriedInWords = ({ carriedIn }: DocumentDetail) =>
  carriedIn ? `Your opening balances. ${carriedIn.kept ? keptOn[carriedIn.kept] : 'To remove it, go to Settings,'}` : '';

export function documentView(document: DocumentDetail, kind: Kind, books: Books & { readonly timeZone: string }) {
  const side = sides[kind];
  const row = documentLine(document, kind, books);
  const figure = (value: DocumentDetail['total']) => money(value, document.decimals, books.currency);
  const full = (value: DocumentDetail['total']) => money(value, document.decimals, '');
  const owing = BigInt(document.owing.amount);
  const over = { ...document.owing, amount: String(-owing) };
  const overLabel = BigInt(document.credited.amount) > 0n ? row.over : 'Overpaid by';
  const day = (date: string) => formatDay(date, Number(books.today.slice(0, 4)));
  const { voided, leftOutBy } = document;
  const owed = document.leftOut
    ? 'Left out of the books: nothing is booked or owed on it.'
    : document.voidRefused
    ? `Voided on ${day(today(books.timeZone, new Date(voided!.at)))}, but the books did not take the reversal: they still hold ${full(document.owing)} of it.`
    : voided
    ? `Void since ${day(today(books.timeZone, new Date(voided.at)))}: nothing is owed on it.`
    : document.unheld
    ? owing < 0n
      ? `The books did not take it, but ${full(over)} is recorded as paid or credited against it.`
      : 'Nothing is counted as owed on it: the books did not take it.'
    : owing > 0n
      ? `${full(document.owing)} ${side.say}, of ${figure(document.total)}.`
      : owing < 0n
        ? `${overLabel} ${full(over)} on this ${pageWords[kind].one.toLowerCase()} of ${figure(document.total)}.`
        : settledWords(document, full);
  const { contact } = document;
  return {
    title: [pageWords[kind].one, document.number, document.party].filter(Boolean).join(' '),
    owed,
    due: owing > 0n && !voided ? `${row.due}.` : '',
    late: row.late && !voided,
    leftOut: leftOutBy ? `Left out on ${day(today(books.timeZone, new Date(leftOutBy.at)))} by ${leftOutBy.name}: ${leftOutBy.note}` : '',
    removal: document.carriedIn?.kept === null,
    voided: voided ? { reason: voided.reason, ...reversals[reversalOf(voided.booking)] } : null,
    sold: side.sold,
    currency: document.currency,
    day: day(document.date),
    bookedOn: document.bookedOn ? day(document.bookedOn) : '',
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
    totalName: document.currency === books.currency ? `Total ${document.currency}` : 'Total',
    namedTotal: money(document.total, document.decimals, ''),
    payments: paymentLines(document, kind, books).map((payment, at) => {
      const { bankLine, booked, refusal, writeOffs } = document.payments[at]!;
      return { ...payment, bankLine: bankLine && { id: bankLine.id, account: bankLine.account, label: `Bank line of ${day(bankLine.date)}` }, refusal: booked === 'not_booked' ? whyNot(refusal) : '', tax: taxItems(writeOffs, books.currency, day) };
    }),
    paymentsLeftOut: (document.paymentsLeftOut ?? []).map(({ payment, amount, date, by, at, note }) => {
      const when = day(today(books.timeZone, new Date(at)));
      return { payment, amount: figure(amount), said: `A payment of ${figure(amount)} on ${day(date)} was left out by ${by} on ${when}: ${note}${/[.!?]$/.test(note) ? '' : '.'}` };
    }),
    credits: document.credits.map((credit) => ({
      id: credit.id,
      day: day(credit.date),
      number: credit.number,
      kind: credit.kind,
      title: credit.kind === 'bad_debt' ? 'Written off as a bad debt' : credit.kind === 'recovery' ? 'Recovered after a write-off' : credit.number,
      reason: credit.reason,
      amount: figure(credit.amount),
      tax: taxItems(credit.writeOffs, books.currency, day),
      closing: credit.closing ? closedWith(credit.closing, kind, document.currency !== books.currency, books.currency) : '',
      undo: credit.booked === 'booked' && !credit.undoing ? credit.id : undefined,
      undoOn: credit.received ?? credit.date,
      ...(credit.undoing ? { state: reversals.pending.state, wrong: false } : credits[credit.booked]),
    })),
    left: (voided && !document.voidRefused) || document.leftOut || document.unheld ? null : owing < 0n ? { label: overLabel, amount: figure(over) } : { label: side.left, amount: figure(document.owing) },
    refusal: !document.leftOut && document.booking.state === 'refused' ? notBookedWhy(document.booking.refusal, !!document.bookAgain) : '',
    notBooked: row.notBooked,
    taxInvoice: document.actions.includes('supply_information') ? 'Not held'
      : !document.taxInvoice ? ''
      : document.taxInvoice.heldOn === null ? 'Held' : `Held, received ${day(document.taxInvoice.heldOn)}`,
    history: document.history.map(({ at, what, by, name, amount }) => ({
      at,
      when: `${day(today(books.timeZone, new Date(at)))}, ${clock(at, books.timeZone)}`,
      what: happened[what](name, amount ? money(amount, document.decimals, books.currency) : '', kind),
      by: by ? `by ${by}` : '',
    })),
    about: [
      [side.party, document.party],
      ['GST or tax number', contact?.taxNumber],
      ['Email', contact?.email],
      ['Address', contact && [...contact.addressLines, contact.country].filter(Boolean).join(', ')],
      [`${pageWords[kind].one} date`, day(document.date)],
      ['Booked on', !document.bookedOn ? '' : `${day(document.bookedOn)}, the first open day`],
      ['Due', document.dueDate === null ? 'No due date' : day(document.dueDate)],
      ['Came from', document.sent ? 'Another system' : carriedInWords(document)],
      ['Reference', document.reference],
      ['Note', document.note],
      ['In the books', voided ? '' : document.leftOut ? 'No' : inBooks[document.booking.state]],
    ].flatMap(([label, value]) => (value ? [{ label: label!, value }] : [])),
  };
}
