import type { AmountColumns, DateFormat } from './bank-text.ts';
import type { AccountRole } from './account-roles.ts';
import { signInRoutes } from '../../web/src/routes.ts';

export type { Providers, SignInStart } from '../../web/src/routes.ts';

export const routes = {
  ...signInRoutes,
  authenticator: 'api/session/authenticator',
  authenticatorEnrol: 'api/session/authenticator/enrol',
  authenticatorConfirm: 'api/session/authenticator/confirm',
  authenticatorSeen: 'api/session/authenticator/seen',
  unlock: 'api/session/unlock',
  assistantRequest: 'api/assistants/requests/:request',
  assistantRequestDetails: 'api/assistants/requests/:request/details',
  assistantRequestAllow: 'api/assistants/requests/:request/allow',
  assistantRequestCancel: 'api/assistants/requests/:request/cancel',
  assistantConnections: 'api/assistants/connections',
  assistantConnection: 'api/assistants/connections/:id',
  assistantConnectionAllow: 'api/assistants/connections/:id/allow',
  assistantConnectionKeep: 'api/assistants/connections/:id/keep',
  accounts: 'api/accounts',
  accountsImport: 'api/accounts/import',
  accountsAdd: 'api/accounts/add',
  accountsChange: 'api/accounts/change',
  accountsOffer: 'api/accounts/offer',
  accountsStarter: 'api/accounts/starter',
  accountsUse: 'api/accounts/use',
  opening: 'api/opening',
  openingCorrection: 'api/opening/correction',
  openingGst: 'api/opening/gst',
  openingGstBack: 'api/opening/gst/undo',
  openingItems: 'api/opening/items',
  openingItem: 'api/opening/items/:id',
  taxRegistration: 'api/tax/registration',
  taxNotRegistered: 'api/tax/not-registered',
  taxRegistrationTakeBack: 'api/tax/registration/take-back',
  taxFilingPeriod: 'api/tax/filing-period',
  taxFilingPeriodNext: 'api/tax/filing-period/next',
  taxFilingPeriodTakeBack: 'api/tax/filing-period/take-back',
  waitingPostings: 'api/postings/waiting',
  refusedPostings: 'api/postings/refused',
  refusedBrief: 'api/postings/refused/brief',
  refusedJournal: 'api/postings/refused/:posting/journal',
  refusedInvoiceCredit: 'api/postings/refused/:posting/invoice-credit',
  refusedBillCredit: 'api/postings/refused/:posting/bill-credit',
  refusedPayment: 'api/postings/refused/:posting/payment',
  refusedInvoice: 'api/postings/refused/:posting/invoice',
  refusedBill: 'api/postings/refused/:posting/bill',
  refusedRounding: 'api/postings/refused/:posting/rounding',
  refusedPayRun: 'api/postings/refused/:posting/pay-run',
  refusedDealt: 'api/postings/refused/:posting/dealt',
  menuFigures: 'api/menu/figures',
  summaryLayout: 'api/summary/layout',
  bankAccounts: 'api/bank/accounts',
  bankBalances: 'api/bank/balances',
  bankMapping: 'api/bank/accounts/:id/mapping',
  bankOwing: 'api/bank/accounts/:id/owing',
  bankLines: 'api/bank/accounts/:id/lines',
  waitingTransfers: 'api/bank/transfers/waiting',
  codingChoices: 'api/bank/lines/:line/choices',
  codingPlan: 'api/bank/lines/:line/coding/plan',
  coding: 'api/bank/lines/:line/coding',
  codingUndo: 'api/bank/lines/:line/coding/undo',
  conversionSides: 'api/bank/lines/:line/conversion/sides',
  conversionPlan: 'api/bank/lines/:line/conversion/plan',
  conversion: 'api/bank/lines/:line/conversion',
  codingSupplyInfo: 'api/bank/lines/:line/coding/supply-info',
  codingSupplyInfoWithdraw: 'api/bank/lines/:line/coding/supply-info/withdraw',
  codingProposal: 'api/bank/lines/:line/coding/proposal',
  conversionProposal: 'api/bank/lines/:line/conversion/proposal',
  proposals: 'api/proposals',
  proposalConfirm: 'api/proposals/:proposal/confirm',
  proposalReject: 'api/proposals/:proposal/reject',
  billSupplyInfo: 'api/bills/:id/supply-info',
  billSupplyInfoWithdraw: 'api/bills/:id/supply-info/withdraw',
  heldLine: 'api/bank/lines/:line/held',
  bankLineReceipts: 'api/bank/lines/:line/receipts',
  bankLineFiles: 'api/bank/lines/:line/files',
  bankLineFileRemove: 'api/bank/lines/:line/files/:file/remove',
  bankLineFileKeep: 'api/bank/lines/:line/files/:file/keep',
  fileContent: 'api/files/:id',
  bankUploads: 'api/bank/accounts/:id/uploads',
  bankUploadRemove: 'api/bank/uploads/:upload/remove',
  bankLineExcluded: 'api/bank/lines/:line/excluded',
  trialBalance: 'api/reports/trial-balance',
  trialBalanceExport: 'api/reports/trial-balance/export',
  accountLines: 'api/reports/account-lines',
  accountLinesExport: 'api/reports/account-lines/export',
  generalLedgerExport: 'api/reports/general-ledger/export',
  salesInvoiceSettings: 'api/sales/invoice-settings',
  salesDrafts: 'api/sales/drafts',
  salesDraft: 'api/sales/drafts/:id',
  salesDraftDiscard: 'api/sales/drafts/:id/discard',
  salesDraftApprove: 'api/sales/drafts/:id/approve',
  salesDraftApprovePlan: 'api/sales/drafts/:id/approve/plan',
  salesInvoices: 'api/sales/invoices',
  salesInvoice: 'api/sales/invoices/:id',
  salesInvoiceVoid: 'api/sales/invoices/:id/void',
  salesInvoiceBadDebts: 'api/sales/invoices/:id/bad-debts',
  salesInvoiceBadDebtPlan: 'api/sales/invoices/:id/bad-debts/plan',
  salesInvoiceFiles: 'api/sales/invoices/:id/files',
  salesInvoiceFileRemove: 'api/sales/invoices/:id/files/:file/remove',
  purchaseBills: 'api/purchases/bills',
  purchaseBill: 'api/purchases/bills/:id',
  purchaseBillVoid: 'api/purchases/bills/:id/void',
  purchaseBillNumber: 'api/purchases/bills/:id/number',
  purchaseBillPaidOther: 'api/purchases/bills/:id/paid-other',
  purchaseBillSetOffs: 'api/purchases/bills/:id/set-offs',
  salesInvoiceRefunds: 'api/sales/invoices/:id/refunds',
  salesInvoiceHeldUses: 'api/sales/invoices/:id/held-uses',
  salesInvoiceLeftOutBook: 'api/sales/invoices/:id/left-out/book',
  salesInvoiceRefundUndo: 'api/sales/invoices/:id/refunds/:payment/undo',
  purchaseBillPaidOtherUndo: 'api/purchases/bills/:id/paid-other/:payment/undo',
  purchaseBillWriteOff: 'api/purchases/bills/:id/write-off',
  purchaseBillWriteOffUndo: 'api/purchases/bills/:id/write-off/:writeOff/undo',
  salesInvoiceCreditUndo: 'api/sales/invoices/:id/credits/:credit/undo',
  purchaseBillCreditUndo: 'api/purchases/bills/:id/credits/:credit/undo',
  purchaseBillFiles: 'api/purchases/bills/:id/files',
  purchaseBillFileRemove: 'api/purchases/bills/:id/files/:file/remove',
  purchaseRepeats: 'api/purchases/repeats',
  purchaseRepeat: 'api/purchases/repeats/:id',
  purchaseRepeatStop: 'api/purchases/repeats/:id/stop',
  purchaseDrafts: 'api/purchases/drafts',
  purchaseDraft: 'api/purchases/drafts/:id',
  purchaseDraftDiscard: 'api/purchases/drafts/:id/discard',
  purchaseDraftApprove: 'api/purchases/drafts/:id/approve',
  purchaseDraftApprovePlan: 'api/purchases/drafts/:id/approve/plan',
  waitingReceipts: 'api/purchases/receipts',
  purchaseDraftFiles: 'api/purchases/drafts/:id/files',
  purchaseDraftFileRemove: 'api/purchases/drafts/:id/files/:file/remove',
  contacts: 'api/contacts',
  contact: 'api/contacts/:id',
  owed: 'api/reports/owed',
  owedExport: 'api/reports/owed/export',
  owedSummary: 'api/reports/owed/summary',
  partyTotals: 'api/reports/party-totals',
  partyTotalsExport: 'api/reports/party-totals/export',
  cashMonths: 'api/reports/cash-months',
  cashMonthsExport: 'api/reports/cash-months/export',
  bankReconciliation: 'api/reports/bank-reconciliation',
  bankReconciliationExport: 'api/reports/bank-reconciliation/export',
  bankReconciled: 'api/reports/bank-reconciliation/reconciled',
  bankReconciledTakeBacks: 'api/reports/bank-reconciliation/reconciled/take-back',
  compare: 'api/reports/compare',
  compareMatching: 'api/reports/compare/matching',
  compareGstReturn: 'api/reports/compare/gst-return',
  compareEntries: 'api/reports/compare/entries',
  reportLines: 'api/reports/lines',
  profitAndLoss: 'api/reports/profit-and-loss',
  profitAndLossExport: 'api/reports/profit-and-loss/export',
  balanceSheet: 'api/reports/balance-sheet',
  balanceSheetExport: 'api/reports/balance-sheet/export',
  yearEnd: 'api/reports/year-end',
  finalYears: 'api/reports/final-years',
  yearEndExport: 'api/reports/year-end/export',
  yearEndLines: 'api/reports/year-end/lines',
  yearEndLineRemovals: 'api/reports/year-end/lines/remove',
  yearEndVersions: 'api/reports/year-end/versions',
  yearEndTakeBacks: 'api/reports/year-end/versions/take-back',
  assets: 'api/assets',
  assetsImport: 'api/assets/import',
  assetRemovals: 'api/assets/remove',
  assetUses: 'api/assets/use',
  fxPosition: 'api/fx/position',
  fxPositionExport: 'api/fx/position/export',
  heldInvoices: 'api/invoices/held',
  heldRelease: 'api/invoices/held/release',
  heldDismiss: 'api/invoices/held/dismiss',
  heldLeaveOut: 'api/invoices/held/leave-out',
  gateways: 'api/gateways',
  rates: 'api/rates',
  ratesImport: 'api/rates/import',
  journals: 'api/journals',
  journalChoices: 'api/journals/choices',
  journal: 'api/journals/:id',
  journalUndo: 'api/journals/:id/undo',
  taxReturnPreview: 'api/tax/returns/preview',
  taxAccount: 'api/tax/account',
  closes: 'api/books/closes',
  closePlan: 'api/books/closes/plan',
  closeReopen: 'api/books/closes/reopen',
  taxReturns: 'api/tax/returns',
  taxElsewhere: 'api/tax/filed-elsewhere',
  taxElsewhereTakeBack: 'api/tax/filed-elsewhere/take-back',
  taxReturn: 'api/tax/returns/:id',
  taxReturnExport: 'api/tax/returns/:id/export',
  taxReturnUntaken: 'api/tax/returns/:id/untaken',
  taxAmendments: 'api/tax/returns/:id/amendments',
  taxReturnOutcome: 'api/tax/returns/:id/outcome',
  taxReturnOutcomePlan: 'api/tax/returns/:id/outcome/plan',
  taxReturnWithdraw: 'api/tax/returns/:id/withdraw',
  accountRoles: 'api/accounts/roles',
  businessName: 'api/business-name',
  balanceDate: 'api/balance-date',
  balanceDatePlan: 'api/balance-date/plan',
  balanceDateApproval: 'api/balance-date/approval',
  balanceDateTakeBack: 'api/balance-date/take-back',
  payrollAccounts: 'api/payroll/accounts',
  payrollUnbooked: 'api/payroll/runs/unbooked',
  payrollRuns: 'api/payroll/runs',
  payrollRun: 'api/payroll/runs/:id',
} as const;

