import type { ItemSide, Money } from '../../../../libs/api/src/routes.ts';
import type { Planned } from './open-items.ts';

export function compared({ totals, opening, currency: home }: Pick<Planned, 'totals' | 'opening' | 'currency'>): ItemSide[] {
  const money = (amount: bigint, currency: string): Money => ({ amount: String(amount), currency });
  const beside = (file: bigint, books: bigint, currency: string) => ({
    file: money(file, currency),
    opening: money(books, currency),
    difference: money(file - books, currency),
  });
  const sides = ['receivable', 'payable'] as const;
  const atHome = sides.map((side) => ({ side, ...beside(totals[side], opening[side], home) }));
  const currencies = [...new Set([...totals.foreign, ...opening.foreign].map(({ currency }) => currency))].sort();
  const abroad = currencies.flatMap((currency) => {
    const [file, books] = [totals, opening].map(({ foreign }) => foreign.find((total) => total.currency === currency));
    return sides.flatMap((side) => {
      const amounts = [file?.[side] ?? 0n, books?.[side] ?? 0n] as const;
      const carried = [file?.[`${side}Home`] ?? 0n, books?.[`${side}Home`] ?? 0n] as const;
      if (![...amounts, ...carried].some(Boolean)) return [];
      return [{ side, ...beside(...amounts, currency), atHome: beside(...carried, home) }];
    });
  });
  return [...atHome, ...abroad];
}
