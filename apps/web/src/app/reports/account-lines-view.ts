import type { AccountBalance, AccountLine, AccountLinesPage, Money } from '../../../../../libs/api/src/routes.ts';
import { formatDay, numbered } from '../../../../../libs/web/src/format.ts';
import { closedNote, figure, standing, unsettledNotes } from './report-texts.ts';

const kinds: Record<string, string> = {
  opening: 'Opening balances',
  bank: 'Bank line',
  reversal: 'Reversal',
  invoice: 'Invoice',
  bill: 'Bill',
  payment: 'Payment',
  journal: 'Journal',
  credit: 'Credit note',
  return: 'GST return',
  pay_run: 'Pay run',
  paid_other: 'Bill payment',
  refund: 'Invoice refund',
  set_off: 'Set-off',
  held_use: 'Money held used',
  tax_writeoff: 'GST not claimed',
};
const documentKinds: Record<string, string> = { invoice: 'Invoice', bill: 'Bill' };

const payRunOf = (key: string) => /^acc:pay-run\/([^/]+)(\/void)?$/.exec(key)?.[1];

const currencyOf = (sides: { debit: Money | null; credit: Money | null }) => (sides.debit ?? sides.credit)?.currency;

function whatOf({ kind, description, key }: AccountLine): string {
  if (description) return kind === 'reversal' ? `Reversal: ${description}` : description;
  return kind && Object.hasOwn(kinds, kind) ? kinds[kind]! : `Entry, system reference ${key}`;
}

const documentsOf = ({ documents }: AccountLine) => documents.map(({ kind, number, party }) => `${numbered(documentKinds[kind] ?? kind, number)}, ${party}`).join('; ');

export function accountLinesView(page: AccountLinesPage, readsRuns = false) {
  const balances = [...(page.balanceBefore ?? []), ...(page.balanceAtEnd ?? [])];
  const amounted = [...page.lines, ...balances];
  const currencies = [...new Set(amounted.map(currencyOf).filter((code) => code !== undefined))];
  const several = currencies.length > 1;
  const shown = (sides: AccountLine | AccountBalance, side: 'debit' | 'credit') => {
    const text = figure(sides[side], sides.decimals);
    return text && several ? `${text} ${sides[side]!.currency}` : text;
  };
  const balance = (label: string, held: AccountBalance[] | null) => {
    if (!held?.length) return [{ label: `${label}: ${held ? 'nothing' : 'not known'}`, debit: '', credit: '' }];
    return held.map((sides) => ({ label, debit: shown(sides, 'debit'), credit: shown(sides, 'credit') }));
  };
  const smallest = amounted.some((sides) => sides.decimals === null) ? ', in the smallest unit where decimals are not known' : '';
  return {
    account: `${page.account.code} ${page.account.name}`,
    title: `${formatDay(page.from, 0)} to ${formatDay(page.to, 0)}. ${standing(page, page.to, 'period')}`,
    ...unsettledNotes(page.unsettled, 'the books'),
    closed: closedNote(page, page.to),
    before: balance(`Balance before ${formatDay(page.from, 0)}`, page.balanceBefore),
    atEnd: balance(`Balance at ${formatDay(page.to, 0)}`, page.balanceAtEnd).map((held) =>
      page.next === null ? held : { ...held, label: `${held.label} (lines in between are not shown yet)` },
    ),
    unsummed: page.balanceBefore && page.balanceAtEnd ? '' : 'The balances could not be added up in time. Press Show to try again.',
    changed: page.changedWhileReading ? 'Something was booked while this was read. Press Show to read it again.' : '',
    caption: currencies.length === 1 ? `Amounts in ${currencies[0]}${smallest}` : `Amounts${smallest}`,
    empty: page.lines.length === 0 && page.next === null,
    rows: page.lines.map((line) => ({
      date: formatDay(line.date, 0),
      what: whatOf(line),
      payRun: readsRuns ? payRunOf(line.key) : undefined,
      documents: documentsOf(line),
      debit: shown(line, 'debit'),
      credit: shown(line, 'credit'),
    })),
  };
}
