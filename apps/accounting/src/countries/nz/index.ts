import type { Country } from '../country.ts';
import { checkSettings, periodOf } from './periods.ts';
import { lateAdvice, lateReasons, returnFigures } from './return.ts';
import { codes, paidInPart, split } from './tax.ts';

export const newZealand: Country = {
  code: 'NZ',
  homeCurrencies: ['NZD'],
  tax: { codes, checkSettings, split, paidInPart, periodOf, returnFigures, lateReasons, lateAdvice },
};
