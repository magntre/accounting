import type { Route, Routes } from '@angular/router';
import { menu } from './menu.ts';
import { NotFoundComponent } from './pages.component.ts';
import { titled } from './routes.ts';
import type { BillFormComponent } from './documents/bill-form.component.ts';
import type { BusinessComponent } from './settings/business.component.ts';
import type { InvoiceSettingsComponent } from './settings/invoice-settings.component.ts';
import type { InvoiceFormComponent } from './documents/invoice-form.component.ts';
import type { ReceiptsComponent } from './documents/receipts.component.ts';
import type { OpeningComponent } from './books/opening.component.ts';
import type { OpeningCorrectionComponent } from './books/opening-correction.component.ts';
import type { ReportLinesComponent } from './books/report-lines.component.ts';
import type { UnpaidComponent } from './books/unpaid.component.ts';

const contactPages = ['sales', 'purchases'].flatMap((section) =>
  ['new', ':id'].map((path) => ({
    path: `${section}/contacts/${path}`,
    title: titled('Contact'),
    loadComponent: () => import('./contacts/contact.component.ts').then((file) => file.ContactComponent),
  })),
);

const built: Record<string, Pick<Route, 'loadComponent' | 'data' | 'canDeactivate'>> = {
  'overview/summary': { loadComponent: () => import('./overview/summary.component.ts').then((file) => file.SummaryComponent) },
  'sales/invoices': { loadComponent: () => import('./documents/documents.component.ts').then((file) => file.DocumentsComponent), data: { kind: 'sales' } },
  'purchases/bills': { loadComponent: () => import('./documents/documents.component.ts').then((file) => file.DocumentsComponent), data: { kind: 'purchases' } },
  'sales/held': { loadComponent: () => import('./sales/held.component.ts').then((file) => file.HeldInvoicesComponent) },
  'sales/contacts': { loadComponent: () => import('./contacts/contacts.component.ts').then((file) => file.ContactsComponent) },
  'purchases/contacts': { loadComponent: () => import('./contacts/contacts.component.ts').then((file) => file.ContactsComponent) },
  'settings/chart': { loadComponent: () => import('./books/chart.component.ts').then((file) => file.ChartComponent) },
  'settings/report-lines': {
    loadComponent: () => import('./books/report-lines.component.ts').then((file) => file.ReportLinesComponent),
    canDeactivate: [(page: ReportLinesComponent | null) => page?.mayLeave() ?? true],
  },
  'settings/opening': {
    loadComponent: () => import('./books/opening.component.ts').then((file) => file.OpeningComponent),
    canDeactivate: [(page: OpeningComponent | null) => page?.mayLeave() ?? true],
  },
  'settings/unpaid': {
    loadComponent: () => import('./books/unpaid.component.ts').then((file) => file.UnpaidComponent),
    canDeactivate: [(page: UnpaidComponent | null) => page?.mayLeave() ?? true],
  },
  'settings/journals': { loadComponent: () => import('./journals/journals.component.ts').then((file) => file.JournalsComponent) },
  'settings/business': {
    loadComponent: () => import('./settings/business.component.ts').then((file) => file.BusinessComponent),
    canDeactivate: [(page: BusinessComponent | null) => page?.mayLeave() ?? true],
  },
  'settings/invoices': {
    loadComponent: () => import('./settings/invoice-settings.component.ts').then((file) => file.InvoiceSettingsComponent),
    canDeactivate: [(page: InvoiceSettingsComponent | null) => page?.mayLeave() ?? true],
  },
  'settings/payroll': { loadComponent: () => import('./books/pay-accounts.component.ts').then((file) => file.PayAccountsComponent) },
  'purchases/pay-runs': { loadComponent: () => import('./pay-runs/pay-runs.component.ts').then((file) => file.PayRunsComponent) },
  'settings/gst': { loadComponent: () => import('./tax/registration.component.ts').then((file) => file.TaxRegistrationComponent) },
  'settings/close': { loadComponent: () => import('./books/close.component.ts').then((file) => file.CloseBooksComponent) },
  'settings/rates': { loadComponent: () => import('./rates/rates.component.ts').then((file) => file.RatesComponent) },
  'settings/assets': { loadComponent: () => import('./books/assets.component.ts').then((file) => file.AssetsComponent) },
  'settings/gateways': { loadComponent: () => import('./books/gateways.component.ts').then((file) => file.GatewaysComponent) },
  'settings/assistants': { loadComponent: () => import('./assistants/assistants.component.ts').then((file) => file.AssistantsComponent) },
  'bank/accounts': { loadComponent: () => import('./bank/accounts.component.ts').then((file) => file.BankAccountsComponent) },
  'bank/imports': { loadComponent: () => import('./bank/upload.component.ts').then((file) => file.BankUploadComponent) },
  'bank/lines': { loadComponent: () => import('./bank/lines.component.ts').then((file) => file.BankLinesComponent) },
  'bank/waiting': { loadComponent: () => import('./bank/waiting.component.ts').then((file) => file.WaitingComponent) },
  'tax/return': { loadComponent: () => import('./tax/return.component.ts').then((file) => file.ReturnComponent) },
  'tax/account': { loadComponent: () => import('./tax/account.component.ts').then((file) => file.TaxAccountComponent) },
  'reports/compare': { loadComponent: () => import('./reports/compare.component.ts').then((file) => file.CompareComponent) },
  'reports/balance-sheet': { loadComponent: () => import('./reports/balance-sheet.component.ts').then((file) => file.BalanceSheetComponent) },
  'reports/owed-by-age': { loadComponent: () => import('./reports/owed.component.ts').then((file) => file.OwedComponent) },
  'reports/bank-reconciliation': { loadComponent: () => import('./reports/bank-reconciliation.component.ts').then((file) => file.BankReconciliationComponent) },
  'reports/cash-months': { loadComponent: () => import('./reports/cash-months.component.ts').then((file) => file.CashMonthsComponent) },
  'reports/sales-and-spending': { loadComponent: () => import('./reports/party-totals.component.ts').then((file) => file.PartyTotalsComponent) },
  'reports/currency-position': { loadComponent: () => import('./reports/fx-position.component.ts').then((file) => file.FxPositionComponent) },
  'reports/year-end': { loadComponent: () => import('./reports/year-end.component.ts').then((file) => file.YearEndComponent) },
  'reports/profit': { loadComponent: () => import('./reports/profit.component.ts').then((file) => file.ProfitComponent) },
  'reports/trial-balance': { loadComponent: () => import('./reports/trial-balance.component.ts').then((file) => file.TrialBalanceComponent) },
};

