import type { Refused } from '../refusal.ts';

export type Asset = {
  building: boolean;
  available: string;
  cost: bigint;
  method: 'diminishing_value' | 'straight_line';
  rate: string;
  businessUse?: string;
  start: { claimBoost: boolean } | { at: string; taxValue: bigint; boostToDate: bigint };
  disposal?: { date: string; proceeds: bigint };
};

export type Sale = { taxValue: bigint; proceeds: bigint; recovered: bigint; gain: bigint; loss: bigint };

export type AssetYear = {
  opening: bigint;
  boost: bigint;
  depreciation: bigint;
  closing: bigint;
  boostToDate: bigint;
  sale?: Sale;
};

export type AssetRules = { year: (asset: Asset, yearEnd: string) => AssetYear | Refused };
