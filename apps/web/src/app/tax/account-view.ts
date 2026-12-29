import type { ApiError } from '../api.ts';
import type { Money, TaxAccountCheck } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure, numbered } from '../../../../../libs/web/src/format.ts';
import { twoDecimals } from '../documents/draft-view.ts';
import { figure, reportProblem, unsettledNotes } from '../reports/report-texts.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';
import { shownNote } from '../list-page.ts';

const day = (date: string) => formatDay(date, 0);
const said = (money: Money) => figure(money, 2);
const zero = (money: Money) => BigInt(money.amount) === 0n;
const signed = (money: Money) => `${said(money)} ${money.currency}`;
const size = (money: Money) => {
  const amount = BigInt(money.amount);
  return `${said({ ...money, amount: String(amount < 0n ? -amount : amount) })} ${money.currency}`;
};

function owed(money: Money): string {
  if (zero(money)) return 'nothing to pay';
  return `${size(money)} ${money.amount.startsWith('-') ? 'due back' : 'to pay'}`;
}

function foreign(money: Money): string {
  if (twoDecimals.includes(money.currency)) return signed(money);
  return `${formatFigure(money.amount, 0)} ${money.currency}, in its smallest unit`;
}

function standing(balance: Money): string {
  if (zero(balance)) return 'Nothing to pay or to get back.';
  return balance.amount.startsWith('-') ? `${size(balance)} due back from Inland Revenue.` : `${size(balance)} to pay to Inland Revenue.`;
}

type Movement = TaxAccountCheck['movements'][number];

const lineOf = (row: Movement | undefined) =>
  row?.bankLineId && row.bankAccountId ? { account: row.bankAccountId, line: row.bankLineId, show: 'all' } : null;

function paid({ toPay, settled }: TaxAccountCheck['returns'][number]): string {
  if (zero(toPay)) return 'Nothing to pay';
  const refund = toPay.amount.startsWith('-');
  if (settled) return `${refund ? 'Refunded' : 'Paid'} ${day(settled.date)}`;
  return `No ${refund ? 'refund' : 'payment'} of this amount yet`;
}

const kinds = {
  invoice: { said: 'Invoice', page: '/sales/invoices' },
  bill: { said: 'Bill', page: '/purchases/bills' },
};

export type UnpaidRow = { key: string; link: string[]; name: string; party: string; date: string; amount: string };

export const unpaidVisible = (rows: readonly UnpaidRow[], shown: number, printing: boolean) => ({
  rows: printing ? rows : rows.slice(0, shown),
  more: rows.length > shown ? shownNote(shown, rows.length, 'The figure above counts them all.') : '',
});

function unpaid({ by, unlisted }: NonNullable<TaxAccountCheck['pending']>) {
  return {
    rows: by.map((row): UnpaidRow => ({
      key: row.id,
      link: [kinds[row.kind].page, row.id],
      name: numbered(kinds[row.kind].said, row.number),
      party: row.party,
      date: day(row.date),
      amount: said(row.amount),
    })),
    more: unlisted ? `${unlisted.toLocaleString('en-NZ')} more are counted above and not listed here.` : '',
  };
}

export function accountCheckView(check: TaxAccountCheck) {
  const { refused, waiting } = unsettledNotes(check.unsettled);
  const outside = check.others
    .filter((row) => row.amount.currency === check.balance.currency)
    .reduce((sum, row) => sum + BigInt(row.amount.amount), 0n);
  const next = check.bookedLater
    ? 'Something booked after the books were closed may explain it: see Booked after the books were closed below.'
    : 'The person who runs the server has to look at it.';
  const off = check.returns
    .filter((row) => !zero(row.difference))
    .map((row) => {
      const booked = { ...row.toPay, amount: String(BigInt(row.toPay.amount) - BigInt(row.difference.amount)) };
      return `The return to ${day(row.period.end)} is for ${owed(row.toPay)}. What is booked for it as at this day is ${owed(booked)}. ${next}`;
    });
  const parts = [
    { label: 'Opening balance', amount: said(check.opening) },
    { label: 'GST of what was coded, invoiced and billed', amount: said(check.dues) },
    { label: 'Rounding of recorded returns', amount: said(check.rounding) },
    { label: 'Payments, refunds and other differences', amount: said(check.coded) },
    ...(outside ? [{ label: 'Not from these books', amount: said({ amount: String(outside), currency: check.balance.currency }) }] : []),
  ];
  const { pending, bookedLater } = check;
  const amendmentWords = (end: string, index: number) => {
    if (check.returns.slice(0, index).some(({ period }) => period.end === end)) return 'Amendment: the difference from the return above.';
    return check.returns.slice(index + 1).some(({ period }) => period.end === end) ? 'Superseded by the amendment below; this amount still counts.' : '';
  };
  return {
    title: `As at the end of ${day(check.date)}.`,
    account: `Account ${check.account.code} ${check.account.name}`,
    standing: standing(check.balance),
    warnings: [...(refused ? [refused] : []), ...off],
    waiting,
    parts,
    balance: said(check.balance),
    currency: check.balance.currency,
    movements: check.movements.map((row) => ({
      key: row.entryId,
      date: day(row.date),
      description: row.description ?? 'No description',
      amount: said(row.amount),
      bankLine: lineOf(row),
    })),
    others: check.others.map((row, index) => ({
      key: index,
      date: day(row.date),
      name: row.key,
      amount: row.amount.currency === check.balance.currency ? said(row.amount) : foreign(row.amount),
    })),
    returns: check.returns.map((row, index) => ({
      key: index,
      period: `${day(row.period.start)} to ${day(row.period.end)}`,
      toPay: said(row.toPay),
      amendment: amendmentWords(row.period.end, index),
      paid: paid(row),
      bankLine: lineOf(check.movements.find(({ entryId }) => entryId === row.settled?.entryId)),
    })),
    pending: pending && {
      held: `${signed(pending.ledger)} in the books, ${signed(pending.documents)} on the invoices and bills.${
        pending.deposits ? ` GST of ${size(pending.deposits)} is already counted on deposits.` : ''
      }`,
      note: zero(pending.difference) ? 'They match.' : `They differ by ${size(pending.difference)}. A foreign invoice or bill paid at another rate can leave a difference.`,
      ...unpaid(pending),
    },
    closed: (check.closingRounding ?? []).map((row, index) => ({
      key: index,
      link: [kinds[row.kind].page, row.id],
      name: numbered(kinds[row.kind].said, row.number),
      said: `${day(row.date)}: ${said(row.amount)}, from credit note ${row.credit}`,
    })),
    later: bookedLater && {
      totals: bookedLater.totals.map(signed).join(', '),
      entries: bookedLater.entries.map((row, index) => ({ key: index, date: day(row.date), bookedOn: day(row.bookedOn), amount: said(row.amount) })),
    },
  };
}

export function accountCheckProblem(error: ApiError): string {
  const refused = (given: string) => error.details.some(({ code }) => code === given);
  const role = error.details.find(({ code }) => code === 'no_role');
  if (role) return booksNeedSentence(role.value);
  if (refused('too_large')) return 'The GST account has too many lines to read up to this day. Choose an earlier date.';
  return reportProblem(error);
}
