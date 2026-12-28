import type { AccountType, ReportLine, ReportLines, Section } from '../report.ts';

const directCosts = ['opening_stock', 'purchases', 'closing_stock'];

function sectionOf(type: AccountType, key: string): Section | undefined {
  if (type === 'income') return key === 'sales' ? 'sales' : 'other_income';
  if (type === 'expense') return directCosts.includes(key) ? 'direct_costs' : 'expenses';
}

type Row = [key: string, box: string, name: string, more?: Pick<ReportLine, 'movementBox' | 'turnedKey'>];

const rows: Record<AccountType, Row[]> = {
  income: [
    ['sales', '2', 'Sales and/or services'],
    ['interest_received', '7', 'Interest received'],
    ['dividends_received', '8', 'Dividends received'],
    ['rental_income', '9', 'Rental, lease and licence income'],
    ['other_income', '10', 'Other income'],
  ],
  expense: [
    ['opening_stock', '3', 'Opening stock'],
    ['purchases', '4', 'Purchases'],
    ['closing_stock', '5', 'Closing stock'],
    ['bad_debts', '12', 'Bad debts'],
    ['depreciation', '13', 'Accounting depreciation and amortisation'],
    ['insurance', '14', 'Insurance (exclude ACC levies)'],
    ['interest_expense', '15', 'Interest expense'],
    ['professional_fees', '16', 'Professional and consulting fees'],
    ['rates', '17', 'Rates'],
    ['rental_payments', '18', 'Rental, lease and licence payments'],
    ['repairs', '19', 'Repairs and maintenance'],
    ['research', '20', 'Research and development'],
    ['associated_remuneration', '21', "Associated persons' remuneration"],
    ['salaries', '22', 'Salaries and wages paid to employees'],
    ['contractors', '23', 'Contractor and sub-contractor payments'],
    ['other_expenses', '24', 'Other expenses'],
  ],
  asset: [
    ['receivables', '30', 'Accounts receivable (debtors)'],
    ['bank', '31', 'Cash and deposits', { turnedKey: 'current_loans' }],
    ['other_current_assets', '32', 'Other current assets'],
    ['tax_refundable', '32', 'Inland Revenue refund owing', { turnedKey: 'tax_payable' }],
    ['tax_unpaid_debit', '32', 'GST on unpaid bills and invoices, not claimed or owed yet', { turnedKey: 'tax_unpaid_credit' }],
    ['current_account_asset', '32', "Owners' current account (owed to the business)", {
      movementBox: '58',
      turnedKey: 'current_account_liability',
    }],
    ['vehicles', '33', 'Vehicles'],
    ['plant', '34', 'Plant and machinery'],
    ['furniture', '35', 'Furniture and fittings'],
    ['land', '36', 'Land'],
    ['buildings', '37', 'Buildings'],
    ['other_fixed_assets', '38', 'Other fixed assets'],
    ['intangibles', '39', 'Intangibles'],
    ['shares', '40', 'Shares/ownership interests'],
    ['term_deposits', '41', 'Term deposits'],
    ['other_non_current_assets', '42', 'Other non-current assets'],
  ],
  liability: [
    ['provisions', '44', 'Provisions'],
    ['payables', '45', 'Accounts payable (creditors)'],
    ['current_loans', '46', 'Current loans'],
    ['other_current_liabilities', '47', 'Other current liabilities'],
    ['tax_payable', '47', 'Inland Revenue (owed)', { turnedKey: 'tax_refundable' }],
    ['tax_unpaid_credit', '47', 'GST on unpaid bills and invoices, not claimed or owed yet', { turnedKey: 'tax_unpaid_debit' }],
    ['current_account_liability', '47', "Owners' current account (owed by the business)", {
      movementBox: '58',
      turnedKey: 'current_account_asset',
    }],
    ['non_current_liabilities', '49', 'Non-current liabilities'],
  ],
  equity: [
    ['equity', '51', "Owners' equity"],
    ['dividends_paid', '51', 'Dividends paid', { movementBox: '56' }],
    ['drawings', '51', 'Drawings', { movementBox: '57' }],
  ],
};

const hints: ReportLines['hints'] = [
  ['sales', /\bsales\b/i],
  ['interest_received', /interest/i],
  ['dividends_received', /dividend/i],
  ['rental_income', /\brent/i],
  ['opening_stock', /opening stock/i],
  ['purchases', /purchases|cost of (goods|sales)/i],
  ['closing_stock', /closing stock/i],
  ['bad_debts', /bad debt/i],
  ['depreciation', /depreciat|amorti[sz]/i],
  ['insurance', /insurance/i],
  ['interest_expense', /interest/i],
  ['professional_fees', /accounting|accountan|legal|consult|professional/i],
  ['rates', /\b(council|water) rates\b|^rates\b/i],
  ['rental_payments', /\b(rent|lease)\b/i],
  ['repairs', /repair|maintenance/i],
  ['research', /research/i],
  ['associated_remuneration', /shareholder.*(salar|wage|remuneration)/i],
  ['salaries', /salar|wages/i],
  ['contractors', /contractor/i],
  ['vehicles', /^(?!.*\b(building|barn|hangar|shed|factory)).*(vehicle|\b(cars?(?![ -]?park)|vans?|utes?|trucks?|(semi-)?trailers?|tractors?|boats?|yachts?|barges?|caravans?|aircraft|planes?|helicopters?|motor ?(bike|cycle)s?|quad bikes?|forklifts?)\b)/i],
  ['plant', /^(?!.*\b(shed|software)).*\b(plant|machinery|machines?|tools?|tool ?box(es)?)\b/i],
  ['furniture', /furniture|fittings?\b|\bchattels\b|\boffice equipment\b/i],
  ['land', /^(?!.*building).*\bland\b(?=$| improvements| at |\s*[:,(-])/i],
  ['buildings', /^(?!.*\b(land|equipment)\b).*(building|\bbarns?\b|\bfactor(y|ies)\b|\bhangars?\b)/i],
  ['intangibles', /goodwill|intangible|software/i],
  ['term_deposits', /term deposit/i],
  ['shares', /\bshares\b/i],
  ['provisions', /provision/i],
  ['current_loans', /overdraft|credit card/i],
  ['non_current_liabilities', /mortgage|term loan/i],
  ['dividends_paid', /dividend/i],
  ['drawings', /drawing/i],
  ['bank', /\b(bank|cheque|everyday|savings|cash)\b/i],
];

export const reportLines: ReportLines = {
  hints,
  lines: [
    ...Object.entries(rows).flatMap(([type, list]) =>
      list.map(([key, box, name, more]) => {
        const section = sectionOf(type as AccountType, key);
        return { key, box, name, type: type as AccountType, ...more, ...(section && { section }) };
      }),
    ),
    { key: 'income_tax', name: 'Income tax expense', type: 'expense', section: 'income_tax' },
  ],
  roleDefaults: {
    opening_balances: { equity: 'equity' },
    receivable: { asset: 'receivables' },
    payable: { liability: 'payables' },
    bank: { asset: 'bank', liability: 'current_loans' },
    transfers: { asset: 'bank', liability: 'current_loans' },
    tax: { asset: 'tax_refundable', liability: 'tax_payable' },
    tax_pending: { asset: 'tax_unpaid_debit', liability: 'tax_unpaid_credit' },
  },
  defaults: {
    asset: 'other_current_assets',
    liability: 'other_current_liabilities',
    equity: 'equity',
    income: 'sales',
    expense: 'other_expenses',
  },
};
