import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { checkCodingUndo, lineCoding, recordCodingSupplyInfo, undoCoding, withdrawCodingSupplyInfo, type Coding, type Moved } from './coding-api.ts';
import { undoProblems } from './coding-texts.ts';

export type CodedState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'open' }
  | { readonly kind: 'coded'; readonly coding: Coding; readonly moved?: Moved; readonly problems: readonly string[]; readonly busy: boolean };

export const stillBooking = (coding: Coding) => coding.state === 'pending' || coding.undo?.state === 'pending';

const standing = (coding: Coding | null): Coding | null => (!coding || coding.state === 'refused' || coding.undo?.state === 'booked' ? null : coding);

export function answered(before: Coding, now: CodedState): string {
  if (now.kind === 'open') {
    if (before.undo?.state !== 'pending') return '';
    return before.gone ? 'Taken back.' : 'Taken back. The line can be coded again.';
  }
  if (now.kind !== 'coded' || stillBooking(now.coding)) return '';
  return before.state === 'pending' && now.coding.state === 'booked' ? 'Booked.' : '';
}

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class CodedStore {
  readonly #api: Api;
  readonly #line: string;
  #key = '';
  readonly #state = signal<CodedState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: string) {
    this.#api = api;
    this.#line = line;
  }

  async load(problems: readonly string[] = []): Promise<void> {
    const now = this.#state();
    if (now.kind === 'coded') this.#state.set({ ...now, moved: undefined, busy: true });
    else this.#state.set({ kind: 'loading' });
    try {
      const coding = await lineCoding(this.#api, this.#line);
      this.#key = coding?.key ?? '';
      const shown = standing(coding ?? null);
      this.#state.set(shown ? { kind: 'coded', coding: shown, problems, busy: false } : { kind: 'open' });
    } catch (error) {
      failure(error);
      this.#state.set({ kind: 'failed' });
    }
  }

  async askAgain(): Promise<boolean> {
    const before = this.#state();
    if (before.kind !== 'coded' || before.busy) return false;
    let coding;
    try {
      coding = await lineCoding(this.#api, this.#line);
    } catch (error) {
      failure(error);
      if (this.#state() === before) this.#state.set({ ...before });
      return false;
    }
    if (this.#state() !== before) return false;
    this.#key = coding?.key ?? '';
    const shown = standing(coding ?? null);
    this.#state.set(shown ? { ...before, coding: shown } : { kind: 'open' });
    return true;
  }

  readonly holdTaxInvoice = (heldOn: string): Promise<void> => recordCodingSupplyInfo(this.#api, this.#line, this.#key, heldOn);

  readonly withdrawTaxInvoice = (): Promise<void> => withdrawCodingSupplyInfo(this.#api, this.#line, this.#key);

  async takeBack(): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'coded' || now.busy) return;
    this.#state.set({ ...now, problems: [], busy: true });
    let { moved } = now;
    let sent = false;
    try {
      if (!moved) {
        moved = await checkCodingUndo(this.#api, this.#line, now.coding.key);
        if (moved) return this.#state.set({ ...now, moved, problems: [], busy: false });
      }
      sent = true;
      await undoCoding(this.#api, this.#line, now.coding.key, moved?.bookedOn);
    } catch (error) {
      const found = failure(error);
      if (found.details.length) return this.load(undoProblems(found));
      this.#state.set({ ...now, problems: undoProblems(found, sent), busy: false });
      return;
    }
    await this.load();
  }
}
