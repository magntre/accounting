import { refused } from '../../refusal.ts';
import type { CreditParticular, InvoiceParticular, InvoiceRules } from '../invoice.ts';

const taxNumberOver = 200_00n;
const buyerOver = 1_000_00n;

const always: readonly InvoiceParticular[] = ['seller_name', 'date', 'supplied', 'amount'];
const corrected: readonly CreditParticular[] = ['seller_name', 'date', 'corrects', 'correction'];

export const invoiceMustShow: InvoiceRules['invoiceMustShow'] = ({ minor, currency }, registered) => {
  if (currency !== 'NZD') return refused({ code: 'not-built', message: `an invoice in ${currency} is not built yet` });
  if (!registered) return always;
  return [
    ...always,
    ...(minor > taxNumberOver ? (['seller_tax_number', 'tax_shown'] as const) : []),
    ...(minor > buyerOver ? (['buyer_name', 'buyer_contact'] as const) : []),
  ];
};

export const creditMustShow: InvoiceRules['creditMustShow'] = (registered) =>
  registered ? [...corrected, 'seller_tax_number', 'tax_change'] : corrected;
