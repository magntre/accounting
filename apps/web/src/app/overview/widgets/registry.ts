export interface Widget {
  readonly id: 'what-waits' | 'in-the-bank' | 'profit';
  readonly title: string;
  readonly permission: string;
  readonly size: 'half' | 'full';
  readonly column: 1 | 2;
}

export const widgets: readonly Widget[] = [
  { id: 'what-waits', title: 'What waits', permission: 'overview.read', size: 'half', column: 1 },
  { id: 'in-the-bank', title: 'In the bank', permission: 'bank.read', size: 'half', column: 2 },
  { id: 'profit', title: 'Profit', permission: 'reports.read', size: 'full', column: 1 },
];

export const visibleWidgets = (allowed: (permission: string) => boolean) => widgets.filter((widget) => allowed(widget.permission));