export const shownPermissions = [
  'menu.read',
  'bank.read',
  'bank.accounts.add',
  'bank.accounts.change',
  'bank.file.import',
  'bank.file.remove',
  'bank.lines.exclude',
  'bank.lines.files.add',
  'bank.lines.files.remove',
  'bank.coding.read',
  'bank.coding.save',
  'bank.coding.undo',
  'bank.held.read',
  'bank.held.decide',
  'files.read',
  'sales.read',
  'sales.drafts.write',
  'sales.drafts.approve',
  'sales.invoices.settings.read',
  'sales.invoices.settings.update',
  'sales.invoices.void',
  'books.name.update',
  'books.balance_date.update',
  'reports.lines.read',
  'reports.lines.update',
  'invoices.held.read',
  'invoices.held.release',
  'invoices.held.dismiss',
  'contacts.read',
  'contacts.write',
  'purchases.read',
  'purchases.drafts.write',
  'purchases.drafts.approve',
  'purchases.bills.pay',
  'bills.supply_info.record',
  'documents.files.add',
  'documents.files.remove',
  'tax.registration.read',
  'tax.registration.record', 'tax.registration.decline',
  'tax.returns.read',
  'tax.returns.export',
  'tax.returns.file',
  'reports.profit_and_loss.read',
  'reports.profit_and_loss.export',
  'reports.balance_sheet.read',
  'reports.year_end.read',
  'reports.year_end.export',
  'reports.year_end.update',
  'reports.year_end.finalise',
  'assets.read',
  'assets.update',
  'reports.balance_sheet.export',
  'reports.fx_position.read',
  'reports.fx_position.export',
  'reports.trial_balance.read',
  'reports.trial_balance.export',
  'reports.account_lines.read',
  'reports.account_lines.export',
  'reports.general_ledger.export',
  'reports.owed.read',
  'reports.owed.export',
  'reports.party_totals.read',
  'reports.party_totals.export',
  'reports.cash_months.read',
  'reports.cash_months.export',
  'reports.bank_reconciliation.read',
  'reports.bank_reconciliation.export',
  'reports.bank_reconciliation.record',
  'reports.compare.read',
  'reports.compare.run',
  'reports.compare.matching.save',
  'accounts.read',
  'accounts.import',
  'accounts.roles.update',
  'opening.read',
  'opening.book',
  'opening.items.add',
  'rates.read',
  'rates.import',
  'journals.read',
  'journals.book',
  'journals.undo',
  'payroll.accounts.read',
  'payroll.accounts.update',
  'payroll.runs.read',
  'books.closes.read',
  'gateways.read',
  'gateways.update',
  'books.close',
] as const;

export type ShownPermission = (typeof shownPermissions)[number];

export type BusinessName = { name: string };

export type BalanceDateWords = { approved: string; ask: string; joined: string };
export type BalanceDateChoice = { month: number; first: boolean; ends: string[]; lastEnd: string; usual: number; words: BalanceDateWords; last: { from: string; was: number; withPeriods: boolean } | null; unapproved: boolean };
export type BalanceDatePlan = {
  from: string;
  year: { from: string; to: string } | null;
  gst?: { last: { start: string; end: string; due: string } | null; periods: { start: string; end: string }[]; due: string } | undefined;
};

export type SessionView = {
  user: { name: string };
  permissions: ShownPermission[];
  businessName: string | null;
  finalThrough: string | null;
  country: string;
  currency: string;
  decimals: number;
  timeZone: string;
};

export type Authenticator = {
  setUp: boolean;
  enrolled: boolean;
  enrolWithoutCode: boolean;
  unlockedUntil: string | null;
  waitUntil: string | null;
  refusedCodes: { count: number; last: string } | null;
};

export type Enrolment = { secret: string; uri: string };

export type RefusedCodesSeen = { through: string };

export type AuthenticatorRefusal =
  | 'authenticator_not_set_up'
  | 'not_enrolled'
  | 'code_wrong'
  | 'code_wait'
  | 'code_refused'
  | 'not_started';

