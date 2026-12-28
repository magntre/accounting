import type { UsualTaxes } from '../country.ts';

const wages = { tax: 'outside', paidOnly: true } as const;

export const usualTaxes: UsualTaxes = {
  salaries: { ...wages, of: 'wages and salaries' },
  associated_remuneration: { ...wages, of: 'pay to shareholders and associated people' },
  drawings: { tax: 'outside', of: 'drawings' },
  income_tax: { tax: 'outside', of: 'income tax' },
  tax_payable: { tax: 'outside', of: 'money to or from Inland Revenue' },
  interest_expense: { tax: 'exempt', of: 'interest paid' },
  interest_received: { tax: 'exempt', of: 'interest received' },
  dividends_received: { tax: 'exempt', of: 'dividends received' },
  dividends_paid: { tax: 'exempt', of: 'dividends paid' },
};
