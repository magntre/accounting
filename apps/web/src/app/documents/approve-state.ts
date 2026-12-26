import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { notApproved, type NotApproved } from './approve-texts.ts';
import { approveDraft, approving, type BillDraft } from './drafts-api.ts';

export type Asked = { readonly bill: string } | 'gone' | 'here';

export class ApproveStore {
  readonly #api: Api;
  readonly #unsaid = signal(false);
  readonly #sending = signal(false);
  readonly #refusal = signal<NotApproved | null>(null);
  readonly supply = signal('');
  readonly note = signal('');
  readonly unsaid = this.#unsaid.asReadonly();
  readonly sending = this.#sending.asReadonly();
  readonly refusal = this.#refusal.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  async approve(draft: BillDraft, dated: string, anyway: boolean): Promise<Asked> {
    const note = this.note().trim();
    this.#unsaid.set(anyway && !note);
    if (this.unsaid()) return 'here';
    const asked = approving(draft.revision, this.supply(), anyway ? note : null);
    this.#sending.set(true);
    try {
      return { bill: await approveDraft(this.#api, draft.id, asked) };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) return 'gone';
      this.#refusal.set(notApproved(error, { currency: draft.currency, dated }));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
