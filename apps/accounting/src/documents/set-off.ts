import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { BillPaymentPlan } from '../../../../libs/api/src/routes.ts';
import { judgeAllocation, type OpenDocument } from '../bank/allocation.ts';
import { accountsOf, openDocuments, saveDue, taxOn } from '../bank/coding.ts';
import { allocate } from '../bank/parts.ts';
import { bookingDay, onFirstOpenDay } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { sameName } from '../invoices/contacts.ts';
import { record } from '../users/events.ts';
import { judgeOtherDate, taken, type By, type Recorded } from './paid-other.ts';

export type SetOff = { id: string; date: string; from: string; amount: string };

const prefix = 'acc:set-off/';

export function readSetOff(given: unknown): SetOff | undefined {
  const { id, date, from, amount } = (given ?? {}) as Partial<Record<keyof SetOff, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || typeof date !== 'string' || !isDate(date)) return undefined;
  if (typeof from !== 'string' || !isUuid(from)) return undefined;
  if (typeof amount !== 'string' || !/^[1-9][0-9]{0,14}$/.test(amount)) return undefined;
  return { id, date, from, amount };
}

async function stored(client: PoolClient, tenant: string, bill: string, asked: SetOff) {
  const { rows } = await client.query<{ same: boolean; stands: boolean }>(
    `SELECT m.released_at IS NULL AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state <> 'refused') AS stands,
       m.line_id IS NULL AND p.external_id LIKE $6 || $3 || '/%'
       AND coalesce(p.true_date, p.posting_date) = $4 AND EXISTS (SELECT FROM allocations a
         WHERE a.tenant_id = m.tenant_id AND a.match_id = m.id AND a.document_id = $7 AND abs(a.amount) = $5) AS same
     FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     WHERE m.tenant_id = $1 AND m.id = $2`,
    [tenant, asked.id, bill, asked.date, asked.amount, prefix, asked.from],
  );
  return rows.at(0);
}

async function sameSupplier(client: PoolClient, tenant: string, bill: string, from: string): Promise<boolean> {
  const { rows } = await client.query<{ same: boolean }>(
    `SELECT coalesce(a.contact_id = b.contact_id, ${sameName('a.party')} = ${sameName('b.party')}) AS same
     FROM documents a JOIN documents b ON b.tenant_id = a.tenant_id AND b.id = $3
     WHERE a.tenant_id = $1 AND a.id = $2`,
    [tenant, bill, from],
  );
  return rows.at(0)?.same === true;
}

const owing = ({ lines, paid }: OpenDocument) => lines.reduce((sum, line) => sum + line.gross, 0n) - paid;

export function judgeSetOff(amount: bigint, bill: OpenDocument, from: OpenDocument): Refused | undefined {
  const owed = -owing(from);
  const due = owing(bill);
  if (owed <= 0n) return refused({ code: 'not_owed', column: 'from', message: 'the supplier owes no money on this bill' });
  if (due <= 0n) return refused({ code: 'paid_already', message: 'the bill is paid already' });
  if (amount <= owed && amount <= due) return undefined;
  const most = formatAmount(owed < due ? owed : due, bill.currency);
  return refused({ code: 'outstanding', column: 'amount', message: `at most ${most} can be set off` });
}

async function judged(client: PoolClient, tenant: string, bill: string, asked: SetOff, given: By) {
  const books = await client.query<{ currency: string; zone: string }>(
    'SELECT home_currency AS currency, time_zone AS zone FROM books WHERE tenant_id = $1',
    [tenant],
  );
  const { currency, zone } = books.rows[0]!;
  const named = [bill, asked.from].map((document) => ({ document, amount: asked.amount }));
  const open = await openDocuments(client, tenant, named);
  const paying = open.find(({ id, kind }) => id === bill && kind === 'bill');
  if (!paying) return undefined;
  const credited = open.find(({ id, kind }) => id === asked.from && kind === 'bill');
  if (!credited || asked.from === bill) {
    return refused({ code: 'unknown_document', column: 'from', message: 'there is no other bill with this id' });
  }
  if (!(await sameSupplier(client, tenant, bill, asked.from))) {
    return refused({ code: 'other_supplier', column: 'from', message: 'the two bills are of different suppliers' });
  }
  if (paying.currency !== currency || credited.currency !== currency) {
    return refused({ code: 'not-built', message: 'a set-off in a foreign currency is not built yet' });
  }
  const dated = judgeOtherDate(asked.date, { opened: await openingDate(client, tenant), now: today(zone, given.now) });
  if (dated) return dated;
  const latest = await client.query<{ date: string | null }>(
    `SELECT max(coalesce(p.true_date, p.posting_date))::text AS date FROM credit_notes n
     JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id AND p.state <> 'refused'
     WHERE n.tenant_id = $1 AND n.document_id = $2`,
    [tenant, asked.from],
  );
  const { date: creditedOn } = latest.rows[0]!;
  if (creditedOn !== null && asked.date < creditedOn) {
    const message = `the set-off is not before ${creditedOn}, when the latest credit note of that bill was received`;
    return refused({ code: 'bad_date', column: 'date', message });
  }
  const amount = BigInt(asked.amount);
  const unfit = judgeSetOff(amount, paying, credited);
  if (unfit) return unfit;
  const booking = bookingDay(asked.date, given);
  if ('refused' in booking) return booking;
  const tax = await taxOn(client, tenant, asked.date);
  if ('refused' in tax) return tax;
  const terms = { currency, country: tax.country, registered: tax.settings !== undefined };
  const payment = judgeAllocation(-amount, paying, terms);
  if ('refused' in payment) return payment;
  const released = judgeAllocation(amount, credited, terms);
  if ('refused' in released) return released;
  const accounts = await accountsOf(client, tenant);
  const holding = (role: string) => accounts.find((each) => each.role === role);
  const roles = { tax: holding('tax'), taxPending: holding('tax_pending'), payable: holding('payable') };
  const settled = allocate(payment, -amount, roles);
  if ('code' in settled) return refused(settled);
  const freed = allocate(released, amount, roles);
  if ('code' in freed) return refused(freed);
  const lines = [...settled.settled, ...settled.due, ...freed.settled];
  return { currency, accounts, booking, lines, payment, released };
}

