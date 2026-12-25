import { inject, type InjectionToken, type Provider } from '@angular/core';
import * as shared from '../../../../libs/web/src/services.ts';
import { SessionStore } from '../../../../libs/web/src/session-state.ts';
import { Api, type Session } from './api.ts';

export const API = shared.API as InjectionToken<Api>;

export const SESSION = shared.SESSION as InjectionToken<SessionStore<Session>>;

export const services: Provider[] = [
  { provide: API, useFactory: () => new Api((path, init) => fetch(path, init)) },
  { provide: SESSION, useFactory: () => new SessionStore(inject(API)) },
];
