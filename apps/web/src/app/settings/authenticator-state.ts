import { signal } from '@angular/core';
import { clock } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { authenticator, confirm, enrol, lock, unlock, type Authenticator, type Enrolment } from './authenticator-api.ts';
import { codeProblem } from './authenticator-texts.ts';

export type AuthenticatorView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly state: Authenticator };

export type AuthenticatorStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'refused'; readonly words: string }
  | { readonly kind: 'done'; readonly words: string };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class AuthenticatorStore {
  readonly #api: Api;
  readonly #timeZone: () => string;
  readonly #view = signal<AuthenticatorView>({ kind: 'loading' });
  readonly #step = signal<AuthenticatorStep>({ kind: 'idle' });
  readonly #enrolment = signal<Enrolment | null>(null);
  readonly #replaced = signal(false);
  readonly view = this.#view.asReadonly();
  readonly step = this.#step.asReadonly();
  readonly enrolment = this.#enrolment.asReadonly();
  readonly replaced = this.#replaced.asReadonly();

  constructor(api: Api, timeZone: () => string) {
    this.#api = api;
    this.#timeZone = timeZone;
  }

  async load(): Promise<void> {
    this.#view.set({ kind: 'loading' });
    await this.refresh();
  }

  async refresh(): Promise<void> {
    try {
      this.#view.set({ kind: 'ready', state: await authenticator(this.#api) });
    } catch (error) {
      this.#view.set({ kind: 'failed', error: failure(error) });
    }
  }

  start(written: string): Promise<void> {
    return this.#send(async () => {
      this.#enrolment.set(await enrol(this.#api, typed(written)));
      return null;
    });
  }

  confirm(written: string): Promise<void> {
    const code = typed(written);
    if (!code) return this.#missing('Type the code the app shows now.');
    return this.#send(async () => {
      const replaced = await confirm(this.#api, code);
      this.#enrolment.set(null);
      if (replaced) {
        this.#replaced.set(true);
        return null;
      }
      await this.refresh();
      return 'Your authenticator is set up.';
    });
  }

  unlock(written: string): Promise<void> {
    const code = typed(written);
    if (!code) return this.#missing('Type the code the app shows now.');
    return this.#send(async () => {
      const until = await unlock(this.#api, code);
      await this.refresh();
      return `Journals are unlocked until ${clock(until, this.#timeZone())}.`;
    });
  }

  lock(): Promise<void> {
    return this.#send(async () => {
      await lock(this.#api);
      await this.refresh();
      return 'Journals are locked.';
    });
  }

  async #missing(words: string): Promise<void> {
    this.#step.set({ kind: 'refused', words });
  }

  async #send(work: () => Promise<string | null>): Promise<void> {
    if (this.#step().kind === 'sending') return;
    this.#step.set({ kind: 'sending' });
    try {
      const words = await work();
      this.#step.set(words === null ? { kind: 'idle' } : { kind: 'done', words });
    } catch (error) {
      const refused = failure(error);
      if (refused.details.some(({ code }) => code === 'not_started')) this.#enrolment.set(null);
      this.#step.set({ kind: 'refused', words: codeProblem(refused, this.#timeZone()) });
      if (refused.code === 'refused') await this.refresh();
    }
  }
}

const typed = (written: string) => written.replace(/\s/g, '');
