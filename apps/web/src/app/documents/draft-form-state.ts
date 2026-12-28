import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { contactPage } from '../contacts/contacts-api.ts';
import { choices as journalChoices, type JournalChoices } from '../journals/journals-api.ts';
import { documentsProblem } from './documents-view.ts';
import type { DraftBooks } from './draft-view.ts';
import { changedLine, emptyLine, type Choices, type LineText } from './repeat-draft.ts';

export type Opened = { readonly kind: 'loading' } | { readonly kind: 'closed'; readonly words: string } | { readonly kind: 'failed'; readonly words: string } | { readonly kind: 'ready'; readonly choices: Choices };

export type Saving = { readonly kind: 'writing'; readonly problem?: string; readonly saved?: string } | { readonly kind: 'sending' };

export type Shown<Text> = { readonly text: Text; readonly choices: Choices };

export type Stored<Text> = (Shown<Text> & { readonly revision: number }) | { readonly closed: string };

export function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export const referenced = (words: string, { requestId }: ApiError) => (requestId ? `${words} Reference: ${requestId}` : words);

export function refusalWords(error: ApiError, notAllowed: string): string {
  if (error.status === 409) return 'This was saved already, as it was before your last change.';
  if (error.status === 403) return notAllowed;
  if (error.status === 0 || error.status >= 500) return referenced('The app did not answer as it should. It may or may not have been saved: saving it again unchanged is safe.', error);
  return referenced('This was not saved. Check what is written and save again.', error);
}

const newer = 'This draft was changed while you were here, by someone else or a program. What was saved is shown now. What you had typed was not saved.';

const undiscarded = 'The app did not answer as it should. The draft may or may not have been discarded: discarding it again is safe.';

export abstract class DraftFormStore<Text extends { readonly date: string; readonly lines: readonly LineText[] }, Fields> {
  protected readonly api: Api;
  protected readonly id: string;
  protected readonly editing: boolean;
  protected books: DraftBooks | undefined;
  readonly #forChoices: (choices: JournalChoices) => Choices;
  readonly #gone: string;
  readonly #opened = signal<Opened>({ kind: 'loading' });
  readonly #text;
  readonly #saving = signal<Saving>({ kind: 'writing' });
  readonly #names = signal<readonly string[]>([]);
  #revision = 0;
  #every: string | undefined;
  #choosing: Promise<void> = Promise.resolve();
  #dated = 0;
  #typed = 0;
  #keys = 1;
  #kept: Text | undefined;
  readonly opened = this.#opened.asReadonly();
  readonly text;
  readonly saving = this.#saving.asReadonly();
  protected readonly names = this.#names.asReadonly();

  constructor(api: Api, id: string, editing: boolean, empty: Text, forChoices: (choices: JournalChoices) => Choices, gone: string) {
    this.api = api;
    this.id = id;
    this.editing = editing;
    this.#forChoices = forChoices;
    this.#gone = gone;
    this.#text = signal(empty);
    this.text = this.#text.asReadonly();
  }

  protected abstract blank(books: DraftBooks): Promise<Shown<Text>>;
  protected abstract stored(books: DraftBooks): Promise<Stored<Text>>;
  protected abstract fields(text: Text, choices: Choices): Fields | string;
  protected abstract create(fields: Fields): Promise<void>;
  protected abstract update(revision: number, fields: Fields): Promise<void>;
  protected abstract problem(error: ApiError): string;

  protected async choicesOn(date: string): Promise<Choices> {
    return this.#forChoices(await journalChoices(this.api, date));
  }

  changed(): boolean {
    return this.#opened().kind === 'ready' && JSON.stringify(this.#text()) !== JSON.stringify(this.#kept);
  }

  async load(books: DraftBooks): Promise<void> {
    this.books = books;
    this.#opened.set({ kind: 'loading' });
    try {
      if (this.editing) return await this.#reopen();
      this.#show(await this.blank(books));
    } catch (error) {
      const refused = failure(error);
      this.#opened.set(this.editing && refused.status === 404 ? { kind: 'closed', words: this.#gone } : { kind: 'failed', words: referenced(documentsProblem(refused), refused) });
    }
  }

