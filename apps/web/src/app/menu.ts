export interface Page {
  readonly path: string;
  readonly label: string;
  readonly permission: string;
}

export interface Section {
  readonly id: string;
  readonly label: string;
  readonly pages: readonly Page[];
}

const page = (section: string, id: string, label: string, permission = `${section}.read`): Page => ({
  path: `${section}/${id}`,
  label,
  permission,
});

export const menu: readonly Section[] = [
  { id: 'overview', label: 'Overview', pages: [page('overview', 'summary', 'Summary')] },
  {
    id: 'bank',
    label: 'Bank',
    pages: [page('bank', 'lines', 'Lines to code'), page('bank', 'accounts', 'Accounts'), page('bank', 'imports', 'Imports')],
  },
  {
    id: 'sales',
    label: 'Sales',
    pages: [page('sales', 'invoices', 'Invoices'), page('sales', 'contacts', 'Contacts'), page('sales', 'held', 'Held')],
  },
  {
    id: 'purchases',
    label: 'Purchases',
    pages: [page('purchases', 'bills', 'Bills'), page('purchases', 'suppliers', 'Suppliers')],
  },
  { id: 'tax', label: 'Tax', pages: [page('tax', 'return', 'GST return'), page('tax', 'periods', 'GST periods')] },
  {
    id: 'reports',
    label: 'Reports',
    pages: [
      page('reports', 'profit', 'Profit'),
      page('reports', 'balance-sheet', 'Balance sheet'),
      page('reports', 'trial-balance', 'Trial balance'),
      page('reports', 'owed-by-age', 'Owed by age'),
    ],
  },
  {
    id: 'payroll',
    label: 'Payroll',
    pages: [page('payroll', 'runs', 'Pay runs'), page('payroll', 'people', 'People'), page('payroll', 'leave', 'Leave')],
  },
  {
    id: 'settings',
    label: 'Settings',
    pages: [
      page('settings', 'chart', 'Chart of accounts'),
      page('settings', 'business', 'Business'),
      page('settings', 'users', 'Users', 'settings.users'),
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
