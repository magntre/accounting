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
  { number: '9', label: 'Adjustments', codes: ['input_adjustment', 'bad_debt_recovered'], taxOnly: true },
  { number: '10', label: 'GST collected', working: 'Box 8 plus box 9.' },
  { number: '11', label: 'Purchases and expenses, GST included', codes: ['standard_purchase'] },
  { number: '12', label: 'GST on purchases', working: 'Box 11 × 3 ÷ 23.' },
  { number: '13', label: 'GST on imported goods and other credits', codes: ['import_tax', 'bad_debt'], taxOnly: true },
  { number: '14', label: 'GST credit', working: 'Box 12 plus box 13.' },
  { number: '15', label: 'GST to pay, or refund when below zero', working: 'Box 10 less box 14.' },
];

export const boxNineJournal = {
  code: 'input_adjustment',
  label: 'GST to give back (box 9)',
  how: "Type the GST itself in Credit, not a price with GST. The return shows this journal's reason beside it. Usual cases:",
  cases: [
    "Entertainment: the GST on the part income tax does not let you deduct. Date it the day you file that year's income tax return, or the day it is due if that is earlier.",
    'Private use: the GST on the private part of something you claimed it on.',
    'A debt you wrote off outside these books, claiming its GST back, and were paid later: the GST in what you received, on the day you received it.',
  ],
};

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
  bad_debt: 'GST claimed on a bad debt',
  bad_debt_recovered: 'GST on money recovered from a bad debt',
};