  protected write(next: (text: Text) => Text): void {
    if (this.#saving().kind === 'sending') return;
    this.#text.update(next);
    this.#saving.set({ kind: 'writing' });
  }

  protected async search(name: string): Promise<void> {
    const asked = ++this.#typed;
    const search = name.trim().toLowerCase();
    if (this.#every !== undefined && search.includes(this.#every)) return;
    this.#every = undefined;
    if (search.length < 2) return this.#names.set([]);
    const found = await contactPage(this.api, search, null).catch((error: unknown) => void failure(error));
    if (asked !== this.#typed || !found) return;
    this.#names.set(found.contacts.map((contact) => contact.name));
    if (found.next === null) this.#every = search;
  }

  protected datedTo(date: string, next: (text: Text) => Text): Promise<void> {
    this.write(next);
    const asked = ++this.#dated;
    this.#choosing = this.choicesOn(date).then(
      (choices) => {
        if (asked === this.#dated && this.#opened().kind === 'ready') this.#opened.set({ kind: 'ready', choices });
      },
      (error: unknown) => void failure(error),
    );
    return this.#choosing;
  }

  line(key: number, change: Partial<LineText>): void {
    this.write((text) => ({ ...text, lines: text.lines.map((line) => (line.key === key ? changedLine(line, change) : line)) }));
  }

  protected newLine(key: number): LineText {
    return emptyLine(key);
  }

  addLine(): number {
    const key = ++this.#keys;
    this.write((text) => ({ ...text, lines: [...text.lines, this.newLine(key)] }));
    return key;
  }

  removeLine(key: number): void {
    this.write((text) => ({ ...text, lines: text.lines.filter((line) => line.key !== key) }));
  }

  async save(): Promise<string | null> {
    if (this.#saving().kind === 'sending') return null;
    this.#saving.set({ kind: 'sending' });
    await this.#choosing.catch(() => undefined);
    const fields = this.#written(this.#text());
    if (typeof fields === 'string') {
      this.#saving.set({ kind: 'writing', problem: fields });
      return null;
    }
    try {
      if (this.editing) await this.update(this.#revision, fields);
      else await this.create(fields);
      this.#kept = this.#text();
      return this.id;
    } catch (error) {
      const refused = failure(error);
      if (this.editing && (refused.status === 409 || refused.status === 404)) return this.#overtaken(refused);
      this.#saving.set({ kind: 'writing', problem: this.problem(refused), ...(refused.status === 409 && { saved: this.id }) });
      return null;
    }
  }

  protected async away(send: () => Promise<void>): Promise<boolean> {
    if (this.#saving().kind === 'sending') return false;
    this.#saving.set({ kind: 'sending' });
    try {
      await send();
    } catch (error) {
      const refused = failure(error);
      if (refused.status !== 404) {
        const unanswered = refused.status === 0 || refused.status >= 500;
        this.#saving.set({ kind: 'writing', problem: unanswered ? referenced(undiscarded, refused) : this.problem(refused) });
        return false;
      }
    }
    this.#kept = this.#text();
    return true;
  }

  #written(text: Text): Fields | string {
    const opened = this.#opened();
    return opened.kind === 'ready' ? this.fields(text, opened.choices) : 'The page is not ready yet.';
  }

  #show({ text, choices }: Shown<Text>): void {
    this.#kept = text;
    this.#text.set(text);
    this.#keys = Math.max(1, text.lines.length);
    this.#opened.set({ kind: 'ready', choices });
  }

  async #reopen(): Promise<void> {
    const now = await this.stored(this.books!);
    if ('closed' in now) return this.#opened.set({ kind: 'closed', words: now.closed });
    this.#revision = now.revision;
    this.#show(now);
  }

  async #overtaken(refused: ApiError): Promise<null> {
    if (refused.status === 404) {
      this.#opened.set({ kind: 'closed', words: this.#gone });
      return null;
    }
    try {
      await this.#reopen();
      this.#saving.set({ kind: 'writing', problem: newer });
    } catch (error) {
      const again = failure(error);
      if (again.status === 404) this.#opened.set({ kind: 'closed', words: this.#gone });
      this.#saving.set({ kind: 'writing', problem: 'This draft was changed while you were here. Nothing was saved: open the page again to see it.' });
    }
    return null;
  }
}
