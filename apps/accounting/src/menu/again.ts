import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { bookJournal, type Journal } from '../books/journal.ts';
import { bookingDay, dayToName, type Late } from '../books/first-open-day.ts';
import type { Database } from '../database/database.ts';
import { NoRoleAccount, payAgain, post, stillOwed } from '../invoices/record.ts';
import type { EntryLine } from '../invoices/booking.ts';
import { recoverDebt, writeOffDebt } from '../documents/bad-debt.ts';
import { addCredit, type Credited } from '../documents/credits.ts';
import type { CreditKind } from '../documents/credited.ts';
import { copyDues } from '../documents/tax-day.ts';
import { typedInvoice } from '../documents/unheld.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { insertReversal } from '../books/reversal.ts';
import { chainOf, payRunKey, payRunPrefix, reversalTarget } from '../pay-runs/chain.ts';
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
    document: string; number: string; date: string; taken: string; reason: string; lines: { line: number; gross: string }[]; kind: CreditKind; recovers: string | null; account: string;
  }>(
    `SELECT c.document_id AS document, c.number, c.credit_date::text AS date,
       coalesce(p.true_date, p.posting_date)::text AS taken, c.reason, c.kind, c.recovers,
       (SELECT x.account_id FROM posting_lines x JOIN accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
          WHERE x.tenant_id = c.tenant_id AND x.posting_id = c.posting_id AND a.type = 'expense' LIMIT 1) AS account,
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
  const { document, date, taken, kind, account, recovers, ...rest } = found;
  const fields = { id: randomUUID(), date, ...(taken !== date && { received: taken }), ...rest };
  const amount = rest.lines.reduce((sum, { gross }) => sum + BigInt(gross), 0n);
  const given = { by: { user }, now, replaces: { posting, user }, ...late };
  const done = kind === 'bad_debt'
    ? await writeOffDebt(database, tenant, document, { id: fields.id, date, amount, account, reason: rest.reason }, given)
    : kind === 'recovery'
      ? await recoverDebt(database, tenant, document, { id: fields.id, writeOff: recovers!, date, amount: -amount }, given)
      : await addCredit(database, tenant, of, document, fields, given);
  if (done === undefined) return notListed();
  return typeof done === 'string' ? 'booked' : settled(database, tenant, posting, done);
}

async function ownDay(client: PoolClient, tenant: string, posting: string) {
  const { rows } = await client.query<{ date: string; run?: undefined }>(
    'SELECT coalesce(true_date, posting_date)::text AS date FROM postings WHERE tenant_id = $1 AND id = $2',
    [tenant, posting],
  );
  return rows.at(0);
}

async function payRunOf(client: PoolClient, tenant: string, posting: string) {
  const { rows } = await client.query<{ run: string; date: string }>(
    `SELECT r.id AS run, r.pay_date::text AS date FROM postings p
     JOIN pay_runs r ON r.tenant_id = p.tenant_id AND r.id = substr(p.external_id, $3)
     WHERE p.tenant_id = $1 AND p.id = $2`,
    [tenant, posting, payRunPrefix.length + 1],
  );
  return rows.at(0);
}

async function reversedFirst(client: PoolClient, tenant: string, run: string, lockedThrough?: string): Promise<string | null> {
  const [, ...replaced] = await chainOf(client, tenant, run);
  const target = reversalTarget(replaced);
  if (typeof target !== 'object') return null;
  const open = dayToName(target.posting.date, { lockedThrough });
  const booking = open ? { date: open, trueDate: target.posting.date } : { date: target.posting.date };
  return (await insertReversal(client, tenant, { id: target.posting.id, key: payRunKey(target.id), ...booking })).id;
}

async function copyAgain(
  database: Database,
  kind: 'bill' | 'return' | 'pay_run',
  { tenant, posting, user, now, late }: Asked,
): Promise<'booked' | Refused> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    if (await bookedAgain(client, tenant, posting)) return 'booked';
    if (!(await isOffered(client, tenant, posting, kind))) return notListed();
    const source = kind === 'pay_run' ? await payRunOf(client, tenant, posting) : await ownDay(client, tenant, posting);
    if (!source) return notListed();
    const booking = bookingDay(source.date, late);
    if ('refused' in booking) return booking;
    const reversal = source.run ? await reversedFirst(client, tenant, source.run, late.lockedThrough) : null;
    const again = randomUUID();
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date, after_posting_id)
       SELECT tenant_id, $3, kind, external_id, $4, $5, coalesce($6, after_posting_id) FROM postings WHERE tenant_id = $1 AND id = $2`,
      [tenant, posting, again, booking.date, booking.trueDate ?? null, reversal],
    );
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       SELECT tenant_id, $3, position, account_id, side, amount, currency FROM posting_lines
       WHERE tenant_id = $1 AND posting_id = $2`,
      [tenant, posting, again],
    );
    await copyDues(client, tenant, posting, again);
    await replace(client, tenant, { posting, again, user, now });
    return 'booked';
  });
}

export const bookBillAgain = (database: Database, asked: Asked) => copyAgain(database, 'bill', asked);

export const bookRoundingAgain = (database: Database, asked: Asked) => copyAgain(database, 'return', asked);

export const bookPayRunAgain = (database: Database, asked: Asked) => copyAgain(database, 'pay_run', asked);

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

async function refusedSale(client: PoolClient, tenant: string, posting: string) {
  const { rows } = await client.query<{ key: string; date: string; currency: string } & Pick<EntryLine, 'account' | 'side'> & { amount: string }>(
    `SELECT p.external_id AS key, coalesce(p.true_date, p.posting_date)::text AS date, l.account_id AS account, l.side,
       l.amount::text AS amount, l.currency
     FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     WHERE p.tenant_id = $1 AND p.id = $2 AND p.kind = 'invoice' AND p.state = 'refused'
     ORDER BY l.position`,
    [tenant, posting],
  );
  if (!rows[0]) return undefined;
  const { key, date, currency } = rows[0];
  const { rowCount } = await client.query(
    `SELECT FROM documents d WHERE d.tenant_id = $1 AND d.id = split_part($2, '/', 2)::uuid AND d.kind = 'invoice' AND d.removed_at IS NULL
       AND $2 = 'acc:inv/' || d.id || '/1' AND ${typedInvoice('d')}`,
    [tenant, key],
  );
  if (!rowCount) return undefined;
  const lines = rows.map(({ account, side, amount, currency }) => ({ account, side, amount: BigInt(amount), currency }));
  return { key, date, currency, lines };
}

export async function bookInvoiceAgain(database: Database, { tenant, posting, user, now, late }: Asked): Promise<'booked' | Refused | undefined> {
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    if (await bookedAgain(client, tenant, posting)) return 'booked';
    const sale = await refusedSale(client, tenant, posting);
    if (!sale) return notListed();
    const { key, date, currency, lines } = sale;
    const day = bookingDay(date, late);
    if ('refused' in day) return day;
    const made = await post(client, tenant, 'invoice', { key, date: day.date, lines }, currency, day.trueDate);
    if (!made) return notListed();
    await copyDues(client, tenant, posting, made);
    await replace(client, tenant, { posting, again: made, user, now });
    return 'booked';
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
    if (!(await isOffered(client, tenant, posting)) && !(await isOffered(client, tenant, posting, 'recorded'))) {
      if (await bookedAgain(client, tenant, posting)) return notListed();
      if (!(await refusedSale(client, tenant, posting)) && !(await isOffered(client, tenant, posting, 'bill')) && !(await isOffered(client, tenant, posting, 'return')) && !(await isOffered(client, tenant, posting, 'pay_run'))) return notListed();
      return refused({ code: 'book_again', message: 'a typed invoice, a bill, a pay run or a rounding cannot be marked as dealt with: book it again' });
    }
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
