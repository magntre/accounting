import { computed, signal } from '@angular/core';
import type { InvoiceDraft } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { lockChanged, notApproved, unplanned, type Looked, type NotApproved, type Preview } from './approve-texts.ts';
import { approveInvoiceDraft, oneInvoiceDraft, planInvoiceDraft, type InvoiceShown } from './invoice-drafts-api.ts';

type Draft =
  | { readonly kind: 'loading' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly reference: string }
  | { readonly kind: 'ready'; readonly draft: InvoiceDraft };

export class InvoiceApproveStore {
  readonly #api: Api;
  readonly #id: string;
  readonly #dated: (date: string | null) => string;
  readonly #draft = signal<Draft>({ kind: 'loading' });
  readonly #preview = signal<Preview<InvoiceShown>>({ kind: 'asking' });
  readonly #refusal = signal<NotApproved | null>(null);
  readonly #sending = signal(false);
  readonly draft = this.#draft.asReadonly();
  readonly preview = this.#preview.asReadonly();
  readonly refusal = this.#refusal.asReadonly();
  readonly sending = this.#sending.asReadonly();

  readonly plan = computed(() => {
    if (this.#refusal()?.changed) return undefined;
    const shown = this.#preview();
    return shown.kind === 'ready' ? shown.plan : undefined;
  });

  constructor(api: Api, id: string, dated: (date: string | null) => string) {
    this.#api = api;
    this.#id = id;
    this.#dated = dated;
  }

  async load(): Promise<void> {
    this.#draft.set({ kind: 'loading' });
    this.#refusal.set(null);
    try {
      const draft = await oneInvoiceDraft(this.#api, this.#id);
      this.#draft.set({ kind: 'ready', draft });
      await this.#look(draft);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#draft.set(error.status === 404 ? { kind: 'gone' } : { kind: 'failed', reference: error.requestId });
    }
  }

  async again(): Promise<void> {
    const now = this.#draft();
    if (now.kind === 'ready') await this.#look(now.draft);
  }

  async approve(): Promise<string | undefined> {
    const now = this.#draft();
    const plan = this.plan();
    if (now.kind !== 'ready' || !plan || this.#sending()) return undefined;
    this.#sending.set(true);
    try {
      return await approveInvoiceDraft(this.#api, this.#id, now.draft.revision, plan.moved?.bookedOn);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) this.#draft.set({ kind: 'gone' });
      else {
        this.#refusal.set(notApproved(error, this.#looked(now.draft)));
        if (lockChanged(error)) await this.#look(now.draft);
      }
      return undefined;
    } finally {
      this.#sending.set(false);
    }
  }

  #looked({ currency, date }: InvoiceDraft): Looked {
    return { currency, dated: this.#dated(date), invoice: true };
  }

  async #look(draft: InvoiceDraft): Promise<void> {
    this.#preview.set({ kind: 'asking' });
    try {
      this.#preview.set({ kind: 'ready', plan: await planInvoiceDraft(this.#api, draft.id, draft.revision) });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) this.#draft.set({ kind: 'gone' });
      else this.#preview.set(unplanned(error, this.#looked(draft)));
    }
  }
}
