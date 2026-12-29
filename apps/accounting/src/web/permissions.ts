import { shownPermissions } from '../../../../libs/api/src/routes.ts';

export const publicRoute = 'public';
export const useSession = 'session';
export const readMenu = 'menu.read';
export const readSummaryLayout = 'summary.layout.read';
export const writeSummaryLayout = 'summary.layout.write';
export const readAuthenticator = 'authenticator.read';
export const startAuthenticator = 'authenticator.enrol';
export const confirmAuthenticator = 'authenticator.confirm';
export const dismissRefusedCodes = 'authenticator.dismiss';
export const allowAssistants = 'assistants.allow';
export const readAssistants = 'assistants.read';
export const withdrawAssistants = 'assistants.withdraw';
export const unlockJournals = 'journals.unlock';
export const lockJournals = 'journals.lock';
export const readAccounts = 'accounts.read';
export const importChart = 'accounts.import';
export const changeAccountRoles = 'accounts.roles.update';
export const readOpening = 'opening.read';
export const bookOpening = 'opening.book';
export const addOpeningItems = 'opening.items.add';
export const readOpeningItems = 'opening.items.read';
export const removeOpeningItems = 'opening.items.remove';
export const readPostings = 'postings.read';
export const readBank = 'bank.read';
export const addBankAccounts = 'bank.accounts.add';
export const changeBankAccounts = 'bank.accounts.change';
export const removeBankFiles = 'bank.file.remove';
export const excludeBankLines = 'bank.lines.exclude';
export const readCoding = 'bank.coding.read';
export const planCodings = 'bank.coding.plan';
export const prepareCodings = 'bank.coding.prepare';
export const saveCodings = 'bank.coding.save';
export const undoCodings = 'bank.coding.undo';
export const readHeldLines = 'bank.held.read';
export const decideHeldLines = 'bank.held.decide';
export const importBankFile = 'bank.file.import';
export const readFiles = 'files.read';
export const addLineFiles = 'bank.lines.files.add';
export const removeLineFiles = 'bank.lines.files.remove';
export const addDocumentFiles = 'documents.files.add';
export const removeDocumentFiles = 'documents.files.remove';
export const readTrialBalance = 'reports.trial_balance.read';
export const exportTrialBalance = 'reports.trial_balance.export';
export const readAccountLines = 'reports.account_lines.read';
export const exportAccountLines = 'reports.account_lines.export';
export const exportGeneralLedger = 'reports.general_ledger.export';
export const readSales = 'sales.read';
export const writeSalesDrafts = 'sales.drafts.write';
export const approveSalesDrafts = 'sales.drafts.approve';
export const readInvoiceSettings = 'sales.invoices.settings.read';
export const changeInvoiceSettings = 'sales.invoices.settings.update';
export const renameBooks = 'books.name.update';
export const changeBalanceDate = 'books.balance_date.update';
export const readPurchases = 'purchases.read';
export const writeDrafts = 'purchases.drafts.write';
export const approveDrafts = 'purchases.drafts.approve';
export const voidBills = 'purchases.bills.void';
export const voidInvoices = 'sales.invoices.void';
export const payBills = 'purchases.bills.pay';
export const writeCredits = 'sales.credits.write';
export const writeBillCredits = 'purchases.credits.write';
export const readContacts = 'contacts.read';
export const writeContacts = 'contacts.write';
export const readOwed = 'reports.owed.read';
export const exportOwed = 'reports.owed.export';
export const readOwedSummary = 'reports.owed.summary.read';
export const readPartyTotals = 'reports.party_totals.read';
export const exportPartyTotals = 'reports.party_totals.export';
export const readCashMonths = 'reports.cash_months.read';
export const exportCashMonths = 'reports.cash_months.export';
export const readBankReconciliation = 'reports.bank_reconciliation.read';
export const exportBankReconciliation = 'reports.bank_reconciliation.export';
export const recordBankReconciliation = 'reports.bank_reconciliation.record';
export const readComparison = 'reports.compare.read';
export const saveCompareMatching = 'reports.compare.matching.save';
export const runComparison = 'reports.compare.run';
export const readReportLines = 'reports.lines.read';
export const changeReportLines = 'reports.lines.update';
export const readProfitAndLoss = 'reports.profit_and_loss.read';
export const exportProfitAndLoss = 'reports.profit_and_loss.export';
export const readBalanceSheet = 'reports.balance_sheet.read';
export const exportBalanceSheet = 'reports.balance_sheet.export';
export const readYearEnd = 'reports.year_end.read';
export const exportYearEnd = 'reports.year_end.export';
export const changeYearEnd = 'reports.year_end.update';
export const finaliseYearEnd = 'reports.year_end.finalise';
export const readAssets = 'assets.read';
export const changeAssets = 'assets.update';
export const readFxPosition = 'reports.fx_position.read';
export const exportFxPosition = 'reports.fx_position.export';
export const readHeld = 'invoices.held.read';
export const releaseHeldInvoice = 'invoices.held.release';
export const dismissHeldInvoice = 'invoices.held.dismiss';
export const readGateways = 'gateways.read';
export const changeGateways = 'gateways.update';
export const readRates = 'rates.read';
export const loadRates = 'rates.import';
export const readTaxReturns = 'tax.returns.read';
export const exportTaxReturns = 'tax.returns.export';
export const recordSupply = 'bills.supply_info.record';
export const writeOffBillTax = 'bills.tax.write_off';
export const fileTaxReturns = 'tax.returns.file';
export const readPayrollAccounts = 'payroll.accounts.read';
export const changePayrollAccounts = 'payroll.accounts.update';
export const readPayrollRuns = 'payroll.runs.read';
export const bookPayRuns = 'payroll.runs.book';
export const readCloses = 'books.closes.read';
export const closeTheBooks = 'books.close';
export const markRefusedDealt = 'postings.refused.dealt';
export const readPostedJournals = 'journals.read';
export const bookJournals = 'journals.book';
export const undoJournals = 'journals.undo';

