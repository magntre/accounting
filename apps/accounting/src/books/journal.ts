import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { JournalEntry, JournalRequest } from '../../../../libs/api/src/routes.ts';
import { nameable, type Account } from '../bank/parts.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { atMost, parseAmount } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { judgeDate, lockPostings, openingDate, type Side } from './opening-balances.ts';

export const journalBytes = 64 * 1024;
export const mostLines = 50;
export const mostReason = 200;
export const pageJournals = 100;
export const journalKey = (id: string) => `acc:journal/${id}`;

type Line = JournalRequest['lines'][number];
export type Journal = JournalRequest;
export type Judged = { account: string; side: Side; amount: bigint }[];
type Books = { currency: string; timeZone: string; opened?: string };

const printable = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;

const badJournal = () =>
  refused({
    code: 'bad_journal',
    message:
      `a journal has an id, a date, a reason of 1 to ${mostReason} characters ` +
      `and 2 to ${mostLines} lines of account, side and amount`,
  });

const isLine = (line: unknown): line is Line => {
  const { account, side, amount } = (line ?? {}) as Record<string, unknown>;
  return typeof account === 'string' && typeof amount === 'string' && (side === 'debit' || side === 'credit');
};

export function journalFrom(given: unknown): Journal | Refused {
  const { id, date, reason, lines } = (given ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !isUuid(id.toLowerCase()) || typeof date !== 'string' || typeof reason !== 'string') {
    return badJournal();
  }
  const text = reason.trim();
  if (!printable.test(text) || [...text].length > mostReason) return badJournal();
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > mostLines || !lines.every(isLine)) return badJournal();
  return { id: id.toLowerCase(), date, reason: text, lines };
}

export function judgeJournal(
  { date, lines }: Journal,
  accounts: Account[],
  { currency, timeZone, opened }: Books,
  now: Date,
): Judged | Refused {
  const problems: Refusal[] = [];
  const dated = judgeDate(date, timeZone, now);
  if (dated) problems.push(dated);
  else if (opened && date <= opened) {
    problems.push({ code: 'before_opening', message: `the books start after ${opened}` });
  }
  const known = new Map(accounts.map((account) => [account.code, account]));
  const judged: Judged = [];
  let difference = 0n;
  for (const [index, line] of lines.entries()) {
    const bad = (column: string, code: string, message: string) =>
      problems.push({ code, row: index + 1, column, message });
    const account = known.get(line.account);
    if (!account) bad('account', 'unknown_account', 'no account has this code');
    else if (!nameable(account)) {
      bad('account', 'account', 'a bank account, the opening balances and accounts moved by documents take no journal');
    }
    const amount = parseAmount(line.amount, currency);
    if (!amount) {
      bad('amount', 'bad_amount', `an amount is above zero, with at most the decimals of the currency, ${atMost(currency)}`);
      continue;
    }
    difference += line.side === 'debit' ? amount : -amount;
    if (account) judged.push({ account: account.id, side: line.side, amount });
  }
  if (!problems.length && difference) {
    problems.push({ code: 'unbalanced', message: 'the debits and the credits are not equal' });
  }
  return problems.length ? refused(...problems) : judged;
}

type Content = [code: string, side: Side, amount: string][];

async function standing(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ posting: string; date: string; reason: string; lines: Content }>(
    `SELECT p.id AS posting, p.posting_date::text AS date, j.reason,
       json_agg(json_build_array(a.code, l.side, l.amount::text) ORDER BY l.position) AS lines
     FROM postings p
     JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = p.id
     JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE p.tenant_id = $1 AND p.external_id = $2
     GROUP BY p.tenant_id, p.id, j.reason`,
    [tenant, journalKey(id)],
  );
  return rows.at(0);
}

export function sameJournal(
  held: { date: string; reason: string; lines: Content },
  { date, reason, lines }: Journal,
  currency: string,
): boolean {
  const asked = lines.map(({ account, side, amount }) => [account, side, String(parseAmount(amount, currency))]);
  return JSON.stringify([held.date, held.reason, held.lines]) === JSON.stringify([date, reason, asked]);
}

export async function bookJournal(
  database: Database,
  { tenant, by, journal, now, save }: { tenant: string; by: Actor; journal: Journal; now: Date; save: boolean },
): Promise<{ posting?: string } | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const books = (
      await client.query<Books>(
        'SELECT home_currency AS currency, time_zone AS "timeZone" FROM books WHERE tenant_id = $1',
        [tenant],
      )
    ).rows.at(0);
    if (!books) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
    const earlier = await standing(client, tenant, journal.id);
    if (earlier) {
      if (sameJournal(earlier, journal, books.currency)) return { posting: earlier.posting };
      return refused({ code: 'journal_exists', message: 'there is a journal with this id and other content' });
    }
    const accounts = await client.query<Account>(
      `SELECT a.id, a.code, a.role,
         EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank
       FROM accounts a WHERE a.tenant_id = $1`,
      [tenant],
    );
    const opened = await openingDate(client, tenant);
    const lines = judgeJournal(journal, accounts.rows, { ...books, opened }, now);
    if ('refused' in lines) return lines;
    if (!save) return {};
    const posting = randomUUID();
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'journal', $3, $4)`,
      [tenant, posting, journalKey(journal.id), journal.date],
    );
    for (const [position, { account, side, amount }] of lines.entries()) {
      await client.query(
        `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, posting, position + 1, account, side, String(amount), books.currency],
      );
    }
    await client.query(
      'INSERT INTO journals (tenant_id, posting_id, reason, user_id, operator) VALUES ($1, $2, $3, $4, $5)',
      [tenant, posting, journal.reason, 'user' in by ? by.user : null, 'operator' in by ? by.operator : null],
    );
    await record(client, { tenant, at: now, by, action: 'journal_booked', subject: posting });
    return { posting };
  });
}

type Row = Omit<JournalEntry, 'lines' | 'writtenAt'> & {
  writtenAt: Date;
  lines: { code: string; name: string; side: Side; amount: string; currency: string }[];
};

export async function readJournals(
  database: Database,
  tenant: string,
  { before }: { before?: string } = {},
): Promise<JournalEntry[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT split_part(p.external_id, '/', 2) AS id, p.posting_date::text AS date, j.reason, p.state,
         coalesce((SELECT u.name FROM users u WHERE u.tenant_id = j.tenant_id AND u.id = j.user_id), j.operator)
           AS "writtenBy", p.created_at AS "writtenAt",
         p.entry_id AS "entryId", p.refusal,
         (SELECT r.state FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id
           AND r.state <> 'refused') AS undo,
         (SELECT json_agg(json_build_object('code', a.code, 'name', a.name, 'side', l.side, 'amount', l.amount::text,
             'currency', l.currency) ORDER BY l.position)
           FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
           WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id) AS lines
       FROM postings p JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = p.id
       WHERE p.tenant_id = $1 AND ($2::text IS NULL OR (p.posting_date, p.created_at, p.id) <
           (SELECT b.posting_date, b.created_at, b.id FROM postings b
            WHERE b.tenant_id = $1 AND b.external_id = $2))
       ORDER BY p.posting_date DESC, p.created_at DESC, p.id DESC LIMIT $3`,
      [tenant, before ? journalKey(before.toLowerCase()) : null, pageJournals],
    );
    return rows.map(({ lines, writtenAt, ...journal }) => ({
      ...journal,
      writtenAt: writtenAt.toISOString(),
      lines: lines.map(({ amount, currency, ...line }) => ({ ...line, amount: { amount, currency } })),
    }));
  });
}
