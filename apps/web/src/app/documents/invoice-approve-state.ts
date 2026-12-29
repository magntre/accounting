import { computed, signal } from '@angular/core';
import type { InvoiceBuyer, InvoiceDraft } from '../../../../../libs/api/src/routes.ts';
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
  readonly #email = signal('');
  readonly #address = signal('');
  readonly #asked = signal(false);
  readonly draft = this.#draft.asReadonly();
  readonly preview = this.#preview.asReadonly();
  readonly refusal = this.#refusal.asReadonly();
  readonly sending = this.#sending.asReadonly();
  readonly email = this.#email.asReadonly();
  readonly address = this.#address.asReadonly();
  readonly asked = this.#asked.asReadonly();

  readonly buyer = computed<InvoiceBuyer | undefined>(() => {
    const email = this.#email().trim();
    const addressLines = this.#address().split('\n').map((line) => line.trim()).filter(Boolean);
    return email || addressLines.length ? { email, addressLines } : undefined;
  });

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

  typeEmail(value: string): void {
    this.#email.set(value);
  }

  typeAddress(value: string): void {
    this.#address.set(value);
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
    this.#refusal.set(null);
    if (now.kind === 'ready') await this.#look(now.draft);
  }

  async approve(): Promise<string | undefined> {
    const now = this.#draft();
    const plan = this.plan();
    if (now.kind !== 'ready' || !plan || this.#sending()) return undefined;
    this.#sending.set(true);
    try {
      return await approveInvoiceDraft(this.#api, this.#id, now.draft.revision, plan.moved?.bookedOn, this.buyer());
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) this.#draft.set({ kind: 'gone' });
      else {
        const refusal = notApproved(error, this.#looked(now.draft));
        this.#refusal.set(refusal);
        if (refusal.asks) this.#asked.set(true);
        if (lockChanged(error)) await this.#look(now.draft);
      }
      return undefined;
    } finally {
      this.#sending.set(false);
    }
  }

  #looked({ currency, date, moneyFrom }: InvoiceDraft): Looked {
    return { currency, dated: this.#dated(moneyFrom ?? date), invoice: true };
  }

  async #look(draft: InvoiceDraft): Promise<void> {
    this.#preview.set({ kind: 'asking' });
    try {
      this.#preview.set({ kind: 'ready', plan: await planInvoiceDraft(this.#api, draft.id, draft.revision, this.buyer()) });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) this.#draft.set({ kind: 'gone' });
      else {
        const refused = unplanned(error, this.#looked(draft));
        this.#preview.set(refused);
        if (refused.kind === 'refused' && refused.asks) this.#asked.set(true);
      }
    }
  }
}
