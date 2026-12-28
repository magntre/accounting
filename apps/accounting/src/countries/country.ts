import type { InvoiceRules } from './invoice.ts';
import type { ReportLines, YearEndForm } from './report.ts';
import type { StarterCharts } from './starter.ts';
import type { TaxRules } from './tax.ts';

export type Country = { code: string; homeCurrencies: string[]; balanceMonth: number; tax: TaxRules; reportLines: ReportLines; yearEnd: YearEndForm; rateRanges: Record<string, string>; invoices: InvoiceRules; starterCharts: StarterCharts };
