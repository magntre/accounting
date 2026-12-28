import { signal } from '@angular/core';
import type { Api, ApiError } from '../api.ts';
import { failure } from '../books/books-api.ts';
import { readInvoiceSettings, saveInvoiceSettings, type InvoiceSettings } from './invoice-settings-api.ts';

export type SettingsText = { readonly address: string; readonly email: string; readonly phone: string; readonly website: string; readonly prefix: string; readonly dueDays: string };

export type SettingsState = { readonly kind: 'loading' | 'failed' } | { readonly kind: 'ready'; readonly text: SettingsText };

export type SettingsSave = { readonly kind: 'idle' | 'saving' | 'saved' } | { readonly kind: 'failed'; readonly words: string };

const refusals: Record<string, string> = {
  addressLines: 'An address is at most 6 lines of 200 characters.',
  email: 'The email is at most 254 characters.',
  email_form: 'This does not look like an email address.',
  phone: 'The phone number is at most 50 characters.',
  website: 'The website is at most 200 characters.',
  prefix: 'The start of the number is up to 20 letters, digits, dots, slashes or hyphens, without spaces.',
  dueDays: 'Days until due are a whole number from 0 to 365.',
};

export function settingsProblem(error: ApiError): string {
  const code = error.details[0]?.code;
  if (code && Object.hasOwn(refusals, code)) return refusals[code]!;
  if (error.status === 403) return 'You are not allowed to change these settings.';
  if (error.retryable) return 'We could not tell whether it was saved. Press Save again: saving the same twice does no harm.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export function settingsText({ addressLines, dueDays, ...rest }: InvoiceSettings): SettingsText {
  return { ...rest, address: addressLines.join('\n'), dueDays: String(dueDays) };
}

export function typedSettings({ address, dueDays, ...rest }: SettingsText): InvoiceSettings | string {
  const addressLines = address.split('\n').map((line) => line.trim()).filter(Boolean);
  if (addressLines.length > 6) return refusals['addressLines']!;
  const email = rest.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) return refusals['email_form']!;
  if (!/^\d{1,3}$/.test(dueDays.trim()) || Number(dueDays) > 365) return refusals['dueDays']!;
  return { ...rest, addressLines, dueDays: Number(dueDays) };
}

export class InvoiceSettingsStore {
  readonly #api: Api;
  readonly #shown = signal<SettingsState>({ kind: 'loading' });
  readonly #save = signal<SettingsSave>({ kind: 'idle' });
  #stored = '';
  readonly shown = this.#shown.asReadonly();
  readonly saving = this.#save.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#shown.set({ kind: 'loading' });
    try {
      this.#ready(await readInvoiceSettings(this.#api));
    } catch (error) {
      failure(error);
      this.#shown.set({ kind: 'failed' });
    }
  }

  write(change: Partial<SettingsText>): void {
    const now = this.#shown();
    if (now.kind !== 'ready') return;
    this.#shown.set({ kind: 'ready', text: { ...now.text, ...change } });
    if (this.#save().kind !== 'saving') this.#save.set({ kind: 'idle' });
  }

  changed(): boolean {
    const now = this.#shown();
    return now.kind === 'ready' && JSON.stringify(now.text) !== this.#stored;
  }

  async save(): Promise<void> {
    const now = this.#shown();
    if (now.kind !== 'ready' || this.#save().kind === 'saving') return;
    const given = typedSettings(now.text);
    if (typeof given === 'string') return this.#save.set({ kind: 'failed', words: given });
    this.#save.set({ kind: 'saving' });
    try {
      this.#ready(await saveInvoiceSettings(this.#api, given));
      this.#save.set({ kind: 'saved' });
    } catch (error) {
      this.#save.set({ kind: 'failed', words: settingsProblem(failure(error)) });
    }
  }

  #ready(settings: InvoiceSettings): void {
    const text = settingsText(settings);
    this.#stored = JSON.stringify(text);
    this.#shown.set({ kind: 'ready', text });
  }
}
