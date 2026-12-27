import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { checkCodingUndo, lineCoding, recordCodingSupplyInfo, undoCoding, withdrawCodingSupplyInfo, type Coding, type Moved } from './coding-api.ts';
import { undoProblems } from './coding-texts.ts';

export type CodedState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'open' }
  | { readonly kind: 'coded'; readonly coding: Coding; readonly moved?: Moved; readonly problems: readonly string[]; readonly busy: boolean };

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
      const open = !coding || coding.state === 'refused' || coding.undo?.state === 'booked';
      this.#state.set(open ? { kind: 'open' } : { kind: 'coded', coding, problems, busy: false });
    } catch (error) {
      failure(error);
      this.#state.set({ kind: 'failed' });
    }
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