export type AssistantScope = 'books.reports' | 'books.bank' | 'books.prepare';

export type AssistantRequest = {
  client: string;
  name: string | null;
  redirectHost: string;
  local: boolean;
  scopes: AssistantScope[];
};

export type AssistantAllow = { code: string; ticked: AssistantScope[]; levels: Partial<Record<AssistantScope, number>> };

export type AssistantAllowMore = Pick<AssistantAllow, 'code' | 'levels'>;

export type AssistantAnswer = { redirect: string };

export type AssistantRefusal = 'too_many_connections';

export type AssistantConnection = { id: string; client: string; user: string; yours: boolean; scopes: AssistantScope[]; levels: Partial<Record<AssistantScope, number>>; allowed: string; ends: string };

export type AssistantConnections = { address: string | null; connections: AssistantConnection[] };

export type Enrolled = { replaced: boolean };

export type Unlock = { unlockedUntil: string };

export type Account = { code: string; name: string; type: string; reserved?: boolean; stopped?: boolean };

export type Accounts = { accounts: Account[] };
export type Balance = Money & { decimals: number };
export type AccountUsed = { changed: boolean; balances: Balance[] };

export type Imported = { added: number; renamed: number; unchanged: number; stopped?: number };
export type AccountOffer = { lines: { key: string; name: string }[]; usual: string; suggested: string | null };
export type AccountAdded = { code: string; name: string; type: string };
export type AccountChanged = { changed: boolean };
export type StarterKind = 'sole' | 'company';
export type StarterAdded = { accounts: { code: string; name: string; type: string }[] };

export type Money = { amount: string; currency: string };

export type OpeningLine = { code: string; side: 'debit' | 'credit'; amount: Money; home?: Money };

export type OpeningPlan = { date: string; lines: OpeningLine[]; debits: Money; credits: Money; difference: Money };

export type OpeningEntry = {
  date: string;
  state: 'pending' | 'booked' | 'refused' | 'conflicted';
  entryId: string | null;
  refusal: string | null;
  reversed: boolean;
  lines: OpeningLine[];
};

export const gstSources = ['tax', 'opening_balances'] as const;

export type GstSource = (typeof gstSources)[number];

export const isGstSource = (value: unknown): value is GstSource => gstSources.some((source) => source === value);

export type OpeningGstView =
  | { needs: string }
  | {
      date: string;
      carried: Money;
      held: Money;
      difference: Money;
      tax: { code: string; balance: Money; opened: boolean };
      unpaid: string;
      opening: { code: string; balance: Money };
      closed?: string;
    };

export type OpeningGstMoved = { key: string; date: string; from: string; to: string; amount: Money; closed?: string };

export type Opening = { opening: OpeningEntry | null; sends: boolean; gst?: OpeningGstView | null; moved?: OpeningGstMoved; corrected?: Corrected[] };

export type Corrected = { by: string; at: string; reason: string };

export type OpeningCorrection = {
  date: string;
  replaces: string;
  rows: OpeningLine[];
};

export type BeforeAfter = { before: Money; after: Money; difference: Money };

export type OpeningCorrectionPlan = {
  date: string;
  replaces: string;
  changes: (BeforeAfter & { code: string; home?: BeforeAfter })[];
  unbalanced?: true;
  sides?: ItemSide[];
  reconciled: { code: string; date: string }[];
  final?: string;
};

export type ItemSide = {
  side: 'receivable' | 'payable';
  file: Money;
  opening: Money;
  difference: Money;
  atHome?: { file: Money; opening: Money; difference: Money };
};

export type OpeningItems = { added: number; known: number; contacts: number; sides: ItemSide[]; gstDiffers: boolean; gstToMove: boolean };

export type OpenItemSaved = {
  id: string;
  kind: 'invoice' | 'bill';
  number: string;
  party: string;
  date: string;
  gross: Money;
  kept: 'paid' | 'credited' | 'sent' | null;
};

export type OpeningItemRemoved = Pick<OpenItemSaved, 'kind' | 'number' | 'party' | 'date'> & {
  dueDate: string | null;
  lines: { account: string; code: string | null; gross: Money; tax: Money; supplyInfo: 'held' | 'not_held' | null; worth: Money | null }[];
};

export type OpeningItemList = { items: OpenItemSaved[]; compared?: Pick<OpeningItems, 'sides' | 'gstDiffers' | 'gstToMove'> };

export type WaitingPostings = { count: number; minutes: number };

export type BankAccountView = {
  id: string;
  code: string;
  label: string;
  currency: string;
  decimals: number;
  firstDate: string;
  kind: 'call' | 'term' | null;
};

export type BankAccounts = { accounts: BankAccountView[] };

export type BankMapping = {
  skip: number;
  date: { column: string; format: DateFormat };
  amount: AmountColumns;
  description: string[];
};

export type NewBankAccountRequest = {
  code: string;
  label: string;
  currency?: string;
  firstDate?: string;
  kind?: 'call' | 'term';
  mapping: BankMapping;
  canOwe?: boolean;
};

export type BankAccountAdded = { id: string; firstDate: string };

export type BankMappingBody = { mapping: BankMapping };

export type BankOwingBody = { canOwe: boolean };

export type BankBalance = {
  id: string;
  books: Money | null;
  bank: { amount: Money; at: string } | null;
  pulledAt: string | null;
};

export type BankBalances = { date: string; balances: BankBalance[] };

export type BankLine = {
  id: string;
  date: string;
  amount: Money;
  description: string;
  excluded: string | null;
  held: boolean;
  gone?: true;
  changed?: true;
  coding: { state: 'pending' | 'booked' | 'conflicted'; late?: true } | null;
  files: number;
};

export const fileNameHeader = 'file-name';

export const maxUploadBytes = 20 * 1024 * 1024;

export type AttachedFile = {
  id: string;
  name: string;
  type: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: number;
  addedAt: string;
};

export type FileStorage = { usedBytes: number; quotaBytes: number; nearlyFull: boolean };

export type LineFiles = { files: AttachedFile[]; storage: FileStorage };

export type WaitingReceipt = { draft: string; file: string; name: string; type: string; addedAt: string };
export type WaitingReceipts = { receipts: WaitingReceipt[]; more: boolean };

export type FileElsewhere = { kind: 'draft' | 'bill' | 'invoice' | 'line' | 'journal'; id: string };

export type FileAdded = { id: string; added: boolean; on?: FileElsewhere; storage: FileStorage };

export type BankLines = { lines: BankLine[]; next: string | null; open: number | null; held: number | null; newer: boolean };

export type HeldLine = { candidates: BankLine[] };

export type HeldDecision = { same: string | null };

export type UploadedLine = {
  row: number;
  date: string;
  amount: Money;
  description: string;
  verdict: 'new' | 'known' | 'possible' | 'stored';
  chosen: boolean;
};

export type BankUpload = { lines: UploadedLine[]; zero: number; early: number; upload: string | null };

export type BankUploadEntry = {
  id: string;
  source: 'file' | 'feed';
  at: string;
  removedAt: string | null;
  lines: number;
  excluded: number;
  coded: number;
  from: string | null;
  to: string | null;
};

export type BankUploads = { uploads: BankUploadEntry[]; next: string | null };

export type BankUploadRemoved = { removed: number };

export type LineExclusion = { reason: string | null };

export type CodingPart =
  | {
      account: string;
      amount: string;
      tax?: string;
      reason?: string;
      supplyInfo?: 'held' | 'not_held';
      currency?: string;
      taken?: string;
      fee?: string;
      feeAccount?: string;
      other?: string;
      held?: 'deposit' | 'money';
    }
  | { document: string; amount: string; settles?: string };

export type CodingContact = { id: string } | { name: string };

export type CodingPlanRequest = { parts: CodingPart[]; contact?: CodingContact; note?: string };

export type CodingSaveRequest = CodingPlanRequest & { plan: string };

export type EntryLineView = { code: string; name: string; side: 'debit' | 'credit'; amount: Money };

export type AppliedRate = { quoted: string; quote: 'foreign_per_home' | 'home_per_foreign'; date: string; source: string };

