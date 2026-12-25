import type { Money } from '../money.ts';
import type { Refused } from '../refusal.ts';

export type Day = string;

export type TaxSettings = {
  registered: boolean;
  basis: 'payments' | 'invoice' | 'hybrid';
  filingMonths: number;
  cycleEndMonth: number;
  balanceMonth: number;
  rounding: 'per_line' | 'per_total';
};

export type TaxCode = {
  code: string;
  direction: 'sale' | 'purchase' | 'none';
  reasons: readonly string[];
};

export type TaxAmounts = { currency: string; net: bigint; tax: bigint; gross: bigint };

export type TaxLine = { code: string; reason?: string; gross: Money; documentGross: Money; date: Day };

export type PaidLine = { currency: string; gross: bigint; tax: bigint; dueGross: bigint; dueTax: bigint };

export type Period = { start: Day; end: Day; due: Day };

export type TaxRules = {
  codes(settings: TaxSettings): readonly TaxCode[];
  checkSettings(next: TaxSettings, change?: { from: TaxSettings; startsOn: Day }): Refused | undefined;
  split(line: TaxLine, settings: TaxSettings): TaxAmounts | Refused;
  paidInPart(lines: readonly PaidLine[], paidToDate: Money): TaxAmounts[] | Refused;
  periodOf(day: Day, settings: TaxSettings, registeredOn: Day): Period | Refused;
};
