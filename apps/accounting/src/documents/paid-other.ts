import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { BillPaymentPlan } from '../../../../libs/api/src/routes.ts';
import { bookingDay, onFirstOpenDay } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { planReversal, saveReversal } from '../books/reversal.ts';
import type { Send } from '../books/submit-opening.ts';
import { judgeAllocation } from '../bank/allocation.ts';
import { openDocuments, saveDue, settledBalances, taxOn } from '../bank/coding.ts';
import { allocate, entryPart, type EntryPart } from '../bank/parts.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { coveredBy, drawnFrom } from '../fx/carried.ts';
import { toHome } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import type { OpenDocument } from '../bank/allocation.ts';
import { refused, type Refused } from '../refusal.ts';
import { notHeld, unheldAmong, suppliedOn } from './unheld.ts';
import { record, type Actor } from '../users/events.ts';
import { owedBack, standing, type Creditable, type CreditableLine } from './credits.ts';
import { outOfUse } from '../books/not-in-use.ts';

export type OtherPayment = { id: string; date: string; account: string; amount: string };

type Books = { currency: string; zone: string };
export type By = { by: Actor; now: Date; lockedThrough?: string; bookOn?: string; maxAgeDays?: number };
export type Recorded = { id: string } | Refused | undefined;

export function readOtherPayment(given: unknown): OtherPayment | undefined {
  const { id, date, account, amount } = (given ?? {}) as Partial<Record<keyof OtherPayment, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || typeof date !== 'string' || !isDate(date)) return undefined;
  if (typeof account !== 'string' || !/^\P{Cc}{1,20}$/u.test(account)) return undefined;
  if (typeof amount !== 'string' || !/^[1-9][0-9]{0,14}$/.test(amount)) return undefined;
  return { id, date, account, amount };
}

type Account = { id: string; code: string; name: string; type: string; role: string | null; bank: boolean; stopped?: boolean };

