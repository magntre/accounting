import type { TaxPeriod } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { bankAccounts, bankLines, type BankAccount } from '../bank/bank-api.ts';
import { failure } from '../books/books-api.ts';
import { heldInvoices } from '../sales/held-api.ts';
import { taxReturns } from '../tax/return-api.ts';

export interface Waiting {
  readonly path: string;
  readonly account?: string;
  readonly text: string;
  readonly late: boolean;
}

export interface Summary {
  readonly waiting: readonly Waiting[];
  readonly unread: readonly string[];
}

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

async function lineRows(api: Api, account: BankAccount): Promise<Waiting[]> {
  const { open, held } = await bankLines(api, account, null, true);
  const row = (text: string) => ({ path: '/bank/lines', account: account.id, text: `${text} in ${account.label}`, late: false });
  return [
    ...(open ? [row(`${counted(open, 'line', 'lines')} to code`)] : []),
    ...(held ? [row(counted(held, 'held bank line waits for a decision', 'held bank lines wait for a decision'))] : []),
  ];
}

async function invoiceRows(api: Api): Promise<Waiting[]> {
  const { invoices, next } = await heldInvoices(api, null);
  if (!invoices.length) return [];
  const many = 'held invoices wait for a decision';
  const text = next === null ? counted(invoices.length, 'held invoice waits for a decision', many) : `More than ${invoices.length} ${many}`;
  return [{ path: '/sales/held', text, late: false }];
}

export function returnRow({ start, end, due }: TaxPeriod, today: string): Waiting[] {
  if (end >= today) return [];
  const day = (date: string) => formatDay(date, Number(today.slice(0, 4)));
  const late = due < today;
  return [{ path: '/tax/return', text: `GST return for ${day(start)} to ${day(end)} ${late ? 'was' : 'is'} due ${day(due)}`, late }];
}

export async function whatWaits(api: Api, currency: string, today: string): Promise<Summary> {
  const sources: readonly (readonly [string, () => Promise<Waiting[]>])[] = [
    ['the bank lines', async () => (await Promise.all((await bankAccounts(api)).map((account) => lineRows(api, account)))).flat()],
    ['the held invoices', () => invoiceRows(api)],
    ['the GST returns', async () => {
      const { next } = await taxReturns(api, currency);
      return next ? returnRow(next, today) : [];
    }],
  ];
  const unread: string[] = [];
  const rows = await Promise.all(sources.map(async ([name, read]) => {
    try {
      return await read();
    } catch (error) {
      const { code, details }: ApiError = failure(error);
      if (code !== 'forbidden' && !details.some((detail) => detail.code === 'not-registered')) unread.push(name);
      return [];
    }
  }));
  return { waiting: rows.flat(), unread };
}
