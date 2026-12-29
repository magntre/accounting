import type { AssetRules } from './assets.ts';
import type { InvoiceRules } from './invoice.ts';
import type { ReportLines, YearEndForm } from './report.ts';
import type { StarterCharts } from './starter.ts';
import type { TaxRules } from './tax.ts';

export type UsualTaxes = Readonly<Record<string, { tax: string; of: string; paidOnly?: true }>>;
export type Country = { code: string; homeCurrencies: string[]; balanceMonth: number; tax: TaxRules; reportLines: ReportLines; usualTaxes: UsualTaxes; yearEnd: YearEndForm; balanceDateWords: { approved: string; ask: string; joined: string }; rateRanges: Record<string, string>; invoices: InvoiceRules; starterCharts: StarterCharts; assets: AssetRules };
