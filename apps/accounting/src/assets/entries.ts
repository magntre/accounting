import type { AssetYear } from '../countries/assets.ts';

export const purposes = ['depreciation', 'boost', 'private', 'recovered', 'loss', 'gain'] as const;
export type Purpose = (typeof purposes)[number];
export type Entries = Record<Purpose | 'asset' | 'accumulated', bigint>;
export type Booked = { asset: string; accumulated?: string; entries: Entries };
export type Line = { account: string; side: 'debit' | 'credit'; amount: bigint };

export function entriesOf(cost: bigint, { depreciation, boost, claimed, sale }: AssetYear): Entries {
  const others = {
    depreciation: claimed.depreciation,
    boost: claimed.boost,
    recovered: -(sale?.recovered ?? 0n),
    loss: sale?.loss ?? 0n,
    gain: -(sale?.gain ?? 0n),
    asset: sale ? sale.proceeds - cost : 0n,
    accumulated: (sale ? cost - sale.taxValue : 0n) - depreciation - boost,
  };
  return { ...others, private: -Object.values(others).reduce((sum, amount) => sum + amount, 0n) };
}

export function journalLines(booked: readonly Booked[], chosen: Partial<Record<Purpose, string>>): { lines: Line[] } | { missing: Purpose[] } {
  const missing = purposes.filter((purpose) => chosen[purpose] === undefined && booked.some(({ entries }) => entries[purpose] !== 0n));
  if (missing.length) return { missing };
  const sums = new Map<string, bigint>();
  const add = (account: string, amount: bigint) => {
    if (amount !== 0n) sums.set(account, (sums.get(account) ?? 0n) + amount);
  };
  for (const purpose of purposes) for (const { entries } of booked) add(chosen[purpose]!, entries[purpose]);
  for (const { asset, accumulated, entries } of booked) {
    add(accumulated ?? asset, entries.accumulated);
    add(asset, entries.asset);
  }
  const lines = [...sums]
    .filter(([, amount]) => amount !== 0n)
    .map(([account, amount]): Line => (amount > 0n ? { account, side: 'debit', amount } : { account, side: 'credit', amount: -amount }));
  return { lines };
}
