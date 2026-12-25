import type { TaxRules } from './tax.ts';

export type Country = { code: string; homeCurrencies: string[]; tax: TaxRules };
