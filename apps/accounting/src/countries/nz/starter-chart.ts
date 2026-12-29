import type { AccountRole } from '../../../../../libs/api/src/account-roles.ts';
import type { AccountType } from '../report.ts';
import type { StarterAccount, StarterCharts } from '../starter.ts';

type Kind = keyof StarterCharts;
type Use = string | Pick<StarterAccount, 'role' | 'reportLine'>;
type Row = [code: string, name: string, type: AccountType, use: Use, only?: Kind];

const role = (held: AccountRole, reportLine: string | null = null) => ({ role: held, reportLine });

const rows: Row[] = [
  ['1000', 'Business bank account', 'asset', 'bank'],
  ['1010', 'Business savings account', 'asset', 'bank'],
  ['1100', 'Money customers owe you', 'asset', role('receivable')],
  ['1200', 'Stock on hand', 'asset', 'other_current_assets'],
  ['1300', 'Money moving between your accounts', 'asset', role('transfers')],
  ['1310', 'Money moving between currencies', 'asset', role('fx_clearing', 'other_current_assets')],
  ['1500', 'Vehicles', 'asset', 'vehicles'],
  ['1510', 'Vehicles: depreciation so far', 'asset', 'vehicles'],
  ['1520', 'Tools, machines and computers', 'asset', 'plant'],
  ['1530', 'Tools, machines and computers: depreciation so far', 'asset', 'plant'],

  ['2000', 'Business credit card', 'liability', 'current_loans'],
  ['2100', 'Money you owe suppliers', 'liability', role('payable')],
  ['2200', 'GST', 'liability', role('tax')],
  ['2210', 'GST on unpaid invoices and bills', 'liability', role('tax_pending')],
  ['2220', 'Money held for customers', 'liability', role('money_held', 'other_current_liabilities')],
  ['2300', 'Wage deductions to pay to Inland Revenue', 'liability', 'other_current_liabilities'],
  ['2310', 'Pay owed to staff', 'liability', 'other_current_liabilities'],
  ['2400', 'Income tax paid to Inland Revenue', 'liability', 'tax_payable', 'company'],
  ['2500', 'Loans to repay within a year', 'liability', 'current_loans'],
  ['2600', 'Loans to repay over more than a year', 'liability', 'non_current_liabilities'],

  ['3000', 'Money you put into the business', 'equity', 'equity', 'sole'],
  ['3010', 'Money you took out or spent on yourself', 'equity', 'drawings', 'sole'],
  ['3020', 'Your income tax paid to Inland Revenue', 'equity', 'drawings', 'sole'],
  ['3000', 'Share capital', 'equity', 'equity', 'company'],
  ['3010', 'Profit kept from earlier years', 'equity', 'equity', 'company'],
  ['3020', 'Dividends paid', 'equity', 'dividends_paid', 'company'],
  ['2700', 'Money between the company and its shareholders', 'liability', 'current_account_liability', 'company'],

  ['4000', 'Sales', 'income', 'sales'],
  ['4100', 'Interest received', 'income', 'interest_received'],
  ['4200', 'Other income', 'income', 'other_income'],

  ['5000', 'Goods, ingredients and materials', 'expense', 'purchases'],
  ['5010', 'Freight, courier and postage', 'expense', 'other_expenses'],
  ['5020', 'Subcontractors and freelancers', 'expense', 'contractors'],
  ['5100', 'Wages and salaries', 'expense', 'salaries'],
  ['5110', 'Shareholder salaries', 'expense', 'associated_remuneration', 'company'],
  ['5120', 'Employer KiwiSaver', 'expense', 'other_expenses'],
  ['5130', 'ACC levies', 'expense', 'other_expenses'],
  ['5140', 'Other staff costs', 'expense', 'other_expenses'],
  ['5200', 'Rent, hire and leases', 'expense', 'rental_payments'],
  ['5220', 'Council and water rates', 'expense', 'rates'],
  ['5230', 'Power, gas and water', 'expense', 'other_expenses'],
  ['5250', 'Home office costs', 'expense', 'other_expenses', 'sole'],
  ['5300', 'Phone and internet', 'expense', 'other_expenses'],
  ['5310', 'Software and online services', 'expense', 'other_expenses'],
  ['5320', 'Office supplies', 'expense', 'other_expenses'],
  ['5330', 'Small tools and equipment', 'expense', 'other_expenses'],
  ['5340', 'Repairs and maintenance, vehicles too', 'expense', 'repairs'],
  ['5350', 'Work clothing and safety gear', 'expense', 'other_expenses'],
  ['5400', 'Vehicle fuel, registration and parking', 'expense', 'other_expenses'],
  ['5410', 'Travel and accommodation', 'expense', 'other_expenses'],
  ['5420', 'Meals and entertainment, half claimable', 'expense', 'other_expenses'],
  ['5500', 'Advertising and marketing', 'expense', 'other_expenses'],
  ['5510', 'Training and courses', 'expense', 'other_expenses'],
  ['5520', 'Memberships, licences and subscriptions', 'expense', 'other_expenses'],
  ['5600', 'Accounting and legal fees', 'expense', 'professional_fees'],
  ['5610', 'Insurance', 'expense', 'insurance'],
  ['5620', 'Bank and card fees', 'expense', 'other_expenses'],
  ['5630', 'Interest on loans and cards', 'expense', 'interest_expense'],
  ['5640', 'Exchange gains and losses', 'expense', role('fx_result', 'other_expenses')],
  ['5650', 'GST rounding', 'expense', role('tax_rounding', 'other_expenses')],
  ['5700', 'Depreciation', 'expense', 'depreciation'],
  ['5710', 'Money customers will never pay', 'expense', 'bad_debts'],
  ['5730', 'Fines and other costs not claimable', 'expense', 'other_expenses'],
  ['5800', 'Other costs', 'expense', 'other_expenses'],
  ['5900', 'Income tax on the year\'s profit', 'expense', 'income_tax', 'company'],
];

const account = ([code, name, type, use]: Row): StarterAccount => ({
  code,
  name,
  type,
  ...(typeof use === 'string' ? { role: null, reportLine: use } : use),
});

const chart = (kind: Kind) =>
  rows
    .filter(([, , , , only]) => !only || only === kind)
    .map(account)
    .sort((a, b) => a.code.localeCompare(b.code));

export const starterCharts: StarterCharts = { sole: chart('sole'), company: chart('company') };
