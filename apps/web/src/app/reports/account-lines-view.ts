import type { AccountLine, AccountLinesPage } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../format.ts';
import { figure, standing, unsettledNotes } from './report-texts.ts';

const kinds: Record<string, string> = { opening: 'Opening balances', bank: 'Bank line', reversal: 'Reversal' };

const currencyOf = (line: AccountLine) => (line.debit ?? line.credit)?.currency;

export function accountLinesView(page: AccountLinesPage) {
  const currencies = [...new Set(page.lines.map(currencyOf).filter((code) => code !== undefined))];
  const several = currencies.length > 1;
  const shown = (line: AccountLine, side: 'debit' | 'credit') => {
    const text = figure(line[side], line.decimals);
    return text && several ? `${text} ${line[side]!.currency}` : text;
  };
  const smallest = page.lines.some((line) => line.decimals === null) ? ', in the smallest unit where decimals are not known' : '';
  return {
    account: `${page.account.code} ${page.account.name}`,
    title: `${formatDay(page.from, 0)} to ${formatDay(page.to, 0)}. ${standing(page)}`,
    ...unsettledNotes(page.unsettled, 'the books'),
    earlier: `Lines before ${formatDay(page.from, 0)} are not shown here.`,
    caption: currencies.length === 1 ? `Amounts in ${currencies[0]}${smallest}` : `Amounts${smallest}`,
    empty: page.lines.length === 0 && page.next === null,
    rows: page.lines.map((line) => ({
      key: `${line.entryId} ${line.key} ${line.debit ? 'debit' : 'credit'}`,
      date: formatDay(line.date, 0),
      what: (line.kind && kinds[line.kind]) || line.key,
      debit: shown(line, 'debit'),
      credit: shown(line, 'credit'),
    })),
  };
}
