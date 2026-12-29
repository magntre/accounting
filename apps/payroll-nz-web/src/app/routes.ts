import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { SESSION } from './services.ts';

const signedIn: CanActivateFn = async () => {
  const router = inject(Router);
  const state = await inject(SESSION).load();
  return state.kind === 'signed-out' ? router.parseUrl('/signin') : true;
};

const signedOut: CanActivateFn = async () => {
  const router = inject(Router);
  const state = await inject(SESSION).load();
  return state.kind === 'signed-in' ? router.parseUrl('/') : true;
};

const titled = (page: string) => `${page} – Payroll`;

export const routes: Routes = [
  { path: 'signin', title: titled('Sign in'), data: { app: 'Payroll' }, canActivate: [signedOut], loadComponent: () => import('../../../../libs/web/src/sign-in.component.ts').then((file) => file.SignInComponent) },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./shell.component.ts').then((file) => file.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', title: titled('Hours'), loadComponent: () => import('./hours/hours.component.ts').then((file) => file.HoursComponent) },
      { path: 'leave', title: titled('Leave'), loadComponent: () => import('./leave/leave.component.ts').then((file) => file.LeaveComponent) },
      { path: 'people', title: titled('People'), loadComponent: () => import('./people/people.component.ts').then((file) => file.PeopleComponent) },
      { path: 'person', title: titled('Person'), loadComponent: () => import('./people/person.component.ts').then((file) => file.PersonComponent) },
      { path: 'working-day', title: titled('Would the day have been worked?'), loadComponent: () => import('./working-day/working-day.component.ts').then((file) => file.WorkingDayComponent) },
      { path: 'pay-runs', title: titled('Pay runs'), loadComponent: () => import('./runs/runs.component.ts').then((file) => file.RunsComponent) },
      { path: 'pay-run', title: titled('Pay run'), loadComponent: () => import('./runs/run.component.ts').then((file) => file.RunComponent) },
      { path: 'paid-elsewhere', title: titled('Paid another way'), loadComponent: () => import('./runs/paid.component.ts').then((file) => file.PaidComponent) },
      { path: '**', title: titled('Page not found'), loadComponent: () => import('./not-found.component.ts').then((file) => file.NotFoundComponent) },
    ],
  },
];
