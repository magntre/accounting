import type { Money } from '../money.ts';
import type { Refused } from '../refusal.ts';

export type InvoiceParticular =
  | 'seller_name'
  | 'date'
  | 'supplied'
  | 'amount'
  | 'seller_tax_number'
  | 'tax_shown'
  | 'buyer_name'
  | 'buyer_contact';

export type CreditParticular = 'seller_name' | 'date' | 'corrects' | 'correction' | 'seller_tax_number' | 'tax_change';

export type InvoiceRules = {
  invoiceMustShow(totalWithTax: Money, registered: boolean): readonly InvoiceParticular[] | Refused<'not-built'>;
  creditMustShow(registered: boolean): readonly CreditParticular[];
};
