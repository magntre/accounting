import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { counted, entryOf } from './return-view.ts';
import type { TaxLateChoice, TaxReturnPreview } from '../../../../../libs/api/src/routes.ts';

export const none = 'none';

export const reasonWords: Record<string, string> = {
  no_information: 'We could not get the tax invoice or the details needed',
  price_dispute: 'The amount was in dispute',
  thought_not_taxable: 'We thought the seller did not charge GST on it',
  mistake: 'We forgot it, or made a clear mistake',
};

export type Chosen = Readonly<Record<string, Readonly<Record<string, string>>>>;

export type OldItem = { readonly id: string; readonly words: string; readonly tax: bigint };

export type OldGroup = { readonly end: string; readonly ending: string; readonly items: readonly OldItem[] };

export function oldGroups({ late, lateReasons }: Pick<TaxReturnPreview, 'late' | 'lateReasons'>, decimals: number): OldGroup[] {
  return late.flatMap(({ period, items }) => {
    const old = items.filter(({ advice, ground }) => advice === 'reason_needed' || lateReasons.includes(ground));
    if (!old.length) return [];
    const item = (each: (typeof old)[number]): OldItem => {
      const { date, what, amount } = entryOf(each, decimals, true);
      return { id: each.id, words: `${date}, ${what}: GST ${amount}`, tax: BigInt(each.tax.amount) };
    };
    return [{ end: period.end, ending: formatDay(period.end, 0), items: old.map(item) }];
  });
}

export function withReason(chosen: Chosen, end: string, ids: readonly string[], reason: string): Chosen {
  return { ...chosen, [end]: { ...chosen[end], ...Object.fromEntries(ids.map((id) => [id, reason])) } };
}

export function shared(chosen: Chosen, { end, items }: OldGroup): string | undefined {
  const [first, ...rest] = items.map(({ id }) => chosen[end]?.[id]);
  return rest.every((each) => each === first) ? first : undefined;
}

export function differ(chosen: Chosen, group: OldGroup): boolean {
  return shared(chosen, group) === undefined && group.items.some(({ id }) => chosen[group.end]?.[id] !== undefined);
}

export function itemByItem(asked: ReadonlySet<string>, chosen: Chosen, group: OldGroup): boolean {
  return asked.has(group.end) || differ(chosen, group);
}

export function withoutPeriod(chosen: Chosen, end: string): Chosen {
  return Object.fromEntries(Object.entries(chosen).filter(([each]) => each !== end));
}

export function lateChoices(chosen: Chosen): TaxLateChoice[] {
  return Object.entries(chosen).flatMap(([periodEnd, each]) => {
    const reasons = Object.fromEntries(Object.entries(each).filter(([, reason]) => reason !== none));
    return Object.keys(reasons).length ? [{ periodEnd, reasons }] : [];
  });
}

export function leftOutWords(groups: readonly OldGroup[], chosen: Chosen, decimals: number): string {
  const out = groups.flatMap(({ end, items }) => items.filter(({ id }) => chosen[end]?.[id] === none));
  if (!out.length) return '';
  const tax = out.reduce((sum, item) => sum + item.tax, 0n);
  return `Left out of this return: ${formatFigure(String(tax), decimals)} of GST from ${counted(out.length, 'item', 'items')}. Inland Revenue can tell you whether it can still be claimed.`;
}
