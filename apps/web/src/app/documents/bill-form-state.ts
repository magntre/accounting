import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { contactPage } from '../contacts/contacts-api.ts';
import { choices as journalChoices } from '../journals/journals-api.ts';
import { billFields, emptyBill, textOf, type BillText } from './bill-draft.ts';
import { documentPage, oneDocument } from './documents-api.ts';
import { documentsProblem } from './documents-view.ts';
import { decimalsFor, type DraftBooks } from './draft-view.ts';
import { changeDraft, createDraft, oneDraft } from './drafts-api.ts';
import { changedLine, emptyLine, forBills, type Choices, type LineText } from './repeat-draft.ts';

export type Opened = { readonly kind: 'loading' } | { readonly kind: 'closed'; readonly words: string } | { readonly kind: 'failed'; readonly words: string } | { readonly kind: 'ready'; readonly choices: Choices };

export type Saving = { readonly kind: 'writing'; readonly problem?: string; readonly saved?: string } | { readonly kind: 'sending' };

export type LastBill = { readonly number: string; readonly account: string; readonly accountName: string; readonly taxCode: string };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

const referenced = (words: string, { requestId }: ApiError) => (requestId ? `${words} Reference: ${requestId}` : words);

export function saveProblem(error: ApiError): string {
  if (error.status === 409) return 'This was saved already, as it was before your last change.';
  if (error.status === 403) return 'You are not allowed to enter bills.';
  if (error.status === 0 || error.status >= 500) return referenced('The app did not answer as it should. It may or may not have been saved: saving it again unchanged is safe.', error);
  return referenced('This was not saved. Check what is written and save again.', error);
}

const gone = 'This is no longer a draft: it was approved or discarded.';

