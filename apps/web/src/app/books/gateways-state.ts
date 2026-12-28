import { signal } from '@angular/core';
import { unanswered, type Api, type ApiError } from '../api.ts';
import { failure } from './books-api.ts';
import { readGateways, saveGateway, type Choice, type Gateways } from './gateways-api.ts';

export type GatewaysState = { readonly kind: 'loading' | 'failed' } | ({ readonly kind: 'ready' } & Gateways);

export type GatewaySave =
  | { readonly kind: 'idle' | 'saving' | 'saved' }
  | { readonly kind: 'failed'; readonly error: ApiError };

export class GatewaysStore {
  readonly #api: Api;
  readonly #shown = signal<GatewaysState>({ kind: 'loading' });
  readonly #save = signal<GatewaySave>({ kind: 'idle' });
  readonly shown = this.#shown.asReadonly();
  readonly saving = this.#save.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#shown.set({ kind: 'loading' });
    await this.#read();
  }

  forget(): void {
    if (this.#save().kind !== 'saving') this.#save.set({ kind: 'idle' });
  }

  async save(choice: Choice): Promise<boolean> {
    if (this.#save().kind === 'saving') return false;
    this.#save.set({ kind: 'saving' });
    let outcome: GatewaySave = { kind: 'saved' };
    try {
      await saveGateway(this.#api, choice);
    } catch (error) {
      outcome = { kind: 'failed', error: failure(error) };
    }
    await this.#read();
    const now = this.#shown();
    const held =
      now.kind === 'ready' &&
      now.gateways.some(({ gateway, currency, code }) => gateway === choice.gateway && currency === choice.currency && code === choice.code);
    if (outcome.kind === 'failed' && unanswered(outcome.error) && held) outcome = { kind: 'saved' };
    this.#save.set(outcome);
    return outcome.kind === 'saved';
  }

  async #read(): Promise<void> {
    try {
      this.#shown.set({ kind: 'ready', ...(await readGateways(this.#api)) });
    } catch (error) {
      failure(error);
      this.#shown.set({ kind: 'failed' });
    }
  }
}
