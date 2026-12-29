import { randomUUID } from 'node:crypto';
import type { NewFixedAsset } from '../../../../libs/api/src/routes.ts';
import { signedAmount } from '../bank/statement.ts';
import { bare } from '../books/own-columns.ts';
import { readCsv, type CsvRow } from '../csv.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import type { Actor } from '../users/events.ts';
import { addAssets } from './register.ts';

export const assetColumns = ['name', 'account', 'accumulated', 'building', 'bought', 'available', 'cost', 'method', 'rate', 'at', 'tax_value', 'boost_to_date'];
const limits = { header: assetColumns, optional: ['claimed_to_date'], maxBytes: 1024 * 1024, maxRows: 2000 };

export function assetRow({ row, fields }: CsvRow, currency: string, id: string) {
  const given = Object.fromEntries(Object.entries(fields).map(([column, value]) => [column, value.trim()]));
  const unread = (code: string, column: string, message: string) => ({ row, problem: { code, column, message, value: fields[column] } });
  const amounts: Record<string, string> = {};
  for (const column of ['cost', 'tax_value', 'boost_to_date', 'claimed_to_date']) {
    if (column === 'claimed_to_date' && !given[column]) continue;
    const written = bare(given[column]!, currency) || (column === 'boost_to_date' ? '0' : '');
    const amount = signedAmount(written, currency);
    if (amount === undefined) return unread('invalid_amount', column, 'this is not an amount in the currency of the books');
    amounts[column] = String(amount);
  }
  if (!['', 'no', 'yes'].includes(given['building']!)) return unread('building', 'building', 'building is yes, no or empty');
  const asset: NewFixedAsset = {
    id,
    name: given['name']!,
    account: given['account']!,
    ...(given['accumulated'] && { accumulated: given['accumulated'] }),
    building: given['building'] === 'yes',
    bought: given['bought']!,
    available: given['available']!,
    cost: amounts['cost']!,
    method: given['method'] as NewFixedAsset['method'],
    rate: given['rate']!,
    start: {
      at: given['at']!,
      taxValue: amounts['tax_value']!,
      boostToDate: amounts['boost_to_date']!,
      ...(amounts['claimed_to_date'] !== undefined && { claimedToDate: amounts['claimed_to_date'] }),
    },
  };
  return { row, asset };
}

export async function importAssets(database: Database, tenant: string, bytes: Uint8Array, options: { by: Actor; now: Date; dryRun: boolean }): Promise<{ added: number } | Refused> {
  const file = readCsv(bytes, limits);
  if ('refused' in file) return file;
  if (!file.rows.length) return refused({ code: 'nothing_to_add', message: 'the file has no asset' });
  return addAssets(database, tenant, (currency) => file.rows.map((row) => assetRow(row, currency, randomUUID())), options);
}
