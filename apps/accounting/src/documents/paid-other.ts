import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { bookingDay } from '../books/first-open-day.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { planReversal, saveReversal } from '../books/reversal.ts';
import type { Send } from '../books/submit-opening.ts';
import { judgeAllocation } from '../bank/allocation.ts';
import { openDocuments, saveDue, taxOn } from '../bank/coding.ts';
import { allocate, entryPart } from '../bank/parts.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';

export type OtherPayment = { id: string; date: string; account: string; amount: string };

type Books = { currency: string; zone: string };
type By = { by: Actor; now: Date; lockedThrough?: string; bookOn?: string };
export type Recorded = { id: string } | Refused | undefined;

export function readOtherPayment(given: unknown): OtherPayment | undefined {
  const { id, date, account, amount } = (given ?? {}) as Partial<Record<keyof OtherPayment, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || typeof date !== 'string' || !isDate(date)) return undefined;
  if (typeof account !== 'string' || !/^\P{Cc}{1,20}$/u.test(account)) return undefined;
  if (typeof amount !== 'string' || !/^[1-9][0-9]{0,14}$/.test(amount)) return undefined;
  return { id, date, account, amount };
}

type Account = { id: string; code: string; type: string; role: string | null; bank: boolean };

export function judgeOtherAccount(account: Account | undefined): Refused | undefined {
  const column = 'account';
  if (!account) return refused({ code: 'unknown_account', column, message: 'no account has this code' });
  if (account.bank || account.role || (account.type !== 'equity' && account.type !== 'liability')) {
    const message = 'money of your own goes to an equity or liability account without a role that is no bank account';
    return refused({ code: 'account', column, message });
  }
}

export function judgeOtherDate(date: string, { opened, now }: { opened?: string; now: string }): Refused | undefined {
  if (date > now) return refused({ code: 'bad_date', column: 'date', message: 'the day it was paid is not after today' });
  if (opened !== undefined && date <= opened) {
    return refused({ code: 'bad_date', column: 'date', message: `the day it was paid is after the opening date ${opened}` });
  }
}

async function stored(client: PoolClient, tenant: string, document: string, asked: OtherPayment) {
  const { rows } = await client.query<{ same: boolean; stands: boolean }>(
    `SELECT m.released_at IS NULL AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state <> 'refused') AS stands,
       m.line_id IS NULL AND p.external_id LIKE 'acc:paid/' || $3 || '/%'
       AND coalesce(p.true_date, p.posting_date) = $4 AND a.amount = $5 AND EXISTS (SELECT FROM posting_lines l
         JOIN accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
         WHERE l.tenant_id = m.tenant_id AND l.posting_id = p.id AND l.side = 'credit' AND c.code = $6) AS same
     FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     LEFT JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id
     WHERE m.tenant_id = $1 AND m.id = $2`,
    [tenant, asked.id, document, asked.date, asked.amount, asked.account],
  );
  return rows.at(0);
}

