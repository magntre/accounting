import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { oneContact, saveContact, type ContactDetail, type ContactDetails } from './contacts-api.ts';
import { contactsProblem } from './contacts-state.ts';

type Contact =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'new' }
  | { readonly kind: 'ready'; readonly contact: ContactDetail };

export type Problem = { readonly words: string; readonly other: string; readonly stale: boolean };

export type Typed = Record<'name' | 'email' | 'country' | 'address' | 'taxNumber', string>;

const fields: Readonly<Record<string, string>> = {
  name: 'Give a name of up to 200 characters.',
  email: 'The email address is too long or has a character that cannot be used.',
  country: 'Give the country as two capital letters, such as NZ, or leave it empty.',
  addressLines: 'The address can have up to 6 lines of 200 characters.',
  taxNumber: 'The GST or tax number can have up to 30 characters.',
};

export const detailsOf = ({ name, email, country, address, taxNumber }: Typed): ContactDetails => ({
  name: name.trim(),
  email: email.trim(),
  country: country.trim().toUpperCase(),
  addressLines: address.split('\n').map((line) => line.trim()).filter(Boolean),
  taxNumber: taxNumber.trim(),
});

export function savingProblem(error: ApiError): Problem {
  const [detail] = error.details;
  const problem = (words: string, other = '', stale = false) => ({ words, other, stale });
  if (detail?.code === 'contact_changed') return problem('This contact has changed since you opened it, so this save was not made.', '', true);
  if (detail?.code === 'from_sender') return problem('Another system now sends this contact, so it is changed there. Nothing was saved.', '', true);
  if (detail?.code === 'contact_exists') return problem('There is already a contact with this name.', detail.value);
  if (detail?.code === 'bad_contact') return problem(fields[detail.column ?? ''] ?? 'Something in the form is not valid. Nothing was saved.');
  if (error.status === 403) return problem('You are not allowed to change contacts.');
  if (error.status === 0) return problem('The app did not answer, so it may not have been saved. Try again.');
  return problem('The contact could not be saved. Try again.');
}

export const contactProblem = (error: ApiError) => (error.status === 404 ? 'This contact is not in the books.' : contactsProblem(error));

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class ContactStore {
  readonly #api: Api;
  #id: string | null;
  #turn = 0;
  readonly #now = signal<Contact>({ kind: 'loading' });
  readonly #saving = signal(false);
  readonly #problem = signal<(Problem & { readonly requestId: string }) | null>(null);
  readonly now = this.#now.asReadonly();
  readonly saving = this.#saving.asReadonly();
  readonly problem = this.#problem.asReadonly();

  constructor(api: Api, id: string | null) {
    this.#api = api;
    this.#id = id;
  }

  open(id: string | null): Promise<void> {
    this.#id = id;
    return this.load();
  }

  async load(): Promise<void> {
    const id = this.#id;
    const turn = ++this.#turn;
    this.#problem.set(null);
    if (id === null) return this.#now.set({ kind: 'new' });
    this.#now.set({ kind: 'loading' });
    try {
      const contact = await oneContact(this.#api, id);
      if (turn === this.#turn) this.#now.set({ kind: 'ready', contact });
    } catch (error) {
      if (turn === this.#turn) this.#now.set({ kind: 'failed', error: failure(error) });
    }
  }

  close(): void {
    this.#turn++;
  }

  async save(typed: Typed): Promise<string | null> {
    const now = this.#now();
    const turn = this.#turn;
    if (this.#saving() || (now.kind !== 'new' && now.kind !== 'ready')) return null;
    this.#saving.set(true);
    this.#problem.set(null);
    try {
      const saved = await saveContact(this.#api, detailsOf(typed), now.kind === 'ready' ? now.contact : null);
      return turn === this.#turn ? saved : null;
    } catch (error) {
      const failed = failure(error);
      if (turn === this.#turn) this.#problem.set({ ...savingProblem(failed), requestId: failed.details.length ? '' : failed.requestId });
      return null;
    } finally {
      this.#saving.set(false);
    }
  }
}
