import type { Page, Section } from '../../../../libs/web/src/sections.ts';

export type { Page, Section };

const page = (section: string, id: string, label: string): Page => ({
  path: `${section}/${id}`,
  label,
  permission: `${section}.read`,
});

export const menu: readonly Section[] = [
  { id: 'overview', label: 'Overview', pages: [page('overview', 'summary', 'Summary')] },
  {
    id: 'bank',
    label: 'Bank',
    pages: [page('bank', 'lines', 'Lines to code'), page('bank', 'accounts', 'Bank accounts'), page('bank', 'imports', 'Bank files'), page('bank', 'waiting', 'Waiting for you')],
  },
  {
    id: 'sales',
    label: 'Sales',
    pages: [page('sales', 'invoices', 'Invoices'), page('sales', 'held', 'Held'), page('sales', 'contacts', 'Contacts')],
  },
  {
    id: 'purchases',
    label: 'Purchases',
    pages: [page('purchases', 'bills', 'Bills'), { path: 'purchases/pay-runs', label: 'Pay runs', permission: 'payroll.runs.read' }, page('purchases', 'contacts', 'Contacts')],
  },
  { id: 'tax', label: 'Tax', pages: [page('tax', 'return', 'GST return'), { path: 'tax/account', label: 'GST account check', permission: 'tax.returns.read' }] },
  {
    id: 'reports',
    label: 'Reports',
    pages: [
      page('reports', 'profit', 'Profit and loss'),
      page('reports', 'balance-sheet', 'Balance sheet'),
      page('reports', 'trial-balance', 'Trial balance'),
      page('reports', 'owed-by-age', 'Owed by age'),
      { path: 'reports/cash-months', label: 'Cash in and out', permission: 'reports.cash_months.read' },
      { path: 'reports/sales-and-spending', label: 'Sales and spending', permission: 'reports.party_totals.read' },
      { path: 'reports/bank-reconciliation', label: 'Bank reconciliation', permission: 'reports.bank_reconciliation.read' },
      { path: 'reports/year-end', label: 'Year-end figures', permission: 'reports.year_end.read' },
      { path: 'reports/currency-position', label: 'Currency position', permission: 'reports.fx_position.read' },
      { path: 'reports/compare', label: 'Compare with old system', permission: 'reports.compare.read' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    pages: [
      { path: 'settings/business', label: 'Your business', permission: 'books.name.update' },
      page('settings', 'chart', 'Chart of accounts'),
      { path: 'settings/report-lines', label: 'Report lines', permission: 'reports.lines.read' },
      page('settings', 'opening', 'Opening balances'),
      { path: 'settings/unpaid', label: 'Unpaid invoices and bills', permission: 'opening.items.add' },
      { path: 'settings/assets', label: 'Fixed assets', permission: 'assets.read' },
      { path: 'settings/invoices', label: 'Your invoices', permission: 'sales.invoices.settings.read' },
      { path: 'settings/gst', label: 'GST', permission: 'tax.registration.read' },
      { path: 'settings/payroll', label: 'Payroll accounts', permission: 'payroll.accounts.read' },
      { path: 'settings/journals', label: 'Journals', permission: 'journals.read' },
      { path: 'settings/close', label: 'Close the books', permission: 'books.closes.read' },
      { path: 'settings/rates', label: 'Exchange rates', permission: 'rates.read' },
      { path: 'settings/gateways', label: 'Payment gateways', permission: 'gateways.read' },
      page('settings', 'assistants', 'Assistants'),
    ],
  },
];

export type Allowed = (permission: string) => boolean;

export function visibleMenu(allowed: Allowed, sections: readonly Section[] = menu): Section[] {
  return sections
    .map((section) => ({ ...section, pages: section.pages.filter((entry) => allowed(entry.permission)) }))
    .filter((section) => section.pages.length > 0);
}

export function sectionAt(url: string, sections: readonly Section[] = menu): Section | undefined {
  const [first] = url.replace(/^\//, '').split(/[/?#]/);
  return sections.find((section) => section.id === first);
}

export function listedAt(url: string): string | undefined {
  const [path, query] = url.replace(/^\//, '').split(/[?#]/);
  if (path === 'overview/refused') return 'overview/summary';
  const listed = /^(sales\/invoices|purchases\/(?:bills|pay-runs)|settings\/journals|(?:sales|purchases)\/contacts)\/./.exec(path!)?.[1];
  if (listed) return listed;
  if (path === 'reports/customer-statement') return 'reports/owed-by-age';
  if (path !== 'reports/account-lines') return path;
  const asked = new URLSearchParams(query);
  const back = asked.get('back');
  if (back === 'balance-sheet' || back === 'compare' || back === 'owed-by-age' || back === 'year-end' || back === 'bank-reconciliation' || back === 'cash-months') return `reports/${back}`;
  return asked.get('since') ? 'reports/profit' : 'reports/trial-balance';
}