const newer = 'This draft was changed while you were here, by someone else or a program. What was saved is shown now. What you had typed was not saved.';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export class BillFormStore {
  readonly #api: Api;
  readonly #id: string;
  readonly #editing: boolean;
  #revision = 0;
  readonly #opened = signal<Opened>({ kind: 'loading' });
  readonly #text = signal<BillText>(emptyBill(''));
  readonly #saving = signal<Saving>({ kind: 'writing' });
  readonly #suppliers = signal<readonly string[]>([]);
  readonly #last = signal<LastBill | null>(null);
  #books: DraftBooks | undefined;
  #every: string | undefined;
  #choosing: Promise<void> = Promise.resolve();
  #dated = 0;
  #typed = 0;
  #looked = 0;
  #keys = 1;
  #kept: BillText | undefined;
  readonly opened = this.#opened.asReadonly();
  readonly text = this.#text.asReadonly();
  readonly saving = this.#saving.asReadonly();
  readonly suppliers = this.#suppliers.asReadonly();
  readonly last = this.#last.asReadonly();

  constructor(api: Api, id: string = crypto.randomUUID(), editing = false) {
    this.#api = api;
    this.#id = id;
    this.#editing = editing;
  }

  get decimals(): number {
    const books = this.#books!;
    return decimalsFor(this.#text().currency, books) ?? books.decimals;
  }

  changed(): boolean {
    return this.#opened().kind === 'ready' && JSON.stringify(this.#text()) !== JSON.stringify(this.#kept);
  }

  async load(books: DraftBooks): Promise<void> {
    this.#books = books;
    this.#opened.set({ kind: 'loading' });
    try {
      if (this.#editing) return await this.#reopen();
      const choices = forBills(await journalChoices(this.#api, ''));
      this.#kept = emptyBill(books.currency);
      this.#text.set(this.#kept);
      this.#opened.set({ kind: 'ready', choices });
    } catch (error) {
      const refused = failure(error);
      this.#opened.set(this.#editing && refused.status === 404 ? { kind: 'closed', words: gone } : { kind: 'failed', words: referenced(documentsProblem(refused), refused) });
    }
  }

  change(change: Partial<Omit<BillText, 'lines' | 'supplier' | 'date'>>): void {
    this.#write((text) => ({
      ...text,
      ...change,
      ...(change.currency !== undefined && change.currency !== text.currency && { lines: text.lines.map((line) => ({ ...line, tax: null })) }),
    }));
  }

  async supplier(name: string): Promise<void> {
    this.#write((text) => ({ ...text, supplier: name }));
    this.#looked++;
    this.#last.set(null);
    const asked = ++this.#typed;
    const search = name.trim().toLowerCase();
    if (this.#every !== undefined && search.includes(this.#every)) return;
    this.#every = undefined;
    if (search.length < 2) return this.#suppliers.set([]);
    const found = await contactPage(this.#api, search, null).catch((error: unknown) => void failure(error));
    if (asked !== this.#typed || !found) return;
    this.#suppliers.set(found.contacts.map((contact) => contact.name));
    if (found.next === null) this.#every = search;
  }

  async chosen(): Promise<void> {
    const name = this.#text().supplier.trim();
    const asked = ++this.#looked;
    if (!name) return;
    try {
      const { documents } = await documentPage(this.#api, 'purchases', null, { show: 'all', search: name });
      const row = documents.find(({ party }) => same(party, name));
      if (!row) return;
      const line = (await oneDocument(this.#api, 'purchases', row.id)).lines[0];
      if (asked === this.#looked && line) this.#last.set({ number: row.number, account: line.account.code, accountName: line.account.name ?? '', taxCode: line.taxCode ?? '' });
    } catch (error) {
      failure(error);
    }
  }

  useLast(): void {
    const last = this.#last();
    const opened = this.#opened();
    if (!last || opened.kind !== 'ready') return;
    const taxCode = opened.choices.taxCodes.some(({ code }) => code === last.taxCode) ? last.taxCode : '';
    this.#write((text) => ({
      ...text,
      lines: text.lines.map((line) => (line.account ? line : changedLine(line, { account: last.account, ...(taxCode && { taxCode }) }))),
    }));
  }

  date(date: string): Promise<void> {
    this.#write((text) => ({ ...text, date }));
    const asked = ++this.#dated;
    this.#choosing = journalChoices(this.#api, date).then(
      (choices) => {
        if (asked === this.#dated && this.#opened().kind === 'ready') this.#opened.set({ kind: 'ready', choices: forBills(choices) });
      },
      (error: unknown) => void failure(error),
    );
    return this.#choosing;
  }

  line(key: number, change: Partial<LineText>): void {
    this.#write((text) => ({ ...text, lines: text.lines.map((line) => (line.key === key ? changedLine(line, change) : line)) }));
  }

  addLine(): number {
    const key = ++this.#keys;
    this.#write((text) => ({ ...text, lines: [...text.lines, emptyLine(key)] }));
    return key;
  }

  removeLine(key: number): void {
    this.#write((text) => ({ ...text, lines: text.lines.filter((line) => line.key !== key) }));
  }

  async save(): Promise<string | null> {
    if (this.#saving().kind === 'sending') return null;
    this.#saving.set({ kind: 'sending' });
    await this.#choosing.catch(() => undefined);
    const opened = this.#opened();
    const fields = opened.kind === 'ready' ? billFields(this.#text(), this.decimals, opened.choices.registered) : 'The page is not ready yet.';
    if (typeof fields === 'string') {
      this.#saving.set({ kind: 'writing', problem: fields });
      return null;
    }
    try {
      if (this.#editing) await changeDraft(this.#api, this.#id, this.#revision, fields);
      else await createDraft(this.#api, this.#id, fields);
      this.#kept = this.#text();
      return this.#id;
    } catch (error) {
      const refused = failure(error);
      if (this.#editing && (refused.status === 409 || refused.status === 404)) return this.#overtaken(refused);
      this.#saving.set({ kind: 'writing', problem: saveProblem(refused), ...(refused.status === 409 && { saved: this.#id }) });
      return null;
    }
  }

  async #reopen(): Promise<void> {
    const draft = await oneDraft(this.#api, this.#id);
    const books = this.#books!;
    const decimals = decimalsFor(draft.currency ?? books.currency, books);
    if (decimals === null) return this.#opened.set({ kind: 'closed', words: 'This draft is in a currency that cannot be changed here.' });
    const choices = forBills(await journalChoices(this.#api, draft.date ?? ''));
    this.#revision = draft.revision;
    this.#kept = textOf(draft, books.currency, decimals);
    this.#text.set(this.#kept);
    this.#keys = Math.max(1, draft.lines.length);
    this.#opened.set({ kind: 'ready', choices });
  }

  async #overtaken(refused: ApiError): Promise<null> {
    if (refused.status === 404) {
      this.#opened.set({ kind: 'closed', words: gone });
      return null;
    }
    try {
      await this.#reopen();
      this.#saving.set({ kind: 'writing', problem: newer });
    } catch (error) {
      const again = failure(error);
      if (again.status === 404) this.#opened.set({ kind: 'closed', words: gone });
      this.#saving.set({ kind: 'writing', problem: 'This draft was changed while you were here. Nothing was saved: open the page again to see it.' });
    }
    return null;
  }

  #write(next: (text: BillText) => BillText): void {
    if (this.#saving().kind === 'sending') return;
    this.#text.update(next);
    this.#saving.set({ kind: 'writing' });
  }
}
