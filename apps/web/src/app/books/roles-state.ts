import { signal } from '@angular/core';
import { unanswered, type Api, type ApiError } from '../api.ts';
import { failure, readRoles, saveRole, type RoleChoice } from './books-api.ts';

export type RolesState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly error: ApiError } | { readonly kind: 'ready'; readonly roles: readonly RoleChoice[]; readonly used: readonly string[] };

export type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving'; readonly role: string }
  | { readonly kind: 'saved'; readonly role: string }
  | { readonly kind: 'failed'; readonly role: string; readonly error: ApiError };

export class RolesStore {
  readonly #api: Api;
  readonly #roles = signal<RolesState>({ kind: 'loading' });
  readonly #save = signal<SaveState>({ kind: 'idle' });
  readonly roles = this.#roles.asReadonly();
  readonly saving = this.#save.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#roles.set({ kind: 'loading' });
    await this.#read();
  }

  async choose(role: string, code: string): Promise<boolean> {
    if (this.#save().kind === 'saving') return false;
    this.#save.set({ kind: 'saving', role });
    let outcome: SaveState = { kind: 'saved', role };
    try {
      await saveRole(this.#api, role, code);
    } catch (error) {
      outcome = { kind: 'failed', role, error: failure(error) };
    }
    await this.#read();
    const read = this.#roles();
    const held = read.kind === 'ready' && read.roles.some((each) => each.role === role && each.code === code);
    if (outcome.kind === 'failed' && unanswered(outcome.error) && held) outcome = { kind: 'saved', role };
    this.#save.set(outcome);
    return true;
  }

  async #read(): Promise<void> {
    try {
      this.#roles.set({ kind: 'ready', ...(await readRoles(this.#api)) });
    } catch (error) {
      this.#roles.set({ kind: 'failed', error: failure(error) });
    }
  }
}
