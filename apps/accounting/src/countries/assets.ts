import type { Refused } from '../refusal.ts';

export type Asset = {
  building: boolean;
  available: string;
  cost: bigint;
  method: 'diminishing_value' | 'straight_line';
  rate: string;
  businessUse?: Readonly<Record<string, string>>;
  start: { claimBoost: boolean } | { at: string; taxValue: bigint; boostToDate: bigint; claimedToDate?: bigint };
  disposal?: { date: string; proceeds: bigint };
};

export type Sale = { taxValue: bigint; proceeds: bigint; recovered: bigint; gain: bigint; loss: bigint; unclaimedBoost?: bigint | 'unknown' };

export type AssetYear = {
  opening: bigint;
  boost: bigint;
  depreciation: bigint;
  closing: bigint;
  boostToDate: bigint;
  claimed: { boost: bigint; depreciation: bigint };
  claimedToDate: bigint;
  sale?: Sale;
};

export type AssetRules = { year: (asset: Asset, yearEnds: readonly string[]) => AssetYear | Refused };