export const pageRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'overview/summary' },
  ...menu.flatMap((section) => [
    { path: section.id, pathMatch: 'full' as const, redirectTo: section.pages[0]?.path ?? '' },
    ...section.pages.map((page) => ({
      path: page.path,
      title: titled(page.label),
      ...built[page.path],
    })),
  ]),
  {
    path: 'account',
    title: titled('Your account'),
    loadComponent: () => import('./settings/authenticator.component.ts').then((file) => file.AuthenticatorComponent),
  },
  { path: 'settings/authenticator', redirectTo: 'account' },
  {
    path: 'assistants/allow/:id',
    title: titled('Allow an assistant'),
    loadComponent: () => import('./assistants/consent.component.ts').then((file) => file.ConsentComponent),
  },
  {
    path: 'assistants/more/:id',
    title: titled('Allow more'),
    loadComponent: () => import('./assistants/more.component.ts').then((file) => file.AllowMoreComponent),
  },
  {
    path: 'overview/refused',
    title: titled('Refused bookings'),
    loadComponent: () => import('./overview/refused.component.ts').then((file) => file.RefusedBookingsComponent),
  },
  {
    path: 'purchases/pay-runs/:id',
    title: titled('Pay run'),
    loadComponent: () => import('./pay-runs/pay-run.component.ts').then((file) => file.PayRunComponent),
  },
  {
    path: 'settings/opening/correct',
    title: titled('Correct the opening balances'),
    loadComponent: () => import('./books/opening-correction.component.ts').then((file) => file.OpeningCorrectionComponent),
    canDeactivate: [(page: OpeningCorrectionComponent | null) => page?.mayLeave() ?? true],
  },
  {
    path: 'settings/journals/new',
    title: titled('Write a journal'),
    loadComponent: () => import('./journals/write.component.ts').then((file) => file.WriteJournalComponent),
  },
  {
    path: 'settings/journals/:id',
    title: titled('Journal'),
    loadComponent: () => import('./journals/journal.component.ts').then((file) => file.JournalComponent),
  },
  ...['new', 'drafts/:id'].map((path) => ({
    path: `sales/invoices/${path}`,
    title: titled(path === 'new' ? 'New invoice' : 'Change a draft invoice'),
    data: { kind: 'sales' },
    canDeactivate: [(page: InvoiceFormComponent | null) => page?.mayLeave() ?? true],
    loadComponent: () => import('./documents/invoice-form.component.ts').then((file) => file.InvoiceFormComponent),
  })),
  {
    path: 'sales/invoices/drafts/:id/approve',
    title: titled('Approve invoice'),
    data: { kind: 'sales' },
    loadComponent: () => import('./documents/invoice-approve.component.ts').then((file) => file.InvoiceApproveComponent),
  },
  {
    path: 'sales/invoices/:id',
    title: titled('Invoice'),
    data: { kind: 'sales' },
    loadComponent: () => import('./documents/document.component.ts').then((file) => file.DocumentComponent),
  },
  {
    path: 'sales/invoices/:id/credit-note',
    title: titled('Credit note'),
    data: { kind: 'sales' },
    loadComponent: () => import('./documents/credit-note.component.ts').then((file) => file.CreditNoteComponent),
  },
  {
    path: 'sales/invoices/:id/bad-debt',
    title: titled('Bad debt'),
    loadComponent: () => import('./documents/bad-debt.component.ts').then((file) => file.BadDebtComponent),
  },
  {
    path: 'purchases/bills/:id/credit-note',
    title: titled('Credit note'),
    data: { kind: 'purchases' },
    loadComponent: () => import('./documents/credit-note.component.ts').then((file) => file.CreditNoteComponent),
  },
  {
    path: 'purchases/bills/new',
    title: titled('New bill'),
    canDeactivate: [(page: BillFormComponent | null) => page?.mayLeave() ?? true],
    loadComponent: () => import('./documents/bill-form.component.ts').then((file) => file.BillFormComponent),
  },
  {
    path: 'purchases/bills/add',
    title: titled('Add receipts or bills'),
    canDeactivate: [(page: ReceiptsComponent | null) => page?.mayLeave() ?? true],
    loadComponent: () => import('./documents/receipts.component.ts').then((file) => file.ReceiptsComponent),
  },
  {
    path: 'purchases/bills/drafts/:id',
    title: titled('Draft bill'),
    loadComponent: () => import('./documents/draft.component.ts').then((file) => file.DraftComponent),
  },
  {
    path: 'purchases/bills/drafts/:id/change',
    title: titled('Change a draft bill'),
    canDeactivate: [(page: BillFormComponent | null) => page?.mayLeave() ?? true],
    loadComponent: () => import('./documents/bill-form.component.ts').then((file) => file.BillFormComponent),
  },
  {
    path: 'purchases/bills/repeats/new',
    title: titled('New repeating bill'),
    loadComponent: () => import('./documents/repeat-form.component.ts').then((file) => file.RepeatFormComponent),
  },
  {
    path: 'purchases/bills/repeats/:id',
    title: titled('Change a repeating bill'),
    loadComponent: () => import('./documents/repeat-form.component.ts').then((file) => file.RepeatFormComponent),
  },
  {
    path: 'purchases/bills/:id',
    title: titled('Bill'),
    data: { kind: 'purchases' },
    loadComponent: () => import('./documents/document.component.ts').then((file) => file.DocumentComponent),
  },
  {
    path: 'reports/account-lines',
    title: titled('Account lines'),
    loadComponent: () => import('./reports/account-lines.component.ts').then((file) => file.AccountLinesComponent),
  },
  {
    path: 'reports/customer-statement',
    title: titled('Statement'),
    loadComponent: () => import('./reports/customer-statement.component.ts').then((file) => file.CustomerStatementComponent),
  },
  {
    path: 'tax/return/:id',
    title: titled('Recorded GST return'),
    loadComponent: () => import('./tax/filed.component.ts').then((file) => file.FiledReturnComponent),
  },
  { path: 'tax/returns/:id', redirectTo: 'tax/return/:id' },
  ...contactPages,
  { path: '**', title: titled('Page not found'), component: NotFoundComponent },
];
