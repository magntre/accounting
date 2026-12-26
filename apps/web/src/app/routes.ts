import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Route, type Routes } from '@angular/router';
import { menu } from './menu.ts';
import { NotFoundComponent } from './pages.component.ts';
import { SESSION } from './services.ts';

const contactPages = ['sales', 'purchases'].flatMap((section) =>
  ['new', ':id'].map((path) => ({
    path: `${section}/contacts/${path}`,
    title: 'Contact – Accounting',
    loadComponent: () => import('./contacts/contact.component.ts').then((file) => file.ContactComponent),
  })),
);

const signedIn: CanActivateFn = async (_, { url }) => {
  const router = inject(Router);
  const state = await inject(SESSION).load();
  if (state.kind !== 'signed-out') return true;
  return router.createUrlTree(['/signin'], url.startsWith('/assistants/allow/') ? { queryParams: { page: url } } : {});
};

const signedOut: CanActivateFn = async () => {
  const router = inject(Router);
  const state = await inject(SESSION).load();
  return state.kind === 'signed-in' ? router.parseUrl('/') : true;
};

const titled = (page: string) => `${page} – Accounting`;

const built: Record<string, Pick<Route, 'loadComponent' | 'data'>> = {
  'overview/summary': { loadComponent: () => import('./overview/summary.component.ts').then((file) => file.SummaryComponent) },
  'sales/invoices': { loadComponent: () => import('./documents/documents.component.ts').then((file) => file.DocumentsComponent), data: { kind: 'sales' } },
  'purchases/bills': { loadComponent: () => import('./documents/documents.component.ts').then((file) => file.DocumentsComponent), data: { kind: 'purchases' } },
  'sales/held': { loadComponent: () => import('./sales/held.component.ts').then((file) => file.HeldInvoicesComponent) },
  'sales/contacts': { loadComponent: () => import('./contacts/contacts.component.ts').then((file) => file.ContactsComponent) },
  'purchases/contacts': { loadComponent: () => import('./contacts/contacts.component.ts').then((file) => file.ContactsComponent) },
  'settings/chart': { loadComponent: () => import('./books/chart.component.ts').then((file) => file.ChartComponent) },
  'settings/opening': { loadComponent: () => import('./books/opening.component.ts').then((file) => file.OpeningComponent) },
  'settings/journals': { loadComponent: () => import('./journals/journals.component.ts').then((file) => file.JournalsComponent) },
  'settings/assistants': { loadComponent: () => import('./assistants/assistants.component.ts').then((file) => file.AssistantsComponent) },
  'bank/accounts': { loadComponent: () => import('./bank/accounts.component.ts').then((file) => file.BankAccountsComponent) },
  'bank/imports': { loadComponent: () => import('./bank/upload.component.ts').then((file) => file.BankUploadComponent) },
  'bank/lines': { loadComponent: () => import('./bank/lines.component.ts').then((file) => file.BankLinesComponent) },
  'tax/return': { loadComponent: () => import('./tax/return.component.ts').then((file) => file.ReturnComponent) },
  'reports/balance-sheet': { loadComponent: () => import('./reports/balance-sheet.component.ts').then((file) => file.BalanceSheetComponent) },
  'reports/owed-by-age': { loadComponent: () => import('./reports/owed.component.ts').then((file) => file.OwedComponent) },
  'reports/profit': { loadComponent: () => import('./reports/profit.component.ts').then((file) => file.ProfitComponent) },
  'reports/trial-balance': { loadComponent: () => import('./reports/trial-balance.component.ts').then((file) => file.TrialBalanceComponent) },
};

export const routes: Routes = [
  { path: 'signin', title: titled('Sign in'), data: { app: 'Accounting' }, canActivate: [signedOut], loadComponent: () => import('../../../../libs/web/src/sign-in.component.ts').then((file) => file.SignInComponent) },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./shell.component.ts').then((file) => file.ShellComponent),
    children: [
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
        path: 'overview/refused',
        title: titled('Refused bookings'),
        loadComponent: () => import('./overview/refused.component.ts').then((file) => file.RefusedBookingsComponent),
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
      {
        path: 'sales/invoices/:id',
        title: titled('Invoice'),
        data: { kind: 'sales' },
        loadComponent: () => import('./documents/document.component.ts').then((file) => file.DocumentComponent),
      },
      {
        path: 'purchases/bills/drafts/:id',
        title: titled('Draft bill'),
        loadComponent: () => import('./documents/draft.component.ts').then((file) => file.DraftComponent),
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
        path: 'tax/return/:id',
        title: titled('Recorded GST return'),
        loadComponent: () => import('./tax/filed.component.ts').then((file) => file.FiledReturnComponent),
      },
      { path: 'tax/returns/:id', redirectTo: 'tax/return/:id' },
      ...contactPages,
      { path: '**', title: titled('Page not found'), component: NotFoundComponent },
    ],
  },
];
