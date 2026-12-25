export const publicRoute = 'public';
export const useSession = 'session';
export const readAccounts = 'accounts.read';
export const importChart = 'accounts.import';
export const readOpening = 'opening.read';
export const bookOpening = 'opening.book';
export const readPostings = 'postings.read';
export const readBank = 'bank.read';
export const readCoding = 'bank.coding.read';
export const planCodings = 'bank.coding.plan';
export const saveCodings = 'bank.coding.save';
export const undoCodings = 'bank.coding.undo';
export const readTrialBalance = 'reports.trial_balance.read';
export const exportTrialBalance = 'reports.trial_balance.export';
export const readAccountLines = 'reports.account_lines.read';
export const exportAccountLines = 'reports.account_lines.export';
export const readReportLines = 'reports.lines.read';
export const changeReportLines = 'reports.lines.update';
export const readProfitAndLoss = 'reports.profit_and_loss.read';
export const exportProfitAndLoss = 'reports.profit_and_loss.export';
export const readBalanceSheet = 'reports.balance_sheet.read';
export const exportBalanceSheet = 'reports.balance_sheet.export';
export const readHeld = 'invoices.held.read';
export const releaseHeldInvoice = 'invoices.held.release';
export const dismissHeldInvoice = 'invoices.held.dismiss';
export const readRates = 'rates.read';
export const loadRates = 'rates.import';
export const readTaxReturns = 'tax.returns.read';

const owner = [
  useSession,
  readAccounts,
  importChart,
  readOpening,
  bookOpening,
  readPostings,
  readBank,
  readCoding,
  planCodings,
  saveCodings,
  undoCodings,
  readTrialBalance,
  exportTrialBalance,
  readAccountLines,
  exportAccountLines,
  readReportLines,
  changeReportLines,
  readProfitAndLoss,
  exportProfitAndLoss,
  readBalanceSheet,
  exportBalanceSheet,
  readHeld,
  releaseHeldInvoice,
  dismissHeldInvoice,
  readRates,
  loadRates,
  readTaxReturns,
] as const;

export type Permission = typeof publicRoute | (typeof owner)[number];

export const permissionKey = 'accounting:permission';

const roles: Record<string, readonly Permission[]> = { owner };

export function allowed(role: string, permission: unknown): boolean {
  return roles[role]?.includes(permission as Permission) ?? false;
}
