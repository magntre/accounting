import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { entryPart } from '../bank/parts.ts';
import { bookingDay } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { planReversal, saveReversal } from '../books/reversal.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { supplyInfoNow } from './returns.ts';
import { notTakenBack, standingWriteOff } from './written-off.ts';

export type WriteOff = { id: string; due: string; reason: string };

type By = { by: Actor; now: Date; lockedThrough?: string; bookOn?: string };
export type Written = { id: string } | Refused | undefined;

export function readWriteOff(given: unknown): WriteOff | undefined {
  const { id, due, reason } = (given ?? {}) as Partial<Record<keyof WriteOff, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || typeof due !== 'string' || !isUuid(due)) return undefined;
  if (typeof reason !== 'string' || !/^\P{Cc}{1,500}$/u.test(reason)) return undefined;
  return { id, due, reason };
}

export type Due = {
  bill: boolean;
  account: string | null;
  tax: bigint;
  purchase: boolean;
  adjustment: boolean;
  state: string;
  undone: boolean;
  supplyInfo: string | null;
  claimed: boolean;
  written: string | null;
};

export function judgeWriteOff(due: Due): Refused | undefined {
  const no = (code: string, message: string, value?: string) => refused({ code, message, value });
  if (!due.bill || !due.account) return no('not-built', 'only the tax of a bill entered here is written off so far');
  if (!due.purchase || due.adjustment || due.tax === 0n || due.undone) return no('no_tax', 'there is no tax to claim here');
  if (due.state !== 'booked') return no('not_booked', 'the books have not booked this payment: try again shortly');
  if (due.written) return no('written_off', 'this tax is written off already', due.written);
  if (due.claimed) return no('claimed', 'a recorded return holds this tax: correcting it is a matter for an amendment');
  if (due.supplyInfo === 'held') return no('held_already', 'the supply information is held, so this tax is claimed');
}

async function dueOf(client: PoolClient, tenant: string, document: string, due: string): Promise<Due | undefined> {
  const { rows } = await client.query<Omit<Due, 'tax'> & { tax: string }>(
    `SELECT c.kind = 'bill' AS bill, l.account_id AS account, d.home_tax::text AS tax, t.direction = 'purchase' AS purchase, d.kind = 'adjustment' AS adjustment,
       p.state, p.reverses_posting_id IS NOT NULL OR NOT ${notTakenBack('p')} AS undone,
       ${supplyInfoNow} AS "supplyInfo",
       EXISTS (SELECT FROM return_items i WHERE i.tenant_id = d.tenant_id AND i.due_id = d.id AND i.released_at IS NULL) AS claimed,
       (${standingWriteOff('d')}) AS written
     FROM tax_dues d
     JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
     JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id
     JOIN documents c ON c.tenant_id = t.tenant_id AND c.id = t.document_id
     LEFT JOIN document_lines l ON l.tenant_id = t.tenant_id AND l.document_id = t.document_id AND l.position = t.position
     LEFT JOIN supply_information s ON s.tenant_id = t.tenant_id AND s.document_id = t.document_id
     WHERE d.tenant_id = $1 AND d.id = $2 AND c.id = $3`,
    [tenant, due, document],
  );
  return rows[0] && { ...rows[0], tax: BigInt(rows[0].tax) };
}

async function save(client: PoolClient, tenant: string, document: string, asked: WriteOff, given: By): Promise<Written> {
  const earlier = await client.query<{ same: boolean }>(
    `SELECT w.due_id = $3 AND w.document_id = $4 AND w.reason = $5 AND p.state <> 'refused' AND ${notTakenBack('p')} AS same
     FROM tax_write_offs w JOIN postings p ON p.tenant_id = w.tenant_id AND p.id = w.posting_id
     WHERE w.tenant_id = $1 AND w.id = $2`,
    [tenant, asked.id, asked.due, document, asked.reason],
  );
  if (earlier.rows[0]) {
    if (earlier.rows[0].same) return { id: asked.id };
    const message = 'a write-off with this id is stored, undone or with other content: use a new id';
    return refused({ code: 'write_off_exists', message });
  }
  const due = await dueOf(client, tenant, document, asked.due);
  if (!due) return undefined;
  const unfit = judgeWriteOff(due);
  if (unfit) return unfit;
  const books = await client.query<{ currency: string; zone: string; tax: string | null; count: number }>(
    `SELECT home_currency AS currency, time_zone AS zone,
       (SELECT id FROM accounts a WHERE a.tenant_id = b.tenant_id AND a.role = 'tax') AS tax,
       (SELECT count(*)::int FROM tax_write_offs w WHERE w.tenant_id = b.tenant_id AND w.due_id = $2) AS count
     FROM books b WHERE b.tenant_id = $1`,
    [tenant, asked.due],
  );
  const { currency, zone, tax, count } = books.rows[0]!;
  if (!tax) return refused({ code: 'no_role', message: 'no account has the role tax: run accounts role first' });
  const booking = bookingDay(today(zone, given.now), given);
  if ('refused' in booking) return booking;
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'tax_writeoff', $3, $4, $5)`,
    [tenant, posting, `acc:writeoff/${asked.due.toLowerCase()}/${count + 1}`, booking.date, booking.trueDate],
  );
  const lines = [...entryPart(due.account!, due.tax, 'debit'), ...entryPart(tax, due.tax, 'credit')];
  for (const [position, { account, side, amount }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, account, side, String(amount), currency],
    );
  }
  await client.query(
    'INSERT INTO tax_write_offs (tenant_id, id, document_id, due_id, posting_id, reason) VALUES ($1, $2, $3, $4, $5, $6)',
    [tenant, asked.id, document, asked.due, posting, asked.reason],
  );
  await record(client, { tenant, at: given.now, by: given.by, action: 'tax_written_off', subject: asked.id });
  return { id: asked.id };
}

export async function writeOffTax(
  database: Database,
  send: Send | null,
  tenant: string,
  document: string,
  asked: WriteOff,
  given: By,
): Promise<Written> {
  if (!isUuid(document)) return undefined;
  const saved = await database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    return save(client, tenant, document, asked, given);
  });
  if (saved && 'id' in saved) await send?.(tenant);
  return saved;
}

export async function undoWriteOff(
  database: Database,
  send: Send | null,
  tenant: string,
  { document, writeOff, bookOn, lockedThrough }: { document: string; writeOff: string; bookOn?: string; lockedThrough?: string },
  { by, now }: { by: Actor; now: Date },
): Promise<Written> {
  if (!isUuid(document) || !isUuid(writeOff)) return undefined;
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ key: string; state: string }>(
      `SELECT p.external_id AS key, p.state FROM tax_write_offs w
       JOIN postings p ON p.tenant_id = w.tenant_id AND p.id = w.posting_id
       WHERE w.tenant_id = $1 AND w.id = $2 AND w.document_id = $3`,
      [tenant, writeOff, document],
    );
    return rows.at(0);
  });
  if (!found) return undefined;
  if (found.state === 'refused') return { id: writeOff };
  if (found.state === 'pending') {
    return refused({ code: 'not_booked', message: 'the books have not answered for this write-off yet: try again shortly' });
  }
  const original = await planReversal(database, tenant, found.key);
  if ('refused' in original) return original;
  if (original.undone) return { id: writeOff };
  const event = { tenant, at: now, by, action: 'undone' as const, subject: writeOff };
  const saved = await saveReversal(database, tenant, original, (client) => record(client, event), { bookOn, lockedThrough });
  if (typeof saved !== 'string') return saved;
  await send?.(tenant);
  return { id: writeOff };
}
