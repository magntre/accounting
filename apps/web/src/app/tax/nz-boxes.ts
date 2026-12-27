export type Box = {
  readonly number: string;
  readonly label: string;
  readonly codes?: readonly string[];
  readonly taxOnly?: true;
  readonly working?: string;
};

export const boxes: readonly Box[] = [
  { number: '5', label: 'Sales and income, GST included', codes: ['standard_sale', 'zero_sale'] },
  { number: '6', label: 'Zero-rated sales in box 5', codes: ['zero_sale'] },
  { number: '7', label: 'Sales with GST', codes: ['standard_sale'] },
  { number: '8', label: 'GST on sales', working: 'Box 7 × 3 ÷ 23.' },
  { number: '9', label: 'Adjustments', codes: ['input_adjustment'], taxOnly: true },
  { number: '10', label: 'GST collected', working: 'Box 8 plus box 9.' },
  { number: '11', label: 'Purchases and expenses, GST included', codes: ['standard_purchase'] },
  { number: '12', label: 'GST on purchases', working: 'Box 11 × 3 ÷ 23.' },
  { number: '13', label: 'GST on imported goods and other credits', codes: ['import_tax'], taxOnly: true },
  { number: '14', label: 'GST credit', working: 'Box 12 plus box 13.' },
  { number: '15', label: 'GST to pay, or refund when below zero', working: 'Box 10 less box 14.' },
];

export const nilCodes: readonly string[] = ['zero_sale', 'zero_purchase', 'exempt', 'outside'];

export const codeLabels: Record<string, string> = {
  standard_sale: 'Sale with GST',
  standard_purchase: 'Purchase with GST',
  zero_sale: 'Zero-rated sale',
  zero_purchase: 'Zero-rated purchase',
  exempt: 'Exempt',
  outside: 'Outside GST',
  import_tax: 'GST on imported goods',
  input_adjustment: 'GST given back by an adjustment',
};
