import { formatDay } from '../../../../../libs/web/src/format.ts';
import { figures, type DraftBooks } from './draft-view.ts';
import type { BillRepeat } from './repeats-api.ts';

const ordinals = new Intl.PluralRules('en-NZ', { type: 'ordinal' });
const endings: Partial<Record<Intl.LDMLPluralRule, string>> = { one: 'st', two: 'nd', few: 'rd' };

export function repeatRow(repeat: BillRepeat, books: DraftBooks) {
  const day = (date: string) => formatDay(date, Number(books.today.slice(0, 4)));
  const often = repeat.everyMonths === 1 ? 'Monthly' : `Every ${repeat.everyMonths} months`;
  const ended = repeat.last !== null && repeat.last < books.today;
  const until = repeat.last === null ? '' : `, until ${day(repeat.last)}`;
  const { total, partial } = figures(repeat, books);
  return {
    id: repeat.id,
    name: repeat.supplier,
    often: `${often} on the ${repeat.day}${endings[ordinals.select(repeat.day)] ?? 'th'}`,
    span: `From ${day(repeat.first)}${until}`,
    total: partial ? `${total} so far` : total,
    state: repeat.stopped ? 'Stopped' : ended ? 'Ended' : null,
  };
}
