export interface Widget {
  readonly id: 'what-waits' | 'in-the-bank' | 'profit';
  readonly title: string;
  readonly permission: string;
  readonly size: 'half' | 'full';
}

export const widgets: readonly Widget[] = [
  { id: 'what-waits', title: 'What waits', permission: 'overview.read', size: 'half' },
  { id: 'in-the-bank', title: 'In the bank', permission: 'bank.read', size: 'half' },
  { id: 'profit', title: 'Profit', permission: 'reports.read', size: 'full' },
];

export const visibleWidgets = (allowed: (permission: string) => boolean) => widgets.filter((widget) => allowed(widget.permission));
