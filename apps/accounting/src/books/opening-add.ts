import type { PoolClient } from 'pg';
import { readCsv, type CsvRow } from '../csv.ts';
import { isTenant, type Database } from '../database/database.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { outOfUse } from './not-in-use.ts';
import type { Actor } from '../users/events.ts';
import {
  balance,
  hasContent,
  insertOpening,
  judgeOpening,
  lockPostings,
  openingAccounts,
  openingChart,
  openingFile,
  reversalPending,
  standingOpenings,
  type Account,
  type Opening,
  type OpeningLine,
  type Standing,
} from './opening-balances.ts';

export type Posted = { account: string; currency: string; opening: boolean };

export function homeRows(rows: CsvRow[], home: string): Refusal[] {
  const message = 'only a row in another currency is added: what is booked in the opening balances stays';
  return rows
    .filter(({ fields }) => !fields.currency || fields.currency === home)
    .map(({ row }) => ({ code: 'currency', row, column: 'currency', message }));
}

export function openedAlready(lines: OpeningLine[], accounts: Account[], posted: Posted[]): Refusal[] {
  return lines.flatMap(({ account, currency, held }) => {
    const named = accounts.find(({ id }) => id === account);
    if (named?.stopped) return [{ ...outOfUse, value: named.code }];
    if (!held) return [];
    const { code, role, foreignCurrency } = named!;
    const taken = posted.some((line) => {
      if (line.account !== account) return false;
      if (foreignCurrency) return true;
      return line.currency === currency && (line.opening || role === 'gateway_clearing');
    });
    if (!taken) return [];
    const message = foreignCurrency
      ? `the account ${code} has postings already, so it gets no opening balance now: take its row out`
      : `the account ${code} has an amount in ${currency} already, so it gets no opening balance now: take its row out`;
    return [{ code: 'opened', message, value: code }];
  });
}

async function postedOn(client: PoolClient, tenant: string, lines: OpeningLine[]): Promise<Posted[]> {
  const { rows } = await client.query<Posted>(
    `SELECT DISTINCT l.account_id AS account, l.currency, p.kind = 'opening' AS opening
     FROM posting_lines l JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
     WHERE l.tenant_id = $1 AND l.account_id = ANY($2::uuid[]) AND p.state <> 'refused' AND p.kind <> 'reversal'
       AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')`,
    [tenant, lines.filter(({ held }) => held).map(({ account }) => account)],
  );
  return rows;
}

function firstOf(standing: Standing[]): Standing | Refused {
  const first = standing.find(({ added }) => !added);
  if (!first) {
    const message = standing.length
      ? 'the first opening entry is reversed: reverse the added ones, then book the opening balances again'
      : 'there is no opening entry to add to: book the opening balances with these rows in the file';
    return refused({ code: 'no_opening', message });
  }
  if (standing.some(({ reversing }) => reversing)) return reversalPending();
  if (first.state === 'booked') return first;
  return refused({ code: 'no_opening', message: 'the first opening entry is not booked yet: see outbox list' });
}

export async function planAddition(database: Database, tenant: string, bytes: Uint8Array): Promise<Opening | Refused> {
  if (!isTenant(tenant)) return refused({ code: 'tenant', message: 'the tenant is not a tenant id' });
  const { books, accounts } = await openingChart(database, tenant);
  if (!books) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
  const file = readCsv(bytes, openingFile);
  if ('refused' in file) return file;
  const home = homeRows(file.rows, books.currency);
  if (home.length) return refused(...home);
  const { problems, lines } = judgeOpening(file.rows, accounts, books.currency);
  if (!problems.length && !lines.length) {
    problems.push({ code: 'nothing_to_book', message: 'the file has no amount to book' });
  }
  if (problems.length) return refused(...problems);
  return database.withTenant(tenant, async (client) => {
    const standing = await standingOpenings(client, tenant);
    const first = firstOf(standing);
    if ('refused' in first) return first;
    const balancing = accounts.find(({ role }) => role === 'opening_balances')!.id;
    const addition = { date: first.date, ...books, ...balance(lines, balancing) };
    if (standing.some((entry) => entry.added && hasContent(entry, addition))) return addition;
    const opened = openedAlready(lines, accounts, await postedOn(client, tenant, lines));
    return opened.length ? refused(...opened) : addition;
  });
}

export async function saveAddition(
  database: Database,
  tenant: string,
  addition: Opening,
  by: Actor,
): Promise<string | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const standing = await standingOpenings(client, tenant);
    const first = firstOf(standing);
    if ('refused' in first) return first;
    const booked = standing.find((entry) => entry.added && hasContent(entry, addition));
    if (booked) return booked.id;
    if (first.date !== addition.date) {
      return refused({ code: 'opening_exists', message: 'the opening entry has another date now: run this again' });
    }
    const accounts = await openingAccounts(client, tenant);
    const opened = openedAlready(addition.lines, accounts, await postedOn(client, tenant, addition.lines));
    if (opened.length) return refused(...opened);
    return insertOpening(client, tenant, addition, by, true);
  });
}