async function save(client: PoolClient, tenant: string, bill: string, asked: SetOff, given: By): Promise<Recorded> {
  const earlier = await stored(client, tenant, bill, asked);
  if (earlier) return earlier.same && earlier.stands ? { id: asked.id } : taken(asked.id, earlier);
  const found = await judged(client, tenant, bill, asked, given);
  if (!found || 'refused' in found) return found;
  const { currency, booking, lines, payment, released } = found;
  const before = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM postings WHERE tenant_id = $1 AND external_id LIKE $3 || $2 || '/%'
       AND reverses_posting_id IS NULL`,
    [tenant, bill, prefix],
  );
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'set_off', $3, $4, $5)`,
    [tenant, posting, `${prefix}${bill}/${before.rows[0]!.count + 1}`, booking.date, booking.trueDate],
  );
  for (const [position, { account, side, amount }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, account, side, String(amount), currency],
    );
  }
  await client.query('INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ($1, $2, $3)', [tenant, asked.id, posting]);
  for (const [index, { document, amount }] of [payment, released].entries()) {
    await client.query(
      'INSERT INTO allocations (tenant_id, match_id, position, document_id, amount) VALUES ($1, $2, $3, $4, $5)',
      [tenant, asked.id, index + 1, document, String(amount)],
    );
  }
  for (const due of payment.dues) await saveDue(client, tenant, due, posting, asked.date);
  await record(client, { tenant, at: given.now, by: given.by, action: 'coded', subject: asked.id });
  return { id: asked.id };
}

async function planned(client: PoolClient, tenant: string, bill: string, asked: SetOff, given: By) {
  const earlier = await stored(client, tenant, bill, asked);
  if (earlier) return taken(asked.id, earlier);
  const found = await judged(client, tenant, bill, asked, given);
  if (!found || 'refused' in found) return found;
  const { currency, accounts, booking, lines, payment } = found;
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const rows = await client.query<{ id: string; position: number; code: string }>(
    'SELECT id, position, code FROM tax_rows WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
    [tenant, payment.dues.map((due) => due.taxRow)],
  );
  const plan: BillPaymentPlan = {
    date: asked.date,
    entry: lines.map(({ account, side, amount }) => {
      const { code, name } = accounts.find(({ id }) => id === account)!;
      return { code, name, side, amount: money(amount) };
    }),
    tax: payment.dues.map((due) => {
      const { position: row, code } = rows.rows.find(({ id }) => id === due.taxRow)!;
      return { row, code, net: money(due.net), tax: money(due.tax), gross: money(due.gross) };
    }),
    ...(payment.dues.length && { dueDay: asked.date }),
  };
  return { plan, booking };
}

export async function planSetOff(
  database: Database,
  tenant: string,
  bill: string,
  asked: SetOff,
  given: By,
): Promise<BillPaymentPlan | Refused | undefined> {
  if (!isUuid(bill)) return undefined;
  const id = bill.toLowerCase();
  const done = await onFirstOpenDay(given, async (late) => {
    const found = await database.withTenant(tenant, (client) => planned(client, tenant, id, asked, { ...given, ...late }));
    return found ?? { found };
  });
  if ('refused' in done) return done;
  if (!('plan' in done)) return undefined;
  const { plan, booking } = done;
  if (!booking.trueDate) return plan;
  return { ...plan, moved: await movedPlan(database, tenant, booking, false, plan.dueDay) };
}

export async function setOff(
  database: Database,
  send: Send | null,
  tenant: string,
  bill: string,
  asked: SetOff,
  given: By,
): Promise<Recorded> {
  if (!isUuid(bill)) return undefined;
  const saved = await database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    return save(client, tenant, bill.toLowerCase(), asked, given);
  });
  if (saved && 'id' in saved) await send?.(tenant);
  return saved;
}
