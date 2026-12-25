import type { ReportLines } from './report.ts';
import type { TaxRules } from './tax.ts';

export type Country = { code: string; homeCurrencies: string[]; balanceMonth: number; tax: TaxRules; reportLines: ReportLines; rateRanges: Record<string, string> };
