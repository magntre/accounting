import { dateFormats } from '../bank/mapping.ts';
import { refused, type Refused } from '../refusal.ts';

export const mappingBytes = 128 * 1024;

export type Kind = 'tb' | 'gl';
export type Amounts = { amount: string } | { debit: string; credit: string };
export type Marker = { column: string; text: string };
export type Mapping = {
  skip: number;
  account: string;
  amounts: Amounts;
  date?: { column: string; format: (typeof dateFormats)[number] };
  description: string[];
  reference?: string;
  total?: Marker;
  ignore: Marker[];
  accounts: Map<string, string>;
};

export const text = (value: unknown): value is string => typeof value === 'string' && /^\P{Cc}{1,100}$/u.test(value);

export const only = (value: unknown, names: string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).every((name) => names.includes(name));

export const marker = (value: unknown): value is Marker => only(value, ['column', 'text']) && text(value.column) && text(value.text);

export function judgeHistoryMapping(written: string, kind: Kind): Mapping | Refused {
  const bad = (message: string) => refused({ code: 'bad_mapping', message });
  let given: unknown;
  try {
    if (Buffer.byteLength(written) > mappingBytes) return bad(`the mapping is over ${mappingBytes} bytes`);
    given = JSON.parse(written);
  } catch {
    return bad('the mapping is not JSON');
  }
  const names = ['skip', 'account', 'amount', 'debit', 'credit', 'total', 'ignore', 'accounts'];
  if (kind === 'gl') names.push('date', 'description', 'reference');
  if (!only(given, names)) return bad(`a ${kind} mapping is an object with ${names.join(', ')}`);
  const { skip = 0, account, amount, debit, credit, date, description = [], reference, total, ignore = [], accounts } = given;
  if (typeof skip !== 'number' || !Number.isInteger(skip) || skip < 0 || skip > 100) {
    return bad('skip is the number of rows above the heading row, from 0 to 100');
  }
  if (!text(account)) return bad('account is the column that names the account');
  const signed = text(amount) && debit === undefined && credit === undefined;
  const sided = amount === undefined && text(debit) && text(credit) && debit !== credit;
  if (!signed && !sided) return bad('give amount, a signed column, or debit and credit, two columns');
  const amounts = signed ? { amount: amount as string } : { debit: debit as string, credit: credit as string };
  const found: Mapping = { skip, account, amounts, description: [], ignore: [], accounts: new Map() };
  if (kind === 'gl') {
    const dated = only(date, ['column', 'format']) ? date : {};
    const format = dateFormats.find((known) => known === dated.format);
    if (!format || !text(dated.column)) return bad(`date is a column and a format, one of ${dateFormats.join(', ')}`);
    found.date = { column: dated.column, format };
    if (!Array.isArray(description) || description.length > 10 || !description.every(text)) {
      return bad('description is a list of up to 10 columns');
    }
    found.description = description;
    if (reference !== undefined) {
      if (!text(reference)) return bad('reference is a column');
      found.reference = reference;
    }
  }
  if (total !== undefined) {
    if (!marker(total)) return bad('total is a column and the text that marks the total row');
    found.total = total;
  }
  if (!Array.isArray(ignore) || ignore.length > 20 || !ignore.every(marker)) {
    return bad('ignore is a list of up to 20 columns, each with the text a row to leave out starts with');
  }
  found.ignore = ignore;
  if (typeof accounts !== 'object' || accounts === null || Array.isArray(accounts) || !Object.values(accounts).every(text)) {
    return bad('accounts maps each account in the file to a code of the chart');
  }
  found.accounts = new Map(Object.entries(accounts as Record<string, string>).map(([old, code]) => [old.trim(), code]));
  return found;
}