export function judgeOtherAccount(account: Account | undefined): Refused | undefined {
  const column = 'account';
  if (!account) return refused({ code: 'unknown_account', column, message: 'no account has this code' });
  if (account.stopped) return refused({ ...outOfUse, column });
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

export function judgeClearingAccount(account: Account | undefined): Refused | undefined {
  const column = 'account';
  if (!account) return refused({ code: 'unknown_account', column, message: 'no account has this code' });
  if (account.bank || account.role !== 'gateway_clearing') {
    const message = 'money paid back through a gateway comes out of a gateway clearing account';
    return refused({ code: 'account', column, message });
  }
}

export function judgeOwedBack(invoice: Creditable): Refused | undefined {
  if (!owedBack(invoice)) return refused({ code: 'not_owed', message: 'no money is owed back on this invoice' });
}

type Way = {
  kind: 'paid_other' | 'refund';
  undone: string[];
  prefix: string;
  judgeAccount: (account: Account | undefined) => Refused | undefined;
  open: (client: PoolClient, tenant: string, document: string, amount: string) => Promise<OpenDocument | Refused | undefined>;
};

const otherWay: Way = {
  kind: 'paid_other',
  undone: ['paid_other', 'set_off'],
  prefix: 'acc:paid/',
  judgeAccount: judgeOtherAccount,
  open: async (client, tenant, document, amount) => {
    const [bill] = await openDocuments(client, tenant, [{ document, amount }]);
    if (bill?.kind === 'bill') return bill;
    return (await unheldAmong(client, tenant, [document])) ? notHeld('bill') : undefined;
  },
};

function heldAtHome({ home }: CreditableLine) {
  if (!home) return undefined;
  const { gross, tax, creditedGross, creditedTax, dueGross, dueTax } = home;
  return { gross: gross - creditedGross, tax: tax - creditedTax, dueGross, dueTax };
}

const refundWay: Way = {
  kind: 'refund',
  undone: ['refund', 'held_use'],
  prefix: 'acc:refund/',
  judgeAccount: judgeClearingAccount,
  open: async (client, tenant, document) => {
    const invoice = await standing(client, tenant, document, 'invoice');
    if (!invoice || 'refused' in invoice) return invoice;
    const unowed = judgeOwedBack(invoice);
    if (unowed) return unowed;
    const undoing = await client.query(
      `SELECT FROM credit_notes n JOIN postings r ON r.tenant_id = n.tenant_id AND r.reverses_posting_id = n.posting_id
         AND r.state = 'pending' WHERE n.tenant_id = $1 AND n.document_id = $2`,
      [tenant, document],
    );
    if (undoing.rowCount) return refused({ code: 'not_booked', message: 'a credit note of this invoice is being undone: try again shortly' });
    const { rows } = await client.query<{ number: string; supplied: string; taxRows: (string | null)[] }>(
      `SELECT d.number, ${suppliedOn('d')}::text AS supplied, array(SELECT t.id FROM document_lines l LEFT JOIN tax_rows t
           ON t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
         WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id ORDER BY l.position) AS "taxRows"
       FROM documents d WHERE d.tenant_id = $1 AND d.id = $2`,
      [tenant, document],
    );
    const { number, supplied, taxRows } = rows[0]!;
    const lines = invoice.lines.map((line, index) => ({
      taxRow: taxRows[index]!,
      gross: line.gross - line.creditedGross,
      tax: line.tax - line.creditedTax,
      dueGross: line.dueGross,
      dueTax: line.dueTax,
      supplyInfo: null,
      home: invoice.currency === invoice.home ? undefined : heldAtHome(line),
    }));
    const { currency, paid, released, dueSinceIssue } = invoice;
    return { id: document, kind: 'invoice', number, supplied, currency, paid, released, dueSinceIssue, lines };
  },
};

async function stored(client: PoolClient, tenant: string, document: string, asked: OtherPayment, { prefix }: Way) {
  const { rows } = await client.query<{ same: boolean; stands: boolean }>(
    `SELECT m.released_at IS NULL AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state <> 'refused') AS stands,
       m.line_id IS NULL AND p.external_id LIKE $7 || $3 || '/%'
       AND coalesce(p.true_date, p.posting_date) = $4 AND abs(a.amount) = $5 AND EXISTS (SELECT FROM posting_lines l
         JOIN accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
         WHERE l.tenant_id = m.tenant_id AND l.posting_id = p.id AND l.side = 'credit' AND c.code = $6) AS same
     FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     LEFT JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id
     WHERE m.tenant_id = $1 AND m.id = $2`,
    [tenant, asked.id, document, asked.date, asked.amount, asked.account, prefix],
  );
  return rows.at(0);
}

export function taken(id: string, { same, stands }: { same: boolean; stands: boolean }) {
  let message = 'a payment with this id is stored with other content';
  if (same) message = 'the payment with this id was undone or refused by the books: record it with a new id';
  if (same && stands) message = 'this payment is recorded already';
  return refused({ code: 'payment_exists', message, ...(same && stands && { value: id }) });
}

async function judged(client: PoolClient, tenant: string, document: string, asked: OtherPayment, given: By, way: Way) {
  const books = await client.query<Books>(
    'SELECT home_currency AS currency, time_zone AS zone FROM books WHERE tenant_id = $1',
    [tenant],
  );
  const { currency, zone } = books.rows[0]!;
  const open = await way.open(client, tenant, document, asked.amount);
  if (!open || 'refused' in open) return open;
  if (open.currency !== currency && way.kind !== 'refund') {
    return refused({ code: 'not-built', message: `a ${open.kind} in ${open.currency} is paid from a bank line` });
  }
  const opened = await openingDate(client, tenant);
  const dated = judgeOtherDate(asked.date, { opened, now: today(zone, given.now) });
  if (dated) return dated;
  const accounts = await client.query<Account>(
    `SELECT a.id, a.code, a.name, a.type, a.role,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
       a.stopped_at IS NOT NULL AS stopped
     FROM accounts a WHERE a.tenant_id = $1`,
    [tenant],
  );
  const account = accounts.rows.find(({ code }) => code === asked.account);
  const unfit = way.judgeAccount(account);
  if (unfit) return unfit;
  const booking = bookingDay(asked.date, given);
  if ('refused' in booking) return booking;
  const tax = await taxOn(client, tenant, asked.date);
  if ('refused' in tax) return tax;
  const value = -BigInt(asked.amount);
  const allocation = judgeAllocation(value, open, { currency: open.currency, country: tax.country, registered: tax.settings !== undefined });
  if ('refused' in allocation) return allocation;
  const holding = (role: string) => accounts.rows.find((each) => each.role === role);
  const roles = { tax: holding('tax'), taxPending: holding('tax_pending'), payable: holding('payable'), receivable: holding('receivable') };
  const moved = allocate(allocation, value, roles);
  if ('code' in moved) return refused(moved);
  const inCurrency = (code: string) => (part: EntryPart) => ({ ...part, currency: code });
  const own = [...entryPart(account!.id, value, 'debit'), ...moved.settled].map(inCurrency(open.currency));
  const lines = [...own, ...moved.due.map(inCurrency(currency))];
  const found = { open, currency, accounts: accounts.rows, booking, lines, allocation, warnings: [...allocation.warnings] };
  if (open.currency === currency) return { ...found, movement: undefined };
  const missing = missingRoles(holding, 'fx_clearing', 'fx_result');
  if (missing.length) return refused(noRole(...missing));
  const gateway = { account: account!.id, currency: open.currency, amount: -value };
  const gave = await givenUp(client, tenant, gateway, { home: currency, date: asked.date, heldOn: booking.date, maxAgeDays: given.maxAgeDays ?? 0 });
  if ('refused' in gave) return gave;
  const loss = gave.value + allocation.released!;
  const exchange = [...entryPart(holding('fx_clearing')!.id, loss, 'credit'), ...entryPart(holding('fx_result')!.id, loss, 'debit')];
  if (gave.below) found.warnings.push('The gateway clearing account goes below zero. Its payout or a transfer into it brings it back.');
  return { ...found, lines: [...lines, ...exchange.map(inCurrency(currency))], movement: { ...gateway, value: gave.value } };
}

type Gateway = { account: string; currency: string; amount: bigint };
type Valued = { home: string; date: string; heldOn: string; maxAgeDays: number };

async function givenUp(client: PoolClient, tenant: string, { account, currency, amount }: Gateway, { home, date, heldOn, maxAgeDays }: Valued) {
  const balances = await settledBalances(client, tenant, { account, currency, date: heldOn });
  if ('refused' in balances) return balances;
  const covered = coveredBy(balances, amount);
  if (!covered.short) return drawnFrom(covered, amount, 0n);
  const rate = await rateOn(client, tenant, currency, date, maxAgeDays);
  if ('refused' in rate) return rate;
  const excess = toHome({ minor: covered.short, currency }, rate, home)?.minor;
  if (excess === undefined) return refused({ code: 'too_large', message: 'the home value of the amount is too large' });
  return drawnFrom(covered, amount, excess);
}

async function save(client: PoolClient, tenant: string, document: string, asked: OtherPayment, given: By, way: Way): Promise<Recorded> {
  const earlier = await stored(client, tenant, document, asked, way);
  if (earlier) return earlier.same && earlier.stands ? { id: asked.id } : taken(asked.id, earlier);
  const found = await judged(client, tenant, document, asked, given, way);
  if (!found || 'refused' in found) return found;
  const { open, booking, lines, allocation, movement } = found;
  const paid = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM postings WHERE tenant_id = $1 AND external_id LIKE $3 || $2 || '/%'
       AND reverses_posting_id IS NULL`,
    [tenant, open.id, way.prefix],
  );
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, $6, $3, $4, $5)`,
    [tenant, posting, `${way.prefix}${open.id}/${paid.rows[0]!.count + 1}`, booking.date, booking.trueDate, way.kind],
  );
  for (const [position, { account: held, side, amount, currency }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, held, side, String(amount), currency],
    );
  }
  if (movement) {
    await client.query(
      `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, movement.account, movement.currency, booking.date, String(-movement.amount), String(-movement.value)],
    );
  }
  await client.query('INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ($1, $2, $3)', [tenant, asked.id, posting]);
  await client.query(
    'INSERT INTO allocations (tenant_id, match_id, position, document_id, amount, home_released) VALUES ($1, $2, 1, $3, $4, $5)',
    [tenant, asked.id, open.id, String(allocation.amount), movement ? String(allocation.released) : null],
  );
  for (const due of allocation.dues) await saveDue(client, tenant, due, posting, asked.date, due.home);
  await record(client, { tenant, at: given.now, by: given.by, action: 'coded', subject: asked.id });
  return { id: asked.id };
}

async function planned(client: PoolClient, tenant: string, document: string, asked: OtherPayment, given: By, way: Way) {
  const earlier = await stored(client, tenant, document, asked, way);
  if (earlier) return taken(asked.id, earlier);
  const found = await judged(client, tenant, document, asked, given, way);
  if (!found || 'refused' in found) return found;
  const { currency: home, accounts, booking, lines, allocation, warnings } = found;
  const money = (amount: bigint, currency = home) => ({ amount: String(amount), currency });
  const rows = await client.query<{ id: string; position: number; code: string }>(
    'SELECT id, position, code FROM tax_rows WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
    [tenant, allocation.dues.map((due) => due.taxRow)],
  );
  const plan: BillPaymentPlan = {
    date: asked.date,
    entry: lines.map(({ account, side, amount, currency }) => {
      const { code, name } = accounts.find(({ id }) => id === account)!;
      return { code, name, side, amount: money(amount, currency) };
    }),
    tax: allocation.dues.map((due) => {
      const { position: row, code } = rows.rows.find(({ id }) => id === due.taxRow)!;
      const { net, tax, gross } = due.home ?? due;
      return { row, code, net: money(net), tax: money(tax), gross: money(gross) };
    }),
    ...(allocation.dues.length && { dueDay: asked.date }),
    ...(warnings.length && { warnings }),
  };
  return { plan, booking };
}

export async function planOtherPayment(
  database: Database,
  tenant: string,
  document: string,
  asked: OtherPayment,
  given: By,
  way = otherWay,
): Promise<BillPaymentPlan | Refused | undefined> {
  if (!isUuid(document)) return undefined;
  const done = await onFirstOpenDay(given, async (late) => {
    const found = await database.withTenant(tenant, (client) => planned(client, tenant, document, asked, { ...given, ...late }, way));
    return found ?? { found };
  });
  if ('refused' in done) return done;
  if (!('plan' in done)) return undefined;
  const { plan, booking } = done;
  if (!booking.trueDate) return plan;
  return { ...plan, moved: await movedPlan(database, tenant, booking, false, plan.dueDay) };
}

export async function payOther(
  database: Database,
  send: Send | null,
  tenant: string,
  document: string,
  asked: OtherPayment,
  given: By,
  way = otherWay,
): Promise<Recorded> {
  if (!isUuid(document)) return undefined;
  const saved = await database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    return save(client, tenant, document, asked, given, way);
  });
  if (saved && 'id' in saved) await send?.(tenant);
  return saved;
}

export const refundThroughGateway = (
  database: Database,
  send: Send | null,
  tenant: string,
  document: string,
  asked: OtherPayment,
  given: By,
) => payOther(database, send, tenant, document, asked, given, refundWay);

export const planRefund = (database: Database, tenant: string, document: string, asked: OtherPayment, given: By) =>
  planOtherPayment(database, tenant, document, asked, given, refundWay);

export async function undoOtherPayment(
  database: Database,
  send: Send | null,
  tenant: string,
  { document, payment, bookOn, lockedThrough }: { document: string; payment: string; bookOn?: string; lockedThrough?: string },
  { by, now }: { by: Actor; now: Date },
  way = otherWay,
): Promise<Recorded> {
  if (!isUuid(document) || !isUuid(payment)) return undefined;
  const found = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ key: string; state: string; released: boolean }>(
      `SELECT p.external_id AS key, p.state, m.released_at IS NOT NULL AS released
       FROM bank_matches m
       JOIN allocations a ON a.tenant_id = m.tenant_id AND a.match_id = m.id AND a.document_id = $2
       JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       WHERE m.tenant_id = $1 AND m.id = $3 AND m.line_id IS NULL AND p.kind = ANY($4)`,
      [tenant, document, payment, way.undone],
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

export const undoRefund = (
  database: Database,
  send: Send | null,
  tenant: string,
  asked: Parameters<typeof undoOtherPayment>[3],
  given: { by: Actor; now: Date },
) => undoOtherPayment(database, send, tenant, asked, given, refundWay);
