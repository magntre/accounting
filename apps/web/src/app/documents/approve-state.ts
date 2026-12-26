import { computed, signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { lockChanged, notApproved, unplanned, type NotApproved, type Preview } from './approve-texts.ts';
import { approveDraft, approving, planDraft, type BillDraft } from './drafts-api.ts';

export type Asked = { readonly bill: string } | 'gone' | 'here';

export class ApproveStore {
  readonly #api: Api;
  readonly #unsaid = signal(false);
  readonly #sending = signal(false);
  readonly #refusal = signal<NotApproved | null>(null);
  readonly #preview = signal<Preview>({ kind: 'asking' });
  #looks = 0;
  readonly preview = this.#preview.asReadonly();
  readonly supply = signal('');
  readonly note = signal('');
  readonly unsaid = this.#unsaid.asReadonly();
  readonly sending = this.#sending.asReadonly();
  readonly refusal = this.#refusal.asReadonly();

  readonly moved = computed(() => {
    const shown = this.#preview();
    return shown.kind === 'ready' ? shown.plan.moved : undefined;
  });

  readonly blocked = computed(() => this.#preview().kind === 'refused');

  constructor(api: Api) {
    this.#api = api;
  }

  chose(supply: string): void {
    this.supply.set(supply);
    this.#refusal.set(null);
  }

  async look(draft: BillDraft, dated: string): Promise<'gone' | 'here'> {
    const look = ++this.#looks;
    this.#preview.set({ kind: 'asking' });
    try {
      const plan = await planDraft(this.#api, draft.id, approving(draft.revision, this.supply(), null));
      if (look === this.#looks) this.#preview.set({ kind: 'ready', plan });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (look !== this.#looks) return 'here';
      if (error.status === 404) return 'gone';
      this.#preview.set(unplanned(error, { currency: draft.currency, dated }));
    }
    return 'here';
  }

  async approve(draft: BillDraft, dated: string, anyway: boolean): Promise<Asked> {
    const note = this.note().trim();
    this.#unsaid.set(anyway && !note);
    if (this.unsaid()) return 'here';
    const asked = approving(draft.revision, this.supply(), anyway ? note : null, this.moved()?.bookedOn);
    this.#sending.set(true);
    try {
      return { bill: await approveDraft(this.#api, draft.id, asked) };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) return 'gone';
      this.#refusal.set(notApproved(error, { currency: draft.currency, dated }));
      return lockChanged(error) ? this.look(draft, dated) : 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
