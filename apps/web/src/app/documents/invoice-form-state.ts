import type { InvoiceDraftFields } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { billFields, started, textOf, type BillText } from './bill-draft.ts';
import { DraftFormStore, refusalWords, type Shown, type Stored } from './draft-form-state.ts';
import { decimalsFor, type DraftBooks } from './draft-view.ts';
import { changeInvoiceDraft, createInvoiceDraft, discardInvoiceDraft, oneInvoiceDraft } from './invoice-drafts-api.ts';
import { readInvoiceSettings } from '../settings/invoice-settings-api.ts';
import { emptyLine, forSales, type Choices, type LineText } from './repeat-draft.ts';

export type InvoiceText = Pick<BillText, 'date' | 'dueDate' | 'currency' | 'reference' | 'note' | 'lines'> & { readonly customer: string; readonly moneyFrom: string };

export function paidLate(date: string, dueDate: string): boolean {
  return Date.parse(dueDate) - Date.parse(date) > 93 * 86_400_000;
}

export function dueFrom(date: string, days: number | null): string {
  const day = Date.parse(date);
  return days === null || Number.isNaN(day) ? '' : new Date(day + days * 86_400_000).toISOString().slice(0, 10);
}

const asBill = ({ customer, moneyFrom: _, ...text }: InvoiceText): BillText => ({ ...text, supplier: customer, number: '' });

const usualAccount = (accounts: Choices['accounts']) => accounts.find(({ role }) => role === 'sales')?.code ?? '';

const newLine = (key: number, account: string): LineText => ({ ...emptyLine(key), account });

const untouched = (line: LineText, usual: string) => line.account === usual && ![line.description.trim(), line.taxCode, line.taxReason, line.amount.trim(), line.tax].some(Boolean);

export function invoiceFields(typed: InvoiceText, home: string, decimals: number, registered: boolean, usual: string): InvoiceDraftFields | string {
  const text = { ...typed, lines: typed.lines.map((line) => (untouched(line, usual) ? { ...line, account: '' } : line)) };
  const written = text.reference.trim() || text.note.trim() || started(asBill({ ...text, date: '', currency: home }));
  if (!written) return 'Write something on the invoice first.';
  if (text.date && text.dueDate && text.dueDate < text.date) return 'The due date is before the invoice date.';
  const early = text.currency !== home ? text.moneyFrom : '';
  if (early && text.date && early >= text.date) return '\u201cMoney received before this date\u201d must be a day before the invoice date.';
  const fields = billFields(asBill(text), decimals, registered);
  if (typeof fields === 'string') return fields;
  const { supplier, number: _, ...rest } = fields;
  return { customer: supplier, ...rest, ...(early && { moneyFrom: early }) };
}

export function invoiceProblem(error: ApiError): string {
  return refusalWords(error, 'You are not allowed to write invoices.');
}

const gone = 'This draft is no longer here: it was discarded.';

const empty: InvoiceText = { customer: '', date: '', dueDate: '', currency: '', moneyFrom: '', reference: '', note: '', lines: [emptyLine(1)] };

export class InvoiceFormStore extends DraftFormStore<InvoiceText, InvoiceDraftFields> {
  readonly customers = this.names;
  #dueDays: number | null = null;

  constructor(api: Api, id: string = crypto.randomUUID(), editing = false) {
    super(api, id, editing, empty, forSales, gone);
  }

  get decimals(): number {
    const books = this.books!;
    return decimalsFor(this.text().currency, books) ?? books.decimals;
  }

  change(change: Partial<Pick<InvoiceText, 'dueDate' | 'currency' | 'moneyFrom' | 'reference' | 'note'>>): void {
    this.write((text) => ({
      ...text,
      ...change,
      ...(change.currency !== undefined && change.currency !== text.currency && { lines: text.lines.map((line) => ({ ...line, tax: null })) }),
    }));
  }

  customer(name: string): Promise<void> {
    this.write((text) => ({ ...text, customer: name }));
    return this.search(name);
  }

  date(date: string): Promise<void> {
    return this.datedTo(date, (text) => ({ ...text, date, dueDate: !text.dueDate || text.dueDate === dueFrom(text.date, this.#dueDays) ? dueFrom(date, this.#dueDays) : text.dueDate }));
  }

  discard(): Promise<boolean> {
    return this.away(() => discardInvoiceDraft(this.api, this.id));
  }

  protected override newLine(key: number): LineText {
    const now = this.opened();
    return newLine(key, now.kind === 'ready' ? usualAccount(now.choices.accounts) : '');
  }

  async #usualDays(): Promise<number | null> {
    try {
      this.#dueDays = (await readInvoiceSettings(this.api)).dueDays;
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'forbidden') throw error;
      this.#dueDays = null;
    }
    return this.#dueDays;
  }

  protected async blank(books: DraftBooks): Promise<Shown<InvoiceText>> {
    const [choices, days] = await Promise.all([this.choicesOn(books.today), this.#usualDays()]);
    return { choices, text: { ...empty, currency: books.currency, date: books.today, dueDate: dueFrom(books.today, days), lines: [newLine(1, usualAccount(choices.accounts))] } };
  }

  protected async stored({ currency, decimals }: DraftBooks): Promise<Stored<InvoiceText>> {
    const draft = await oneInvoiceDraft(this.api, this.id);
    const places = decimalsFor(draft.currency ?? currency, { currency, decimals });
    if (places === null) return { closed: 'This draft is in a currency that cannot be changed here.' };
    const { supplier: _, number: __, ...text } = textOf({ ...draft, supplier: null, number: null }, currency, places);
    const [choices] = await Promise.all([this.choicesOn(draft.date ?? ''), this.#usualDays()]);
    const lines = draft.lines.length ? text.lines : [newLine(1, usualAccount(choices.accounts))];
    return { choices, revision: draft.revision, text: { customer: draft.customer ?? '', moneyFrom: draft.moneyFrom ?? '', ...text, lines } };
  }

  protected fields(text: InvoiceText, choices: Choices): InvoiceDraftFields | string {
    return invoiceFields(text, this.books!.currency, this.decimals, choices.registered, usualAccount(choices.accounts));
  }

  protected create(fields: InvoiceDraftFields): Promise<void> {
    return createInvoiceDraft(this.api, this.id, fields);
  }

  protected update(revision: number, fields: InvoiceDraftFields): Promise<void> {
    return changeInvoiceDraft(this.api, this.id, revision, fields);
  }

  protected problem(error: ApiError): string {
    return invoiceProblem(error);
  }
}