export type CodingPlan = {
  plan: string;
  date: string;
  amount: Money;
  rate: AppliedRate | null;
  entry: EntryLineView[];
  tax: { row: number; code: string; net: Money; tax: Money; gross: Money; claimed?: boolean }[];
  paid: { row: number; kind: 'invoice' | 'bill'; number: string; amount: Money; tax: Money; exchange?: Money }[];
  exchange?: Money;
  transfer?: { code: string; name: string; otherSide?: string; stillOnTheWay?: Money };
  contact: { id: string | null; name: string } | null;
  note: string | null;
  warnings: string[];
  hints: string[];
  moved?: Moved;
};

export type LastTax = { tax: string; reason?: string; date: string; text: string };

export type UsualTax = { tax: string; of: string };

export type CodedEarlier = { account: string; tax?: string; reason?: string; date: string; text: string };

export type CodedSplit = { date: string; text: string; parts: { account: string; tax?: string; reason?: string; amount: string }[] };

export type EarlierPart =
  | { account: string; name: string; amount: string; tax?: string; reason?: string; supplyInfo?: string }
  | { document: string; kind: string; number: string; amount: string }
  | { transfer: string; name: string; amount: string; other?: string };

export type EarlierCoding = {
  refused?: { at: string; refusal: string | null };
  parts?: EarlierPart[];
  payee: string | null;
  note: string | null;
};

export type CodingChoices = {
  registered: boolean;
  taxCodes: {
    code: string;
    label: string;
    direction: 'sale' | 'purchase' | 'none';
    supplyInfo: boolean;
    reasons: { code: string; label: string }[];
  }[];
  accounts: { code: string; name: string; type: string; role: string | null; last?: LastTax; usual?: UsualTax; holds?: string[] }[];
  documents: { id: string; kind: 'invoice' | 'bill'; number: string; party: string; date: string; outstanding: Money }[];
  foreignDocuments?: CodingChoices['documents'];
  billed?: { id: string; number: string; party: string; total: Money; account?: string; usedBefore?: true; refundedFrom?: string }[];
  again?: CodedEarlier;
  alike?: CodedEarlier;
  split?: CodedSplit;
  transfers?: TransferSuggestions;
  earlier?: EarlierCoding;
  last: { account?: string; tax?: string; reason?: string; contact: { id: string; name: string } | null } | null;
};

export type TransferSuggestions = {
  accounts: { code: string; name: string; currency: string }[];
  waiting: { line: string; account: string; date: string }[];
  coded: { line: string; account: string; date: string; coded: { code: string; name: string } }[];
};

export type WaitingTransfer = {
  line: string;
  date: string;
  amount: Money;
  from: { code: string; name: string };
  to: { code: string; name: string };
  other: { code: string; name: string };
  missing:
    | { kind: 'uncoded'; line: string; date: string }
    | { kind: 'coded'; line: string; date: string; coded: { code: string; name: string } }
    | { kind: 'not_taken_in'; upTo?: string }
    | { kind: 'not_found' };
};

export type WaitingTransfers = { transfers: WaitingTransfer[] };

export type CodingState = 'pending' | 'booked' | 'refused' | 'conflicted';

export type CodingProposal = Omit<CodingPlan, 'plan'> & { expires: string };

export type WaitingProposal = {
  id: string;
  plan: string;
  assistant: string;
  expires: string;
  line: { id: string; account: string; date: string; amount: Money; decimals: number; description: string };
  coding: CodingPlan | null;
  conversion?: { other: WaitingProposal['line']; plan: ConversionPlan | null };
  problems: { code: string; row?: number; value?: string }[];
};

export type WaitingProposals = { proposals: WaitingProposal[] };

export type CodingSaved = { coding: { key: string; state: CodingState } };

export type ConversionSides = { more: boolean; sides: { line: string; date: string; amount: Money; text: string; apart?: number }[] };

export type ConversionPlanRequest = { other: string };

export type ConversionSaveRequest = ConversionPlanRequest & { plan: string };

export type ConversionPlan = {
  plan: string;
  date: string;
  home: string;
  sold: Money;
  bought: Money;
  rate: AppliedRate | null;
  entry: EntryLineView[];
  apart?: number;
  moved?: Moved;
};

export type ConversionSaved = CodingSaved;

export type ConversionProposal = Omit<ConversionPlan, 'plan'> & { expires: string };

export type LineCoding = {
  coding: {
    key: string;
    state: CodingState;
    refusal: string | null;
    contact: { id: string; name: string } | null;
    note: string | null;
    entry: EntryLineView[];
    undo: { state: CodingState; refusal: string | null } | null;
    converted?: { name: string; date: string; amount: Money };
    gone?: true;
    was?: { date: string; amount: Money };
    supplyWanted?: true;
    supplyWithdrawable?: true;
    refund?: true;
  } | null;
};

export type SupplyInfoRequest = { heldOn: string };

export type SupplyInfoHeld = { documentId: string; heldOn: string };
export type SupplyInfoWithdrawn = { documentId: string };

export type CodingSupplyInfoRequest = { key: string; heldOn: string };

export type CodingSupplyInfoHeld = { bankLineId: string; heldOn: string };

export type CodingSupplyInfoWithdrawRequest = { key: string };

export type CodingSupplyInfoWithdrawn = { bankLineId: string };

export type CodingUndoRequest = { key: string };

export type CodingUndone = { undo: { state: CodingState } };

export type Unsettled = {
  count: number;
  postings: { key: string; date: string; state: 'pending' | 'refused' | 'conflicted'; refusal: string | null }[];
};

export type TrialBalanceAccount = {
  code: string | null;
  name: string | null;
  type: string | null;
  ledgerKey: string;
  currency: string;
  debit: Money | null;
  credit: Money | null;
  decimals: number | null;
};

export type TrialBalanceTotal = {
  currency: string;
  debits: Money;
  credits: Money;
  balanced: boolean | null;
  home: boolean;
  decimals: number | null;
};

