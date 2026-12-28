import { signal } from '@angular/core';
import type { BillDraftFields } from '../../../../../libs/api/src/routes.ts';
import type { ApiError, Api } from '../api.ts';
import { billFields, emptyBill, textOf, type BillText } from './bill-draft.ts';
import { documentPage, oneDocument } from './documents-api.ts';
import { DraftFormStore, failure, refusalWords, type Shown, type Stored } from './draft-form-state.ts';
import { decimalsFor, type DraftBooks } from './draft-view.ts';
import { changeDraft, createDraft, oneDraft } from './drafts-api.ts';
import { changedLine, forBills, type Choices } from './repeat-draft.ts';

export type { Opened, Saving } from './draft-form-state.ts';

export type LastBill = { readonly number: string; readonly account: string; readonly accountName: string; readonly taxCode: string };

export function saveProblem(error: ApiError): string {
  return refusalWords(error, 'You are not allowed to enter bills.');
}

const gone = 'This is no longer a draft: it was approved or discarded.';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export class BillFormStore extends DraftFormStore<BillText, BillDraftFields> {
  readonly #last = signal<LastBill | null>(null);
  #looked = 0;
  readonly suppliers = this.names;
  readonly last = this.#last.asReadonly();

  constructor(api: Api, id: string = crypto.randomUUID(), editing = false) {
    super(api, id, editing, emptyBill(''), forBills, gone);
  }

  get decimals(): number {
    const books = this.books!;
    return decimalsFor(this.text().currency, books) ?? books.decimals;
  }

  change(change: Partial<Omit<BillText, 'lines' | 'supplier' | 'date'>>): void {
    this.write((text) => ({
      ...text,
      ...change,
      ...(change.currency !== undefined && change.currency !== text.currency && { lines: text.lines.map((line) => ({ ...line, tax: null })) }),
    }));
  }

  supplier(name: string): Promise<void> {
    this.write((text) => ({ ...text, supplier: name }));
    this.#looked++;
    this.#last.set(null);
    return this.search(name);
  }

  async chosen(): Promise<void> {
    const name = this.text().supplier.trim();
    const asked = ++this.#looked;
    if (!name) return;
    try {
      const { documents } = await documentPage(this.api, 'purchases', null, { show: 'all', search: name });
      const row = documents.find(({ party, isVoid }) => !isVoid && same(party, name));
      if (!row) return;
      const line = (await oneDocument(this.api, 'purchases', row.id)).lines[0];
      if (asked === this.#looked && line) this.#last.set({ number: row.number, account: line.account.code, accountName: line.account.name ?? '', taxCode: line.taxCode ?? '' });
    } catch (error) {
      failure(error);
    }
  }

  useLast(): void {
    const last = this.#last();
    const opened = this.opened();
    if (!last || opened.kind !== 'ready') return;
    const taxCode = opened.choices.taxCodes.some(({ code }) => code === last.taxCode) ? last.taxCode : '';
    this.write((text) => ({
      ...text,
      lines: text.lines.map((line) => (line.account ? line : changedLine(line, { account: last.account, ...(taxCode && { taxCode }) }))),
    }));
  }

  date(date: string): Promise<void> {
    return this.datedTo(date, (text) => ({ ...text, date }));
  }

  protected async blank(books: DraftBooks): Promise<Shown<BillText>> {
    return { choices: await this.choicesOn(''), text: emptyBill(books.currency) };
  }

  protected async stored(books: DraftBooks): Promise<Stored<BillText>> {
    const draft = await oneDraft(this.api, this.id);
    const decimals = decimalsFor(draft.currency ?? books.currency, books);
    if (decimals === null) return { closed: 'This draft is in a currency that cannot be changed here.' };
    return { choices: await this.choicesOn(draft.date ?? ''), revision: draft.revision, text: textOf(draft, books.currency, decimals) };
  }

  protected fields(text: BillText, choices: Choices): BillDraftFields | string {
    return billFields(text, this.decimals, choices.registered);
  }

  protected create(fields: BillDraftFields): Promise<void> {
    return createDraft(this.api, this.id, fields);
  }

  protected update(revision: number, fields: BillDraftFields): Promise<void> {
    return changeDraft(this.api, this.id, revision, fields);
  }

  protected problem(error: ApiError): string {
    return saveProblem(error);
  }
}
