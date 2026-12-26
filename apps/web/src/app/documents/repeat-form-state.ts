import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { choices as journalChoices } from '../journals/journals-api.ts';
import { oneDocument } from './documents-api.ts';
import { documentsProblem } from './documents-view.ts';
import { decimalsFor, type DraftBooks } from './draft-view.ts';
import { changedLine, emptyLine, emptyText, fieldsFrom, forBills, fromBill, fromRepeat, withFirst, type Choices, type LineText, type RepeatText } from './repeat-draft.ts';
import { changeRepeat, makeRepeat, repeatList } from './repeats-api.ts';

export type Asked = { readonly id?: string; readonly from?: string };

export type Opened =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly words: string }
  | { readonly kind: 'closed'; readonly words: string }
  | { readonly kind: 'ready'; readonly choices: Choices; readonly decimals: number };

export type FormStep =
  | { readonly kind: 'writing'; readonly problem?: string }
  | { readonly kind: 'sending' }
  | { readonly kind: 'asking'; readonly drafts: number };

const otherCurrency: Opened = { kind: 'closed', words: 'A repeating bill in this currency cannot be changed here.' };

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

const referenced = (words: string, { requestId }: ApiError) => (requestId ? `${words} Reference: ${requestId}` : words);

export const focusAfterSave = (step: FormStep): string | undefined => (step.kind === 'asking' ? '[data-back]' : undefined);

export function saveProblem(error: ApiError): string {
  const refusal = error.details[0];
  if (refusal?.code === 'repeat_too_far') return `${refusal.value} drafts would be due already, and at most 60 can be made at once. Choose a later first date.`;
  if (refusal?.code === 'no_books') return 'The books are not set up yet.';
  if (error.status === 409) return 'This was saved already, changed or stopped by someone else. Look at the list before saving again.';
  if (error.status === 403) return 'You are not allowed to change repeating bills.';
  if (error.status === 0 || error.status >= 500) return referenced('The app did not answer as it should. It may or may not have been saved: saving again here is safe.', error);
  return referenced('This was not saved. Check what is written and save again.', error);
}

export class RepeatFormStore {
  readonly #api: Api;
  readonly #id: string;
  readonly #opened = signal<Opened>({ kind: 'loading' });
  readonly #text = signal<RepeatText>(emptyText(''));
  readonly #step = signal<FormStep>({ kind: 'writing' });
  #stored: { id: string; revision: number } | undefined;
  #keys = 1;
  readonly opened = this.#opened.asReadonly();
  readonly text = this.#text.asReadonly();
  readonly step = this.#step.asReadonly();

  constructor(api: Api, id: string = crypto.randomUUID()) {
    this.#api = api;
    this.#id = id;
  }

  async load(asked: Asked, books: DraftBooks): Promise<void> {
    this.#opened.set({ kind: 'loading' });
    try {
      const choices = forBills(await journalChoices(this.#api, ''));
      let text = emptyText(books.currency);
      let decimals = books.decimals;
      if (asked.id) {
        const repeat = (await repeatList(this.#api)).find(({ id }) => id === asked.id);
        if (!repeat || repeat.stopped) return this.#opened.set({ kind: 'closed', words: repeat ? 'This repeating bill is stopped. It cannot be changed.' : 'There is no such repeating bill.' });
        const known = decimalsFor(repeat.currency ?? books.currency, books);
        if (known === null) return this.#opened.set(otherCurrency);
        decimals = known;
        text = fromRepeat(repeat, decimals);
        this.#stored = { id: repeat.id, revision: repeat.revision };
      } else if (asked.from) {
        const bill = await oneDocument(this.#api, 'purchases', asked.from);
        const known = decimalsFor(bill.currency, books);
        if (known === null) return this.#opened.set(otherCurrency);
        decimals = known;
        text = fromBill(bill, decimals, books.today);
      }
      this.#keys = text.lines.length;
      this.#text.set(text);
      this.#opened.set({ kind: 'ready', choices, decimals });
    } catch (error) {
      const refused = failure(error);
      this.#opened.set({ kind: 'failed', words: referenced(documentsProblem(refused), refused) });
    }
  }

  change(change: Partial<Omit<RepeatText, 'lines' | 'first'>>): void {
    this.#write((text) => ({ ...text, ...change }));
  }

  first(date: string): void {
    this.#write((text) => withFirst(text, date));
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

  back(): void {
    this.#write((text) => text);
  }

  async save(past = false): Promise<boolean> {
    const opened = this.#opened();
    if (opened.kind !== 'ready' || this.#step().kind === 'sending') return false;
    const fields = fieldsFrom(this.#text(), opened.choices, opened.decimals);
    if (typeof fields === 'string') {
      this.#step.set({ kind: 'writing', problem: fields });
      return false;
    }
    this.#step.set({ kind: 'sending' });
    try {
      if (this.#stored) await changeRepeat(this.#api, this.#stored.id, this.#stored.revision, fields);
      else await makeRepeat(this.#api, this.#id, fields, past);
      return true;
    } catch (error) {
      const refused = failure(error);
      const [first] = refused.details;
      this.#step.set(first?.code === 'repeat_past' ? { kind: 'asking', drafts: Number(first.value) } : { kind: 'writing', problem: saveProblem(refused) });
      return false;
    }
  }

  #write(next: (text: RepeatText) => RepeatText): void {
    if (this.#step().kind === 'sending') return;
    this.#text.update(next);
    this.#step.set({ kind: 'writing' });
  }
}
