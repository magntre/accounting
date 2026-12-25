import type { ReportLines } from './report.ts';
import type { TaxRules } from './tax.ts';

export type Country = { code: string; homeCurrencies: string[]; tax: TaxRules; reportLines: ReportLines; rateRanges: Record<string, string> };