async function save(client: PoolClient, tenant: string, document: string, asked: OtherPayment, given: By): Promise<Recorded> {
  const earlier = await stored(client, tenant, document, asked);
  if (earlier) {
    if (earlier.same && earlier.stands) return { id: asked.id };
    const message = earlier.same
      ? 'the payment with this id was undone or refused by the books: record it with a new id'
      : 'a payment with this id is stored with other content';
    return refused({ code: 'payment_exists', message });
  }
  const books = await client.query<Books>(
    'SELECT home_currency AS currency, time_zone AS zone FROM books WHERE tenant_id = $1',
    [tenant],
  );
  const { currency, zone } = books.rows[0]!;
  const [bill] = await openDocuments(client, tenant, [{ document, amount: asked.amount }]);
  if (!bill || bill.kind !== 'bill') return undefined;
  if (bill.currency !== currency) {
    return refused({ code: 'not-built', message: `a bill in ${bill.currency} is paid from a bank line` });
  }
  const opened = await openingDate(client, tenant);
  const dated = judgeOtherDate(asked.date, { opened, now: today(zone, given.now) });
  if (dated) return dated;
  const accounts = await client.query<Account>(
    `SELECT a.id, a.code, a.type, a.role,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank
     FROM accounts a WHERE a.tenant_id = $1`,
    [tenant],
  );
  const account = accounts.rows.find(({ code }) => code === asked.account);
  const unfit = judgeOtherAccount(account);
  if (unfit) return unfit;
  const booking = bookingDay(asked.date, given);
  if ('refused' in booking) return booking;
  const tax = await taxOn(client, tenant, asked.date);
  if ('refused' in tax) return tax;
  const value = -BigInt(asked.amount);
  const allocation = judgeAllocation(value, bill, { currency, country: tax.country, registered: tax.settings !== undefined });
  if ('refused' in allocation) return allocation;
  const holding = (role: string) => accounts.rows.find((each) => each.role === role);
  const roles = { tax: holding('tax'), taxPending: holding('tax_pending'), payable: holding('payable') };
  const moved = allocate(allocation, value, roles);
  if ('code' in moved) return refused(moved);
  const lines = [...entryPart(account!.id, value, 'debit'), ...moved.settled, ...moved.due];
  const paid = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM postings WHERE tenant_id = $1 AND external_id LIKE 'acc:paid/' || $2 || '/%'
       AND reverses_posting_id IS NULL`,
    [tenant, bill.id],
  );
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'paid_other', $3, $4, $5)`,
    [tenant, posting, `acc:paid/${bill.id}/${paid.rows[0]!.count + 1}`, booking.date, booking.trueDate],
  );
  for (const [position, { account: held, side, amount }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, held, side, String(amount), currency],
    );
  }
  await client.query('INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ($1, $2, $3)', [tenant, asked.id, posting]);
  await client.query(
    'INSERT INTO allocations (tenant_id, match_id, position, document_id, amount) VALUES ($1, $2, 1, $3, $4)',
    [tenant, asked.id, bill.id, String(allocation.amount)],
  );
  for (const due of allocation.dues) await saveDue(client, tenant, due, posting, asked.date);
  await record(client, { tenant, at: given.now, by: given.by, action: 'coded', subject: asked.id });
  return { id: asked.id };
}

export async function payOther(
  database: Database,
  send: Send | null,
  tenant: string,
  document: string,
  asked: OtherPayment,
  given: By,
): Promise<Recorded> {
  if (!isUuid(document)) return undefined;
  const saved = await database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    return save(client, tenant, document, asked, given);
  });
  if (saved && 'id' in saved) await send?.(tenant);
  return saved;
}

export async function undoOtherPayment(
  database: Database,
  send: Send | null,
  tenant: string,
  { document, payment, bookOn, lockedThrough }: { document: string; payment: string; bookOn?: string; lockedThrough?: string },
  { by, now }: { by: Actor; now: Date },
): Promise<Recorded> {
  if (!isUuid(document) || !isUuid(payment)) return undefined;
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ key: string; state: string; released: boolean }>(
      `SELECT p.external_id AS key, p.state, m.released_at IS NOT NULL AS released
       FROM bank_matches m
       JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id AND a.document_id = $2
       JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       WHERE m.tenant_id = $1 AND m.id = $3 AND m.line_id IS NULL`,
      [tenant, document, payment],
    );
    return rows.at(0);
  });
  if (!found) return undefined;
  if (found.released) return { id: payment };
  if (found.state === 'pending') {
    return refused({ code: 'not_booked', message: 'the books have not answered for this payment yet: try again shortly' });
  }
  const original = await planReversal(database, tenant, found.key);
  if ('refused' in original) return original;
  if (original.undone) return { id: payment };
  const event = { tenant, at: now, by, action: 'undone' as const, subject: payment };
  const saved = await saveReversal(database, tenant, original, (client) => record(client, event), { bookOn, lockedThrough });
  if (typeof saved !== 'string') return saved;
  await send?.(tenant);
  return { id: payment };
}
