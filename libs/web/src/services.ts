import { InjectionToken } from '@angular/core';
import type { Api } from './api.ts';
import type { SessionStore } from './session-state.ts';

export const API = new InjectionToken<Api>('api');

export const SESSION = new InjectionToken<SessionStore>('session');
