import { signal } from '@angular/core';
import { routes, type WaitingReceipt, type WaitingReceipts } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import { ApiError, type Api } from '../api.ts';

export type Picker =
  | { readonly kind: 'closed' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problem: string }
  | ({ readonly kind: 'ready'; readonly problem: string; readonly using: string; readonly shown: string } & WaitingReceipts);

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

function useProblem(error: ApiError): string {
  if (error.status === 409) return 'That receipt is not waiting any more: someone wrote on it, used it or discarded it.';
  if (error.status === 404) return 'This line is no longer there.';
  if (error.status === 403) return 'You do not have permission to do that. Ask an owner of the books.';
  const outcome = error.retryable || error.status < 400 ? 'We could not tell whether that was done. Look at the files on the line.' : 'That was refused. Nothing was changed.';
  return `${outcome}${error.requestId ? ` Reference: ${error.requestId}` : ''}`;
}

const near = 3;
const dayOf = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export function nearFirst(receipts: readonly WaitingReceipt[], date: string, addedOn: (receipt: WaitingReceipt) => string): WaitingReceipt[] {
  const far = (receipt: WaitingReceipt) => Number(Math.abs(dayOf(addedOn(receipt)) - dayOf(date)) > near);
  return receipts.toSorted((one, other) => far(one) - far(other));
}

export class WaitingReceiptsStore {
  readonly #api: Api;
  readonly #line: () => string;
  readonly #state = signal<Picker>({ kind: 'closed' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: () => string) {
    this.#api = api;
    this.#line = line;
  }

  async toggle(): Promise<void> {
    if (this.#state().kind !== 'closed') return this.#state.set({ kind: 'closed' });
    await this.load();
  }

  async load(problem = ''): Promise<void> {
    this.#state.set({ kind: 'loading' });
    try {
      const found = (await this.#api.get(`/${routes.waitingReceipts}`)) as Partial<WaitingReceipts> | undefined;
      if (!Array.isArray(found?.receipts)) throw badAnswer();
      this.#state.set({ kind: 'ready', receipts: found.receipts, more: !!found.more, problem, using: '', shown: '' });
    } catch (error) {
      failure(error);
      this.#state.set({ kind: 'failed', problem: problem || 'The waiting receipts could not be loaded.' });
    }
  }

  show({ draft }: WaitingReceipt): void {
    const now = this.#state();
    if (now.kind === 'ready' && !now.using) this.#state.set({ ...now, shown: draft });
  }

  async use({ draft }: WaitingReceipt): Promise<boolean> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.using) return false;
    this.#state.set({ ...now, problem: '', using: draft });
    try {
      await this.#api.post(`/${routes.bankLineReceipts.replace(':line', encodeURIComponent(this.#line()))}`, { draft });
    } catch (error) {
      await this.load(useProblem(failure(error)));
      return false;
    }
    this.#state.set({ kind: 'closed' });
    return true;
  }
}
