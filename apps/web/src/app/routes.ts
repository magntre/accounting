import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Route, type Routes } from '@angular/router';
import { SESSION } from './services.ts';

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

export const titled = (page: string) => `${page} – Accounting`;

export const routes: Routes = [
  { path: 'signin', title: titled('Sign in'), data: { app: 'Accounting' }, canActivate: [signedOut], loadComponent: () => import('../../../../libs/web/src/sign-in.component.ts').then((file) => file.SignInComponent) },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./shell.component.ts').then((file) => file.ShellComponent),
    loadChildren: () => import('./page-routes.ts').then((file) => file.pageRoutes),
  },
];