export const readTaxRegistration = 'tax.registration.read';
export const recordTaxRegistration = 'tax.registration.record';
export const declineTaxRegistration = 'tax.registration.decline';

const owner = [
  useSession,
  readMenu,
  readSummaryLayout,
  writeSummaryLayout,
  readAuthenticator,
  startAuthenticator,
  confirmAuthenticator,
  dismissRefusedCodes,
  allowAssistants,
  readAssistants,
  withdrawAssistants,
  unlockJournals,
  lockJournals,
  readAccounts,
  importChart,
  changeAccountRoles,
  readOpening,
  bookOpening,
  addOpeningItems,
  readOpeningItems,
  removeOpeningItems,
  readTaxRegistration,
  recordTaxRegistration,
  declineTaxRegistration,
  readPostings,
  markRefusedDealt,
  readBank,
  addBankAccounts,
  changeBankAccounts,
  removeBankFiles,
  excludeBankLines,
  readCoding,
  planCodings,
  prepareCodings,
  saveCodings,
  undoCodings,
  readHeldLines,
  decideHeldLines,
  importBankFile,
  readFiles,
  addLineFiles,
  removeLineFiles,
  addDocumentFiles,
  removeDocumentFiles,
  readTrialBalance,
  exportTrialBalance,
  readAccountLines,
  exportAccountLines,
  exportGeneralLedger,
  readSales,
  writeSalesDrafts,
  readInvoiceSettings,
  changeInvoiceSettings,
  renameBooks,
  changeBalanceDate,
  approveSalesDrafts,
  readPurchases,
  writeDrafts,
  approveDrafts,
  voidBills,
  voidInvoices,
  payBills,
  writeCredits,
  writeBillCredits,
  readContacts,
  writeContacts,
  readOwed,
  exportOwed,
  readOwedSummary,
  readPartyTotals,
  exportPartyTotals,
  readCashMonths,
  exportCashMonths,
  readBankReconciliation,
  exportBankReconciliation,
  recordBankReconciliation,
  readComparison,
  saveCompareMatching,
  runComparison,
  readReportLines,
  changeReportLines,
  readProfitAndLoss,
  exportProfitAndLoss,
  readBalanceSheet,
  exportBalanceSheet,
  readYearEnd,
  exportYearEnd,
  changeYearEnd,
  finaliseYearEnd,
  readAssets,
  changeAssets,
  readFxPosition,
  exportFxPosition,
  readHeld,
  releaseHeldInvoice,
  dismissHeldInvoice,
  readGateways,
  changeGateways,
  readRates,
  loadRates,
  readTaxReturns,
  exportTaxReturns,
  recordSupply,
  writeOffBillTax,
  fileTaxReturns,
  readPayrollAccounts,
  changePayrollAccounts,
  readPayrollRuns,
  bookPayRuns,
  readPostedJournals,
  bookJournals,
  undoJournals,
  readCloses,
  closeTheBooks,
] as const;

shownPermissions satisfies readonly (typeof owner)[number][];

export type Permission = typeof publicRoute | (typeof owner)[number];

export const permissionKey = 'accounting:permission';

export const needsUnlock: readonly Permission[] = [bookJournals, undoJournals];

const roles: Record<string, readonly Permission[]> = { owner };

export function allowed(role: string, permission: unknown): boolean {
  return roles[role]?.includes(permission as Permission) ?? false;
}
