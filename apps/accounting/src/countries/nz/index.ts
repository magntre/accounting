import type { Country } from '../country.ts';
import { creditMustShow, invoiceMustShow } from './invoice.ts';
import { ir10 } from './ir10.ts';
import { checkSettings, periodOf } from './periods.ts';
import { reportLines } from './report-lines.ts';
import { lateAdvice, lateReasons, returnBoxes, returnFigures } from './return.ts';
import { starterCharts } from './starter-chart.ts';
import { codes, documentTaxDue, labels, paidInPart, refundedInPart, split } from './tax.ts';

export const newZealand: Country = {
  code: 'NZ',
  homeCurrencies: ['NZD'],
  balanceMonth: 3,
  rateRanges: { USD: '1-3', EUR: '1.2-3' },
  invoices: { invoiceMustShow, creditMustShow },
  reportLines,
  starterCharts,
  yearEnd: ir10,
  tax: { labels, codes, checkSettings, documentTaxDue, split, paidInPart, refundedInPart, periodOf, returnFigures, returnBoxes, lateReasons, lateAdvice },
};
