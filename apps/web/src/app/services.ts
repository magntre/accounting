import { inject, InjectionToken } from '@angular/core';
import { Api } from './api.ts';
import { SessionStore } from './session-state.ts';

export const API = new InjectionToken<Api>('api', {
  providedIn: 'root',
  factory: () => new Api((path, init) => fetch(path, init)),
});

export const SESSION = new InjectionToken<SessionStore>('session', {
  providedIn: 'root',
  factory: () => new SessionStore(inject(API)),
});
