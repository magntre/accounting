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

export type SplitRefusal = 'not-registered' | 'not-built' | 'unknown-tax-code' | 'tax-reason';
export type TaxCode = {
  code: string;
  direction: 'sale' | 'purchase' | 'none';
  reasons: readonly string[];
  taxed: boolean;
};

export type TaxAmounts = { currency: string; net: bigint; tax: bigint; gross: bigint };

export type TaxLine = { code: string; reason?: string; gross: Money; documentGross: Money; atHome?: { gross: Money; documentGross: Money }; date: Day };

export type PaidLine = { currency: string; gross: bigint; tax: bigint; dueGross: bigint; dueTax: bigint };

export type Period = { start: Day; end: Day; due: Day };

export type Due = { code: string; date: Day; documentDate?: Day; belongs?: Day; currency: string; tax: bigint; gross: bigint };

export type ReturnFigures = {
  currency: string;
  boxes: Record<string, bigint>;
  toPay: bigint;
  rounding: bigint;
  warnings: { code: string; message: string }[];
};

export type ReturnBoxes = { all: readonly string[]; required: readonly string[]; blank: readonly string[] };

export type EarlierReturn = { currency: string; toPay: bigint; outputTax: bigint; carried: bigint };

export type LateAdvice<T> = { due: T; advice: 'include' | 'amend' | 'reason_needed'; ground: string };

export type TaxRules = {
  labels: Readonly<Record<string, string>>;
  codes(settings: TaxSettings): readonly TaxCode[];
  checkSettings(next: TaxSettings, change?: { from: TaxSettings; startsOn: Day }): Refused | undefined;
  documentTaxDue(basis: TaxSettings['basis'], kind: 'bill' | 'invoice'): 'issued' | 'paid';
  split(line: TaxLine, settings: TaxSettings): TaxAmounts | Refused<SplitRefusal>;
  paidInPart(lines: readonly PaidLine[], paidToDate: Money): TaxAmounts[] | Refused;
  refundedInPart(lines: readonly PaidLine[], paidToDate: Money): TaxAmounts[] | Refused;
  periodOf(day: Day, settings: TaxSettings, since: Day, until?: Day): Period | Refused;
  returnFigures(dues: readonly Due[], before?: ReturnFigures): ReturnFigures | Refused;
  returnBoxes: ReturnBoxes;
  lateReasons: readonly string[];
  lateAdvice<T extends Due>(
    dues: readonly T[],
    original: EarlierReturn | undefined,
    current: Period,
    reasonFor?: (due: T) => string | undefined,
  ): LateAdvice<T>[] | Refused;
};
