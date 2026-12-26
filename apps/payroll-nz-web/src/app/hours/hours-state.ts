import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { approvable, entryOf, hoursProblem, type Week } from './hours.ts';

export type Picked = { readonly employmentId: string; readonly date: string };

export type HoursState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reference: string }
  | { readonly kind: 'ready'; readonly week: Week; readonly picked: Picked | undefined; readonly problem: string; readonly busy: boolean };

export function editing(state: HoursState) {
  if (state.kind !== 'ready') return undefined;
  const row = state.week.rows.find(({ employmentId }) => employmentId === state.picked?.employmentId);
  const cell = row?.cells.find(({ date }) => date === state.picked?.date);
  return row && cell?.mayEnter ? { row, cell } : undefined;
}

export class HoursStore {
  readonly #api: Api;
  readonly #state = signal<HoursState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #day: string | undefined;
  #asked = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  load(day: string | undefined = this.#day): Promise<void> {
    this.#day = day;
    this.#state.set({ kind: 'loading' });
    return this.#read('', undefined);
  }

  pick(picked: Picked | undefined): void {
    const now = this.#state();
    if (now.kind === 'ready' && !now.busy) this.#state.set({ ...now, picked, problem: '' });
  }

  async save(ordinary: string, overtime: string): Promise<void> {
    const now = this.#state();
    const at = editing(now);
    if (now.kind !== 'ready' || !at) return;
    const entry = entryOf(at.row.employmentId, at.cell, ordinary, overtime);
    if (!entry) this.#state.set({ ...now, problem: 'Type hours as a number from 0 to 24, such as 7.5.' });
    else await this.#send(() => this.#api.enterHours(entry));
  }

  async approve(): Promise<void> {
    const now = this.#state();
    if (now.kind === 'ready') await this.#send(() => this.#api.approveHours(approvable(now.week.mayApprove)));
  }

  async #send(act: () => Promise<void>): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return;
    this.#state.set({ ...now, problem: '', busy: true });
    try {
      await act();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return this.#read(hoursProblem(error), now.picked);
    }
    return this.#read('', undefined);
  }

  async #read(problem: string, picked: Picked | undefined): Promise<void> {
    const asked = ++this.#asked;
    try {
      const week = await this.#api.hours(this.#day);
      if (asked === this.#asked) this.#state.set({ kind: 'ready', week, picked, problem, busy: false });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (asked === this.#asked) this.#state.set({ kind: 'failed', reference: error.requestId });
    }
  }
}
