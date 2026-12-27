import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { confirmProposal, rejectProposal, waitingProposals, type WaitingProposal } from './coding-api.ts';
import { unrated } from '../rates/rates-texts.ts';
import { codingProblems } from './coding-texts.ts';

export interface WaitingState {
  readonly proposals: readonly WaitingProposal[] | undefined;
  readonly unread: boolean;
  readonly busy: boolean;
  readonly notice: string;
  readonly problems: readonly string[];
  readonly unrated?: readonly string[] | undefined;
}

const nothingSaid = { notice: '', problems: [], unrated: undefined };

const unknown = 'It is not known whether that was done. Look at the list: a line is never booked twice.';

export class WaitingStore {
  readonly #api: Api;
  readonly #state = signal<WaitingState>({ proposals: undefined, unread: false, busy: false, ...nothingSaid });
  readonly state = this.#state.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async load(): Promise<void> {
    this.#change({ unread: false });
    try {
      this.#change({ proposals: await waitingProposals(this.#api) });
    } catch {
      this.#change({ proposals: undefined, unread: true });
    }
  }

  confirm({ id, plan, coding }: WaitingProposal): Promise<boolean> {
    return this.#decide(() => confirmProposal(this.#api, id, plan, coding?.moved?.bookedOn), 'Confirmed. The booking is on its way to the ledger.');
  }

  reject({ id }: WaitingProposal): Promise<boolean> {
    return this.#decide(() => rejectProposal(this.#api, id), 'Rejected. Nothing was booked.');
  }

  async #decide(send: () => Promise<void>, done: string): Promise<boolean> {
    if (this.#state().busy) return false;
    this.#change({ busy: true, ...nothingSaid });
    try {
      await send();
      this.#change({ notice: done });
    } catch (error) {
      const refused = error instanceof ApiError && !error.retryable;
      this.#change({ problems: refused ? codingProblems(error, false) : [unknown], unrated: refused ? unrated(error.details) : undefined });
    }
    await this.load();
    this.#change({ busy: false });
    return true;
  }

  #change(change: Partial<WaitingState>): void {
    this.#state.update((now) => ({ ...now, ...change }));
  }
}
