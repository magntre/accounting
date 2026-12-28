import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { bookJournal, type Journal } from '../books/journal.ts';
import type { Late } from '../books/first-open-day.ts';
import type { Database } from '../database/database.ts';
import { NoRoleAccount, payAgain, stillOwed } from '../invoices/record.ts';
import { addCredit, type Credited } from '../documents/credits.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { bookedAgain, notListed, replace } from './dealt.ts';
import { isOffered } from './refused.ts';

type Asked = { tenant: string; posting: string; user: string; now: Date; late: Late };

type Content = (string | null)[];

async function settled(database: Database, tenant: string, posting: string, refusal: Refused): Promise<'booked' | Refused> {
  const meanwhile = await database.withTenant(tenant, (client) => bookedAgain(client, tenant, posting));
  return meanwhile ? 'booked' : refusal;
}

async function journalOf(client: PoolClient, tenant: string, posting: string): Promise<Journal | undefined> {
  const { rows } = await client.query<{ date: string; reason: string; asked: Content[] | null; booked: Content[]; currency: string }>(
    `SELECT coalesce(p.true_date, p.posting_date)::text AS date, j.reason, j.asked, b.home_currency AS currency,
       (SELECT json_agg(json_build_array(a.code, l.side, l.amount::text) ORDER BY l.position) FROM posting_lines l
          JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
          WHERE l.tenant_id = p.tenant_id AND l.posting_id = p.id) AS booked
     FROM postings p
     JOIN journals j ON j.tenant_id = p.tenant_id AND j.posting_id = p.id
     JOIN books b ON b.tenant_id = p.tenant_id
     WHERE p.tenant_id = $1 AND p.id = $2`,
    [tenant, posting],
  );
  if (!rows[0]) return undefined;
  const { date, reason, asked, booked, currency } = rows[0];
  const lines = (asked ?? booked).map(([account, side, amount, tax, taxReason, supplyInfo]) => ({
    account: account!,
    side: side as 'debit' | 'credit',
    amount: formatAmount(BigInt(amount!), currency),
    ...(tax != null && { tax }),
    ...(taxReason != null && { reason: taxReason }),
    ...(supplyInfo != null && { supplyInfo }),
  }));
  return { id: randomUUID(), date, reason, lines };
}

export async function bookJournalAgain(database: Database, { tenant, posting, user, now, late }: Asked): Promise<'booked' | Refused | undefined> {
  const found = await database.withTenant(tenant, async (client) => {
    if (await bookedAgain(client, tenant, posting)) return 'booked' as const;
    return journalOf(client, tenant, posting);
  });
  if (found === 'booked' || !found) return found;
  const replaces = { posting, user };
  const done = await bookJournal(database, { tenant, by: { user }, journal: found, now, save: true, late, replaces });
  return 'refused' in done ? settled(database, tenant, posting, done) : 'booked';
}

async function creditOf(client: PoolClient, tenant: string, posting: string, of: Credited) {
  const { rows } = await client.query<{
    document: string; number: string; date: string; taken: string; reason: string; lines: { line: number; gross: string }[];
  }>(
    `SELECT c.document_id AS document, c.number, c.credit_date::text AS date,
       coalesce(p.true_date, p.posting_date)::text AS taken, c.reason,
       (SELECT json_agg(json_build_object('line', l.position, 'gross', l.gross::text) ORDER BY l.position)
          FROM credit_lines l WHERE l.tenant_id = c.tenant_id AND l.credit_id = c.id) AS lines
     FROM credit_notes c
     JOIN postings p ON p.tenant_id = c.tenant_id AND p.id = c.posting_id
     JOIN documents d ON d.tenant_id = c.tenant_id AND d.id = c.document_id AND d.kind = $3
     WHERE c.tenant_id = $1 AND c.posting_id = $2`,
    [tenant, posting, of],
  );
  return rows.at(0);
}

export async function bookCreditAgain(
  database: Database,
  of: Credited,
  { tenant, posting, user, now, late }: Asked,
): Promise<'booked' | Refused | undefined> {
  const found = await database.withTenant(tenant, async (client) => {
    if (await bookedAgain(client, tenant, posting)) return 'booked' as const;
    return creditOf(client, tenant, posting, of);
  });
  if (found === 'booked' || !found) return found;
  const { document, date, taken, ...rest } = found;
  const fields = { id: randomUUID(), date, ...(taken !== date && { received: taken }), ...rest };
  const done = await addCredit(database, tenant, of, document, fields, { by: { user }, now, replaces: { posting, user }, ...late });
  if (done === undefined) return notListed();
  return typeof done === 'string' ? 'booked' : settled(database, tenant, posting, done);
}

export async function bookPaymentAgain(
  database: Database,
  maxAgeDays: number,
  { tenant, posting, user, now, late }: Asked,
): Promise<'booked' | Refused | undefined> {
  const done = database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    if (await bookedAgain(client, tenant, posting)) return 'booked' as const;
    if (!(await isOffered(client, tenant, posting))) return notListed();
    const made = await payAgain(client, tenant, posting, maxAgeDays, late);
    if (typeof made !== 'string') return made;
    await replace(client, tenant, { posting, again: made, user, now });
    return 'booked' as const;
  });
  return done.catch((error: unknown) => {
    if (!(error instanceof NoRoleAccount)) throw error;
    return refused({ code: 'no_role', value: error.roles, message: error.message });
  });
}

export async function markDealt(
  database: Database,
  { tenant, posting, note, user, now }: { tenant: string; posting: string; note: string; user: string; now: Date },
): Promise<'dealt' | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const { rowCount } = await client.query(
      'SELECT FROM refused_dealt WHERE tenant_id = $1 AND posting_id = $2 AND note = $3',
      [tenant, posting, note],
    );
    if (rowCount) return 'dealt';
    if (!(await isOffered(client, tenant, posting))) return notListed();
    if (await stillOwed(client, tenant, posting)) {
      return refused({ code: 'still_owed', message: 'the invoice still owes this payment, so it cannot be marked as dealt with: try to book it' });
    }
    await client.query(
      'INSERT INTO refused_dealt (tenant_id, posting_id, note, user_id, at) VALUES ($1, $2, $3, $4, $5)',
      [tenant, posting, note, user, now],
    );
    return 'dealt';
  });
}