export type TrialBalance = {
  date: string;
  currency: string;
  oneMoment: boolean;
  final: boolean;
  lockedThrough: string;
  accounts: TrialBalanceAccount[];
  totals: TrialBalanceTotal[];
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type AccountLine = {
  date: string;
  entryId: string;
  key: string;
  kind: string | null;
  description: string | null;
  bankLineId: string | null;
  contact: string | null;
  note: string | null;
  documents: { id: string; kind: string; number: string; party: string }[];
  debit: Money | null;
  credit: Money | null;
  decimals: number | null;
};

export type AccountBalance = { currency: string; decimals: number | null; debit: Money | null; credit: Money | null };

export type AccountLinesPage = {
  account: Account;
  from: string;
  to: string;
  balanceBefore: AccountBalance[] | null;
  balanceAtEnd: AccountBalance[] | null;
  changedWhileReading: boolean;
  lines: AccountLine[];
  next: string | null;
  final: boolean;
  lockedThrough: string;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type TaxAccountCheck = {
  date: string;
  account: { code: string; name: string };
  balance: Money;
  opening: Money;
  dues: Money;
  rounding: Money;
  coded: Money;
  movements: { date: string; entryId: string; bankLineId: string | null; bankAccountId: string | null; description: string | null; amount: Money }[];
  others: { date: string; entryId: string; key: string; amount: Money }[];
  returns: {
    period: { start: string; end: string };
    toPay: Money;
    difference: Money;
    settled: { date: string; entryId: string } | null;
  }[];
  pending: {
    ledger: Money;
    documents: Money;
    deposits?: Money;
    difference: Money;
    by: { id: string; kind: 'invoice' | 'bill'; number: string; party: string; date: string; amount: Money }[];
    unlisted: number;
  } | null;
  bookedLater?: BookedLater;
  closingRounding?: { id: string; kind: 'invoice' | 'bill'; number: string; credit: string; date: string; amount: Money }[];
  unsettled: Unsettled;
};

export type ReportLineAccounts = {
  lines: { key: string; name: string; type: string; box: string | null }[];
  banked: boolean;
  accounts: { code: string; name: string; type: string; line: string; chosen: boolean; general: boolean; given: boolean; suggested: string | null; fromName: boolean }[];
};

export type ReportLineChoice = { code: string; line: string | null };

export type ReportLineChosen = { changed: boolean };

export type Figure = { amount: Money; earlier: Money | null; change: Money | null; months?: Money[] };

export type StatementAccount = Figure & { code: string; name: string };

export type StatementLine = Figure & { key: string; name: string; box: string | null; accounts: StatementAccount[] };

export type StatementSection = Figure & { key: string; lines: StatementLine[] };

export type Unconverted = {
  code: string;
  name: string;
  currency: string;
  decimals: number | null;
  yearEarlier: boolean;
  debit: Money | null;
  credit: Money | null;
};

export type Converted = Unconverted & {
  value: Money;
  rate: string;
  quote: 'foreign_per_home' | 'home_per_foreign';
  rateDate: string;
};

export type ImportedFigures = { amount: boolean; earlier: boolean; notAdded: boolean };

export type ProfitAndLoss = {
  uncoded: number;
  imported?: ImportedFigures;
  from: string;
  to: string;
  comparedWith: { from: string; to: string } | null;
  months: { from: string; to: string }[];
  currency: string;
  decimals: number | null;
  sections: StatementSection[];
  grossProfit: Figure;
  netProfit: Figure;
  netProfitAfterTax: Figure;
  unconverted: Unconverted[];
  oneMoment: boolean;
  final: boolean;
  changedWhileReading: boolean;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type BalanceSheet = {
  uncoded: number;
  imported?: ImportedFigures;
  bookedLater?: ({ code: string; name: string } & BookedLater)[];
  date: string;
  comparedWith: string | null;
  currency: string;
  decimals: number | null;
  sections: StatementSection[];
  difference: Figure;
  unconverted: Unconverted[];
  converted: Converted[];
  oneMoment: boolean;
  final: boolean;
  changedWhileReading: boolean;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type YearEndBox = {
  box: string;
  name: string;
  amount: Money | null;
  accounts: { code: string; name: string; amount: Money }[];
  typed?: boolean;
};

export type YearEndLine = { id: string; box: string; label: string; amount: Money; account?: { code: string; name: string } };

export type NewYearEndLine = { id: string; to: string; box: string; label: string; amount: string; account?: string };

export type YearEndLook = {
  key: 'no_report_line' | 'general_line' | 'netted' | 'credited' | 'earlier_reversed' | 'other_currency' | 'opened_in_year' | 'opened_with_figures' | 'imported_year' | 'not_depreciated' | 'exceptional' | 'no_closing_value' | 'closing_value_later' | 'uncoded';
  account: { code: string; name: string } | null;
  day?: string;
  why?: string;
  lines?: number;
};

export type YearEnd = {
  imported?: ImportedFigures;
  form: { name: string; edition: string };
  from: string;
  to: string;
  currency: string;
  decimals: number | null;
  boxes: YearEndBox[];
  typed: YearEndLine[];
  exceptional: { box: string; accounts: { code: string; name: string; box: string; amount: Money }[] };
  checks: { key: 'profit' | 'balance'; difference: Money }[];
  look: YearEndLook[];
  foreign: FxPositionRow[] | null;
  unconverted: Unconverted[];
  oneMoment: boolean;
  final: boolean;
  changedWhileReading: boolean;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type YearEndVersion = { id: string; at: string; by: string; note: string | null; takenBack: { at: string; by: string } | null };

export type NewYearEndVersion = { id: string; to: string; note?: string };

export type YearEndFigureChange = { then: Money | null; now: Money | null };

export type YearEndChange = YearEndFigureChange & {
  box: string;
  name: string;
  accounts: (YearEndFigureChange & { code: string; name: string })[];
};

export type YearEndKept = { versions: YearEndVersion[]; final: string | null; changed: YearEndChange[]; moved: YearEndChange[]; holding: Holding[] };

export type YearEndPage = YearEnd & { kept: YearEndKept };

export type ContactRow = { id: string; name: string; email: string; fromSender: boolean };

export type ContactList = { contacts: ContactRow[]; next: string | null };

export type ContactDetails = { name: string; email: string; country: string; addressLines: string[]; taxNumber: string };

export type ContactDetail = ContactDetails & {
  id: string;
  fromSender: boolean;
  changedAt: string;
  sales: DocumentRow[];
  purchases: DocumentRow[];
  more: boolean;
};

export type AgeKey = 'notDue' | 'to30' | 'to60' | 'to90' | 'over90';

export type OwedDocument = {
  id: string;
  number: string;
  date: string;
  dueDate: string | null;
  age: AgeKey;
  currency: string;
  decimals: number | null;
  total: Money;
  paid: Money;
  owing: Money;
  notBooked: Money;
  voidRefused?: true;
  unheld?: true;
};

export type OwedTotal = Record<AgeKey | 'owing' | 'notBooked', Money> & { currency: string; decimals: number | null };

export type OwedControl = {
  currency: string;
  decimals: number | null;
  ledger: Money;
  documents: Money;
  difference: Money;
};

export type OwedRefused = { id: string; number: string; party: string; decimals: number | null; total: Money };

export type BookedLater = {
  entries: { date: string; bookedOn: string; kind: string; amount: Money }[];
  totals: Money[];
};

export type OwedSide = {
  bookedLater?: BookedLater;
  notInBooks?: OwedRefused[];
  code: string | null;
  contacts: { name: string; documents: OwedDocument[] }[];
  totals: OwedTotal[];
  control: OwedControl[];
};

export type Owed = {
  date: string;
  currency: string;
  oneMoment: boolean;
  final: boolean;
  receivable: OwedSide;
  payable: OwedSide;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type ReconciliationWhy =
  | 'uncoded'
  | 'held'
  | 'left_out'
  | 'waiting'
  | 'refused'
  | 'entry_later'
  | 'line_later'
  | 'no_line'
  | 'differs';

export type ReconciliationItem = {
  date: string;
  otherDate: string | null;
  description: string;
  amount: Money;
  lineId: string | null;
  entryId: string | null;
};

export type ReconciliationGroup = { why: ReconciliationWhy; total: Money; items: ReconciliationItem[] };

export type ReconciliationCause = 'no_opening' | 'opening' | 'missing_lines' | 'left_out';

export type PartyTotalsRow = { name: string | null; period: Money; year: Money };

export type PartyTotalsSide = { rows: PartyTotalsRow[]; total: { period: Money; year: Money } };

export type PartyTotals = {
  from: string;
  to: string;
  yearFrom: string;
  currency: string;
  decimals: number | null;
  sales: PartyTotalsSide;
  spending: PartyTotalsSide;
  unconverted: string[];
  unsettled: Unsettled;
  final: boolean;
  closedThrough: string | null;
};

export type CashRow = { code: string; name: string; months: Money[]; total: Money };

export type CashSide = { rows: CashRow[]; total: { months: Money[]; total: Money } };

export type CashMonths = {
  from: string;
  to: string;
  currency: string;
  decimals: number | null;
  months: { from: string; to: string }[];
  accounts: { code: string; name: string }[];
  start: Money[];
  opened: Money[];
  between: Money[];
  exchanged: Money[];
  moneyIn: CashSide;
  moneyOut: CashSide;
  end: Money[];
  unconverted: string[];
  uncoded: number;
  changedWhileReading: boolean;
  unsettled: Unsettled;
  final: boolean;
  closedThrough: string | null;
};

export type ReconciledRecord = {
  id: string;
  date: string;
  statement: Money;
  books: Money;
  by: string;
  at: string;
  changed: { books: Money | null; lines: boolean } | null;
};

export type BankReconciliation = {
  reconciled: ReconciledRecord | null;
  date: string;
  account: { id: string; code: string; label: string };
  currency: string;
  decimals: number | null;
  books: Money;
  statement: { amount: Money; from: 'typed' } | { amount: Money; from: 'feed'; at: string } | null;
  difference: Money | null;
  groups: ReconciliationGroup[];
  unexplained: Money | null;
  causes: ReconciliationCause[];
  opening: { date: string; amount: Money } | null;
  newestLine: string | null;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type FxPositionKind = 'account' | 'receivable' | 'payable';

export type FxPositionRow = {
  kind: FxPositionKind;
  code: string;
  name: string;
  currency: string;
  decimals: number | null;
  balance: Money;
  carried: Money;
  rate: string;
  quote: AppliedRate['quote'];
  rateDate: string;
  source: string;
  value: Money;
  difference: Money;
};

export type FxPosition = {
  date: string;
  currency: string;
  rows: FxPositionRow[];
  difference: Money;
  unsettled: Unsettled;
  closedThrough: string | null;
};

export type OwedSummarySide = {
  totals: {
    currency: string;
    decimals: number | null;
    owing: Money;
    count: number;
    overdue: Money;
    overdueCount: number;
  }[];
};

export type OwedSummary = { date: string; receivable?: OwedSummarySide; payable?: OwedSummarySide };

export type RateView = {
  currency: string;
  date: string;
  quote: 'home_per_foreign' | 'foreign_per_home';
  rate: string;
  source: string;
};

export type Rates = { rates: RateView[]; next: string | null };

export type RateReplaced = RateView & { was: Pick<RateView, 'quote' | 'rate' | 'source'> };

export type RatesImported = { added: number; corrected: number; replaces: RateReplaced[]; unchanged: number };

export type HeldInvoice = {
  invoiceId: string;
  content: string;
  number: string;
  customer: string;
  date: string;
  total: Money | null;
  decimals: number | null;
  reason: string;
  alike: string[];
  dismissable: boolean;
  booked: boolean;
  leftBefore: string[];
  leavesOut: number;
  leavable: boolean;
  gateways: { gateway: string; currency: string }[];
};

export type LeftInvoice = Pick<HeldInvoice, 'number' | 'customer' | 'date' | 'total' | 'decimals'>;

export type HeldInvoices = {
  invoices: HeldInvoice[];
  next: string | null;
  openDay: string | null;
  startDay: string | null;
  leftOut: { count: number; invoices: LeftInvoice[] };
};

export type HeldRequest = { invoice: string; content: string; note: string; bookOn?: string };

export type HeldReleased = { outcome: 'released' | 'matched' | 'held' | 'stale'; reason: string | null; customer?: string };

export type HeldDismissed = { dismissed: true };
export type HeldLeftOut = { leftOut: true };

export type TaxPeriod = { start: string; end: string; due: string };

export type TaxReturnItem = {
  id: string;
  date: string;
  code: string;
  net: Money;
  tax: Money;
  gross: Money;
  bankLineId: string | null;
  bankAccountId?: string;
  description: string | null;
  document: { id: string; kind: string; number: string; party: string } | null;
  supplyWanted?: true;
};

export type TaxLateChoice = { periodEnd: string; include?: boolean; reason?: string; reasons?: Record<string, string> };

export type TaxReturnAsked = { periodEnd?: string; late?: TaxLateChoice[] };

export type TaxLateItem = TaxReturnItem & {
  advice: 'include' | 'amend' | 'reason_needed';
  ground: string;
  included: boolean;
};

export type TaxReturnFiling = { previewId: string; filedOn: string; reference?: string; note?: string; bookOn?: string };

export type TaxReturnRecord = {
  id: string;
  period: { start: string; end: string };
  version: number;
  state: 'filed' | 'external' | 'requested' | 'accepted' | 'declined' | 'withdrawn';
  boxes: Record<string, Money> | null;
  changeOnly: boolean;
  filedOn: string | null;
  requestedOn: string | null;
  decidedOn: string | null;
  reference: string | null;
  note: string | null;
  was?: TaxReturnWithdrawn['was'];
};

export type TaxReturn = TaxReturnRecord & {
  lines: TaxReturnItem[];
  late: { period: TaxReturnRecord['period']; items: (TaxReturnItem & { reason: string | null; reasonBy?: string })[] }[];
};
export type TaxReturnUntaken = { items: TaxReturnItem[] };

export type TaxAmendmentAsked = { dueIds: string[]; requestedOn: string; reference?: string; note?: string };

export type TaxReturnDecision = { outcome: 'accepted' | 'declined'; decidedOn: string; bookOn?: string };

export type TaxOutcomePlan = { moved?: Moved; rounded?: true };

export type TaxReturns = { returns: TaxReturnRecord[]; next: TaxPeriod | null };

export type TaxReturnWithdrawn = { was: 'never_sent' | 'sent_differently'; reason: string };

export type TaxElsewherePeriod = TaxPeriod & { entries: number; gst: Money };
export type TaxElsewhere = { periods: TaxElsewherePeriod[]; next: TaxPeriod | null; recorded: { start: string; end: string }[] };

export type TaxElsewhereRequest = { through: string };

export type TaxElsewhereTakeBackRequest = { from: string };

export type Holding = { what: string; date: string; state: Unsettled['postings'][number]['state'] };

export type TaxReturnPreview = {
  id: string;
  late: { period: TaxPeriod; items: TaxLateItem[] }[];
  lateReasons: string[];
  period: TaxPeriod;
  currency: string;
  boxes: Record<string, Money>;
  toPay: Money;
  rounding: Money;
  moved?: Moved;
  lines: TaxReturnItem[];
  unfiled: { count: number; items: TaxReturnItem[] };
  unclaimed: TaxReturnItem[];
  uncodedLines: number;
  warnings: { code: string; message: string }[];
  unsettled: Unsettled;
  holding: Holding[];
};

export type AccountRoles = { roles: { role: AccountRole; code: string | null }[]; used: string[] };
export type AccountRoleChosen = { changed: boolean };

export type Gateways = {
  gateways: { gateway: string; currency: string; code: string; paid: boolean }[];
  accounts: { code: string; name: string; clearing: boolean; balances: { amount: string; currency: string; decimals: number }[] }[];
};
export type GatewayChosen = { changed: boolean };

export type PayrollRole =
  | 'wages'
  | 'employer_retirement'
  | 'tax_payable'
  | 'employer_contribution_tax_payable'
  | 'retirement_payable'
  | 'student_loan_payable'
  | 'child_support_payable'
  | 'other_deductions_payable'
  | 'net_pay_payable';

export type PayrollAccounts = {
  accounts: { role: PayrollRole; code: string | null; types: string[] }[];
  candidates: { code: string; name: string; type: string }[];
};

export type PayrollAccountChosen = { changed: boolean };

export type UnbookedRuns = {
  runs: { id: string; payDate: string; state: 'SAVED' | 'HELD'; reason: string | null }[];
  waiting: number;
};

export type JournalRequest = {
  id: string;
  date: string;
  reason: string;
  lines: {
    account: string;
    side: 'debit' | 'credit';
    amount: string;
    tax?: string;
    reason?: string;
    supplyInfo?: string;
  }[];
};
export type JournalEntry = {
  id: string;
  date: string;
  reason: string;
  writtenBy: string;
  writtenAt: string;
  state: 'pending' | 'booked' | 'refused' | 'conflicted';
  entryId: string | null;
  refusal: string | null;
  undo: 'pending' | 'booked' | 'conflicted' | null;
  undoRefusal: string | null;
  lines: { code: string; name: string; side: 'debit' | 'credit'; amount: Money }[];
};
export type JournalList = { journals: JournalEntry[]; next: string | null };
export type Moved = {
  bookedOn: string;
  years?: { counts: string; not: string };
  gst?: { periodEnd: string; filed: boolean; whenPaid?: true };
};
export type JournalPlan = { date: string; tax: { row: number; code: string; tax: Money }[]; moved?: Moved };
export type JournalUndoPlan = { moved?: Moved };
export type BillPaymentPlan = {
  date: string;
  entry: EntryLineView[];
  tax: { row: number; code: string; net: Money; tax: Money; gross: Money }[];
  dueDay?: string;
  warnings?: string[];
  moved?: Moved;
};
export type JournalSaved = { journal: JournalEntry };
export type JournalChoices = {
  registered: boolean;
  taxCodes: CodingChoices['taxCodes'];
  accounts: CodingChoices['accounts'];
};
export type JournalDetail = {
  journal: JournalEntry;
  written: (Omit<JournalRequest['lines'][number], 'amount'> & { amount: Money })[];
};

export type DocumentRow = {
  id: string;
  number: string;
  party: string;
  date: string;
  dueDate: string | null;
  sent: boolean;
  currency: string;
  decimals: number | null;
  total: Money;
  paid: Money;
  credited: Money;
  owing: Money;
  notBooked: Money;
  leftOut?: true;
  unheld?: true;
  voidRefused?: true;
  isVoid?: true;
};

export const documentShows = ['open', 'paid', 'all'] as const;
export type DocumentShow = (typeof documentShows)[number];
export type DocumentList = { documents: DocumentRow[]; next: string | null };

export type AmountWithTax = string;

export type BillDraftLine = {
  description: string | null;
  account: string | null;
  amount: AmountWithTax | null;
  taxCode: string | null;
  tax: string | null;
};

export type BillDraftFields = {
  supplier: string | null;
  number: string | null;
  date: string | null;
  dueDate: string | null;
  currency: string | null;
  reference: string | null;
  note: string | null;
  lines: BillDraftLine[];
};

export type BillDraftRequest = BillDraftFields & { id: string };

export type BillDraft = BillDraftRequest & { revision: number };

export type BillDraftDetail = BillDraft & { repeated: boolean };

export type InvoiceDraftLine = BillDraftLine & { taxReason?: string };

export type InvoiceDraftFields = {
  customer: string | null;
  date: string | null;
  dueDate: string | null;
  currency: string | null;
  reference: string | null;
  note: string | null;
  lines: InvoiceDraftLine[];
  moneyFrom?: string;
};

export type InvoiceDraftRequest = InvoiceDraftFields & { id: string };

export type InvoiceDraft = InvoiceDraftRequest & { revision: number };

export type InvoiceDraftList = { drafts: InvoiceDraft[]; next: string | null };

export type BillRepeatFields = {
  supplier: string;
  currency: string;
  reference: string | null;
  note: string | null;
  lines: BillDraftLine[];
  day: number;
  everyMonths: number;
  first: string;
  last: string | null;
  dueDays: number | null;
};

export type BillRepeat = BillRepeatFields & { id: string; revision: number; stopped: boolean };

export type BillRepeatList = { repeats: BillRepeat[] };

export type BillApproved = { id: string };

export const billApprovalRefusals = [
  'supplier', 'date', 'before_opening', 'due_date', 'lines', 'total', 'bill_exists',
  'supply_info', 'account', 'account_stopped', 'amount', 'not-registered', 'tax_code', 'unknown-tax-code', 'tax-reason', 'tax_amount',
  'not-built', 'filing-months', 'month', 'no_chart', 'no_books', 'no_role', 'no_rate', 'too_large',
  'likely_coded', 'likely_bill', 'period_locked', 'book_on',
] as const;
export type BillApprovalRefusal = (typeof billApprovalRefusals)[number];
export type BillPlan = {
  date: string;
  dueDate: string | null;
  total: Money;
  rate: AppliedRate | null;
  contact: { id: string | null; name: string };
  entry: EntryLineView[];
  tax: { row: number; code: string; net: Money; tax: Money; gross: Money }[];
  warnings: { code: string; value: string; message: string; on?: string }[];
  moved?: Moved;
};

export const invoiceApprovalRefusals = [...billApprovalRefusals, 'customer', 'buyer_contact', 'email_form', 'address_lines', 'money_from'] as const;
export type InvoiceApprovalRefusal = (typeof invoiceApprovalRefusals)[number];
export type InvoicePlan = BillPlan & { number: string; inBooks?: { total: Money; tax: Money } };
export type InvoiceSettings = { addressLines: string[]; email: string; phone: string; website: string; prefix: string; dueDays: number };
export type InvoiceApproved = { id: string; number: string };
export type InvoiceBuyer = { email: string; addressLines: string[] };

export type BillDraftListed = BillDraft & { file: string | null };

export type BillDraftList = { drafts: BillDraftListed[]; next: string | null };

export type HeldMoney = { from: string; part: number; kind: 'deposit' | 'money'; date: string; left: Money };

export type DocumentPayment = {
  date: string;
  amount: Money;
  from: 'bank' | 'sender' | 'other';
  id?: string;
  setOff?: { bill: string; number: string | null };
  held?: true;
  adjustedBy?: { id: string; number: string };
  booked: 'booked' | 'pending' | 'not_booked' | 'reversed' | 'dealt';
  note?: string;
  undoing?: true;
};

export type DocumentCredit = {
  id: string;
  number: string;
  date: string;
  received?: string;
  reason: string;
  amount: Money;
  tax: Money;
  booked: 'booked' | 'pending' | 'not_booked';
  undoing?: true;
  kind?: 'bad_debt' | 'recovery';
  closing?: ClosingGst;
};

export type CreditNoteFields = { id: string; number: string; date: string; received?: string; reason: string; lines: { line: number; gross: string }[] };
export type CreditPlanFields = Pick<CreditNoteFields, 'date' | 'received' | 'lines'>;
export type BadDebtFields = { id: string; date: string; amount: string; account: string; reason: string };
export type BadDebtPlanFields = { date: string; account: string; amount?: string };
export type BadDebtPlan = {
  most: Money;
  entries: CreditPlan['entries'];
  gross: Money;
  tax: Money;
  gstClaimed: Money;
  moved?: Moved;
};

export type CreditPlan = {
  entries: { account: { code: string; name: string }; side: 'debit' | 'credit'; amount: Money }[];
  gross: Money;
  tax: Money;
  warnings: { code: string; value: string; message: string; on?: string }[];
  moved?: Moved;
  closing?: ClosingGst & { periodEnd?: string; filed?: boolean };
};

export type ClosingGst = { tax: Money; box: boolean };

export type DocumentContact = { email: string; country: string; addressLines: string[]; taxNumber: string };

export type DocumentLine = {
  description: string | null;
  quantity: string | null;
  unitPrice: Money | null;
  account: { code: string; name: string };
  taxCode: string | null;
  net: Money;
  tax: Money;
  gross: Money;
};

export type DocumentEvent = {
  at: string;
  what:
    | 'entered'
    | 'debt_written_off'
    | 'debt_write_off_undone'
    | 'debt_recovered'
    | 'debt_recovery_undone'
    | 'received'
    | 'approved'
    | 'booked'
    | 'file_added'
    | 'file_removed'
    | 'paid'
    | 'payment_undone'
    | 'credit_undone'
    | 'credited'
    | 'supply_information' | 'supply_information_withdrawn' | 'tax_written_off' | 'tax_write_off_undone'
    | 'voided' | 'numbered';
  by: string | null;
  name: string | null;
  amount: Money | null;
};

export type TaxToWriteOff = { line: number; amount: Money; decimals: number | null };

export type TaxWriteOffs = {
  writable: (TaxToWriteOff & { due: string })[];
  written: (TaxToWriteOff & {
    id: string;
    day: string;
    reason: string;
    booked: 'booked' | 'pending' | 'not_booked';
    refusal: string | null;
    undoing?: true;
    conflicted?: true;
    undoable: boolean;
  })[];
};

export type DocumentDetail = DocumentRow & {
  contact: DocumentContact | null;
  reference: string | null;
  note: string | null;
  net: Money;
  tax: Money;
  lines: DocumentLine[];
  linesKept: { descriptions: boolean; quantities: boolean };
  payments: (DocumentPayment & {
    bankLine: { id: string; account: string; date: string } | null;
    refusal: string | null;
    writeOffs?: TaxWriteOffs;
  })[];
  credits: (DocumentCredit & { writeOffs?: TaxWriteOffs })[];
  setOffs?: { bill: string; number: string; date: string; owed: Money }[];
  held?: HeldMoney[];
  booking: { state: 'booked' | 'pending' | 'refused' | 'none'; refusal: string | null };
  bookedOn?: string;
  voidOn?: string;
  bookAgain?: string;
  raisedHere?: true;
  carriedIn?: { kept: 'paid' | 'credited' | null };
  leftOutBy?: { at: string; name: string; note: string };
  taxInvoice?: { heldOn: string | null };
  paymentsLeftOut?: { payment: string; amount: Money; date: string; by: string; at: string; note: string }[];
  voided: { at: string; reason: string; booking: DocumentDetail['booking'] } | null;
  history: DocumentEvent[];
  actions: ('add_number' | 'void' | 'credit' | 'write_off_debt' | 'refund' | 'undo_payment' | 'undo_credit' | 'write_off_tax' | 'undo_write_off' | 'supply_information' | 'withdraw_supply_information' | 'add_file' | 'remove_file' | 'book_left_out')[];
};

export type MenuFigures = {
  bankAccounts?: { id: string; label: string; toCode: number; held: number; heldLine?: string }[];
  draftBills?: number;
  heldInvoices?: number;
  refusedBookings?: number;
  payRuns?: { held: number; notBooked: number; refused?: number };
  openingGst?: boolean;
  gstReturn?: (TaxPeriod & { days: number; beforeBooks?: true }) | null;
};

export type PayRunState = 'booked' | 'reversed' | 'replaced' | 'cancels' | 'on_the_way' | 'refused' | 'conflicted' | 'held_account' | 'held_opening';

export type PayRunRef = {
  id: string;
  payDate: string;
  period: { from: string; to: string } | null;
  correction: boolean;
  tellingTotal: Money | null;
};

export type PayRunSummary = PayRunRef & { state: PayRunState; cost: Money; decimals: number };

export type PayRunList = { runs: PayRunSummary[]; total: number };

export type PayRunDetail = PayRunSummary & {
  bookedDate: string | null;
  reversedDate: string | null;
  lines: { role: PayrollRole; amount: Money; dueDate: string | null }[];
  entry: { code: string | null; name: string; side: 'debit' | 'credit'; amount: Money }[] | null;
  replaces: PayRunRef | null;
  replacedBy: PayRunRef[];
};

export type RefusedStep = 'journal' | 'invoice' | 'invoice_credit' | 'bill_credit' | 'payment' | 'bill' | 'rounding' | 'pay_run';

export type RefusedBooking = {
  posting: string;
  step?: RefusedStep;
  key: string;
  date: string;
  what: string;
  amounts: { total: Money; decimals: number | null }[];
  state: 'refused' | 'conflicted';
  reason: string;
  action: string;
  canDeal?: boolean;
  bill?: string;
  invoice?: string;
  payRun?: string;
};

export type RefusedBookings = { total: number; bookings: RefusedBooking[] };

export type RefusedBrief = {
  total: number;
  bookings: (Pick<RefusedBooking, 'date' | 'amounts' | 'state' | 'reason' | 'action'> & { kind: string })[];
};

export type FinalYears = { markedFinalThrough: string | null };

export type SummaryWidget = { id: string; column: 1 | 2; hidden: boolean };
export type SummaryLayout = { widgets: SummaryWidget[] | null };

export type TaxRegistrationRequest = { from: string; filingMonths: string; cycleEndMonth: string };

export type TaxRegistrationState = {
  history: { from: string; basis: string; filingMonths: number; cycleEndMonth: number }[];
  declined: boolean;
  unpaidAccount: { code: string; name: string } | null;
  takeBack: boolean;
};

export type TaxPeriodRequest = { filingMonths: string; cycleEndMonth: string; after: string; confirmed: boolean };

export type TaxPeriodNext = { periods: { start: string; end: string }[]; due: string };

export type TaxPeriodChoice = {
  ends: string[];
  usual: string;
  fromRegistration: { booked: number } | null;
  last: string | null;
};

export type BooksCloses = {
  closedThrough: string | null;
  offer: string | null;
  history: { from: string | null; to: string | null; by: string; at: string }[];
};

export type BooksClosePlan = {
  pending: number;
  lines: { id: string; bankAccount: string; date: string; amount: string; currency: string; description: string }[];
  lineCount: number;
  drafts: { id: string; supplier: string | null; number: string | null; date: string }[];
  draftCount: number;
  unfiled: { start: string; end: string }[];
};

export type BooksClosed = { closedThrough: string | null };

export type BooksCloseRefusal = 'close_not_past' | 'close_not_later' | 'close_not_earlier' | 'close_pending';

export type CompareMarker = { column: string; text: string };
export type CompareMatching = {
  skip?: number;
  code: string;
  name?: string;
  amount?: string;
  debit?: string;
  credit?: string;
  total?: CompareMarker;
  ignore?: CompareMarker[];
  accounts?: Record<string, string>;
  together?: string[][];
  retained?: string;
  unrealised?: string;
  left?: string[];
  entries?: CompareEntryColumns;
};
export type CompareEntryColumns = {
  skip?: number;
  account: string;
  amount?: string;
  debit?: string;
  credit?: string;
  date: { column: string; format: 'DD/MM/YYYY' | 'YYYY-MM-DD' };
  description?: string[];
  reference?: string;
  total?: CompareMarker;
  ignore?: CompareMarker[];
};
export type CompareEntry = { code: string; day: string; amount: string; description: string };
export type CompareEntryItem = {
  kind: 'other_day' | 'other_account' | 'other_amount' | 'not_here' | 'not_there';
  theirs?: CompareEntry & { row: number; reference: string };
  ours?: CompareEntry & { entryId: string; documents: { id: string; kind: 'invoice' | 'bill'; number: string }[] };
};
export type CompareEntries = {
  from: string;
  to: string;
  currency: string;
  decimals: number;
  daysSummed: number;
  waiting: number;
  outside: number;
  unmatched: { code: string; rows: number }[];
  foreign: string[];
  accounts: { code: string; explained: string; items: CompareEntryItem[] }[];
};
export type CompareSetup = { matching: CompareMatching | null; accounts: { code: string; name: string }[]; gst: string[] };
export type GstPeriods = { periods: TaxPeriod[] };
export type GstDifference = { box: string; theirs: string; ours: string; small: boolean };
export type GstComparison = {
  period: TaxPeriod;
  currency: string;
  decimals: number;
  differences: GstDifference[];
  items: TaxReturnItem[];
  leftOut: TaxReturnItem[];
  unclaimed: TaxReturnItem[];
  unfiled: number;
  uncoded: number;
  waiting: number;
};

export type CompareCauseKind = 'uncoded' | 'unbooked' | 'later' | 'draft' | 'held' | 'missing';
export type CompareLink =
  | { to: 'invoice' | 'bill' | 'draft' | 'journal'; id: string }
  | { to: 'line'; id: string; account: string }
  | { to: 'lines' | 'held' };
export type CompareFound = { of: string | null; link: CompareLink | null };
export type CompareAmount = { code: string; amount: string };
export type CompareCause = { what: CompareCauseKind; found: CompareFound[]; on: (CompareAmount & { earlier?: true })[]; likely: CompareAmount | null; perhaps?: true };
export const unrealisedLine = 'Unrealised exchange difference';
export type CompareLine = { code: string | null; name: string; theirs: string; ours: string; explained: string; foreign: boolean; open: { of: string; link: CompareLink; paidOn?: string }[] };
export type Comparison = {
  date: string;
  currency: string;
  decimals: number;
  waiting: number;
  monthColumn: boolean;
  causes: CompareCause[];
  differences: CompareLine[];
  small: CompareLine[];
  unmatched: { code: string; name: string; theirs: string }[];
  pairs: [string, string][];
};

export type AssetMethod = 'diminishing_value' | 'straight_line';
export type NewFixedAsset = {
  id: string;
  name: string;
  account: string;
  accumulated?: string;
  building: boolean;
  bought: string;
  available: string;
  cost: string;
  method: AssetMethod;
  rate: string;
  start: { claimBoost: boolean } | { at: string; taxValue: string; boostToDate: string; claimedToDate?: string };
};
export type FixedAsset = Omit<NewFixedAsset, 'account' | 'accumulated' | 'cost' | 'start'> & {
  account: { code: string; name: string };
  accumulated?: { code: string; name: string };
  cost: Money;
  start: { claimBoost: boolean } | { at: string; taxValue: Money; boostToDate: Money; claimedToDate?: Money };
  businessUse?: Record<string, string>;
};
export type AssetUse = { id: string; yearEnd: string; share: string };
export type FixedAssets = { assets: FixedAsset[] };
export type FixedAssetsImported = { added: number };
