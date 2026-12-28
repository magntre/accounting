export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export type ReportLine = {
  key: string;
  name: string;
  type: AccountType;
  box?: string;
  movementBox?: string;
  turnedKey?: string;
  section?: Section;
};

export type Section = 'sales' | 'direct_costs' | 'other_income' | 'expenses' | 'income_tax';

export type FormBox = { box: string; name?: string; sum?: readonly string[]; section?: 'equity'; turned?: boolean; unfilled?: boolean; typed?: 'signed' | 'positive'; needs?: string };

export type YearEndForm = {
  name: string;
  edition: string;
  boxes: readonly FormBox[];
  additions: { box: string; of: readonly string[] };
  paid: readonly string[];
  depreciation: string;
  wearing: readonly string[];
  owners: string;
  exceptional: { box: string; from: readonly string[]; costs: readonly string[] };
  checks: { profit: string; assets: string; liabilities: string; equity: string };
};

export type ReportLines = {
  lines: readonly ReportLine[];
  defaults: Record<AccountType, string>;
  roleDefaults: Record<string, Partial<Record<AccountType, string>>>;
  hints: readonly (readonly [key: string, name: RegExp])[];
};
