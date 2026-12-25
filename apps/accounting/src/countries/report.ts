export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export type ReportLine = {
  key: string;
  name: string;
  type: AccountType;
  box?: string;
  movementBox?: string;
  turnedKey?: string;
};

export type ReportLines = {
  lines: readonly ReportLine[];
  defaults: Record<AccountType, string>;
};
