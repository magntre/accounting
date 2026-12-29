import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { BillPaymentPlan, HeldMoney } from '../../../../libs/api/src/routes.ts';
import { judgeAllocation, shareOf, type OpenDocument } from '../bank/allocation.ts';
import { accountsOf, openDocuments, saveDue, taxOn } from '../bank/coding.ts';
import { heldRole, type HeldKind } from '../bank/money-held.ts';
import { allocate, entryPart, type Account, type EntryPart } from '../bank/parts.ts';
import { bookingDay, onFirstOpenDay } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { record } from '../users/events.ts';
import { stillHeld, stillUsed } from './held-standing.ts';
import { judgeOtherDate, taken, type By, type Recorded } from './paid-other.ts';
import { notHeld, unheldAmong } from './unheld.ts';

export type HeldUse = { id: string; date: string; from: string; part: number; amount: string };

const prefix = 'acc:held-use/';

export function readHeldUse(given: unknown): HeldUse | undefined {
  const { id, date, from, part, amount } = (given ?? {}) as Partial<Record<keyof HeldUse, unknown>>;
  if (typeof id !== 'string' || !isUuid(id) || typeof date !== 'string' || !isDate(date)) return undefined;
  if (typeof from !== 'string' || !isUuid(from) || !Number.isInteger(part) || (part as number) < 1 || (part as number) > 999) return undefined;
  if (typeof amount !== 'string' || !/^[1-9][0-9]{0,14}$/.test(amount)) return undefined;
  return { id, date, from, part: part as number, amount };
}

type Sums = { net: bigint; tax: bigint; gross: bigint };
type TaxOf = Sums & { home: Sums };

export type Source = { amount: bigint; home: bigint; row?: TaxOf };
export type Used = { amount: bigint; home: bigint; row: TaxOf };

export function takenFrom(source: Source, used: Used, amount: bigint): { home: bigint; row?: TaxOf } {
  const upTo = (whole: bigint) => shareOf(whole, used.amount + amount, source.amount);
  const sums = (whole: Sums, before: Sums): Sums => {
    const tax = upTo(whole.tax) - before.tax;
    const gross = upTo(whole.gross) - before.gross;
    return { net: gross - tax, tax, gross };
  };
  const row = source.row && { ...sums(source.row, used.row), home: sums(source.row.home, used.row.home) };
  return { home: upTo(source.home) - used.home, ...(row && { row }) };
}

type Found = Source & {
  kind: HeldKind;
  currency: string;
  contact: string | null;
  date: string;
  state: string;
  stands: boolean;
  taxRow: {
    direction: string;
    code: string;
    reason: string | null;
    rate: (string | null)[];
  } | null;
};

type SumColumns = 'net' | 'tax' | 'gross' | 'homeNet' | 'homeTax' | 'homeGross';

const rowSums = (row: Record<SumColumns, string>): TaxOf => ({
  net: BigInt(row.net),
  tax: BigInt(row.tax),
  gross: BigInt(row.gross),
  home: { net: BigInt(row.homeNet), tax: BigInt(row.homeTax), gross: BigInt(row.homeGross) },
});

const heldColumns = `h.kind, h.currency, h.amount::text AS amount, h.home_amount::text AS home, m.contact_id AS contact,
  coalesce(p.true_date, p.posting_date)::text AS date, p.state, ${stillHeld('h')} AS stands`;

async function heldSource(client: PoolClient, tenant: string, match: string, position: number): Promise<Found | undefined> {
  const { rows } = await client.query<
    Record<SumColumns, string> & Omit<Found, 'amount' | 'home' | 'row' | 'taxRow'> & Record<'amount' | 'home', string> & {
      direction: string | null; code: string; reason: string | null;
      rateQuoted: string | null; rateQuote: string | null; rateDate: string | null; rateSource: string | null;
    }
  >(
    `SELECT ${heldColumns}, t.direction, t.code, t.reason, t.net::text AS net, t.tax::text AS tax, t.gross::text AS gross,
       t.home_net::text AS "homeNet", t.home_tax::text AS "homeTax", t.home_gross::text AS "homeGross",
       t.rate_quoted::text AS "rateQuoted", t.rate_quote AS "rateQuote", t.rate_date::text AS "rateDate", t.rate_source AS "rateSource"
     FROM money_held h
     JOIN bank_matches m ON m.tenant_id = h.tenant_id AND m.id = h.match_id
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     LEFT JOIN tax_rows t ON t.tenant_id = h.tenant_id AND t.match_id = h.match_id AND t.position = h.position
     WHERE h.tenant_id = $1 AND h.match_id = $2 AND h.position = $3`,
    [tenant, match, position],
  );
  const found = rows.at(0);
  if (!found) return undefined;
  const { kind, currency, contact, date, state, stands, direction, code, reason } = found;
  const taxed = direction !== null && code !== 'outside';
  return {
    ...{ kind, currency, contact, date, state, stands, amount: BigInt(found.amount), home: BigInt(found.home) },
    ...(taxed && { row: rowSums(found) }),
    taxRow: taxed ? { direction, code, reason, rate: [found.rateQuoted, found.rateQuote, found.rateDate, found.rateSource] } : null,
  };
}

async function usedOf(client: PoolClient, tenant: string, match: string, position: number): Promise<Used> {
  const sum = (column: string) => `coalesce(sum(${column}), 0)::text`;
  const { rows } = await client.query<Record<SumColumns | 'amount' | 'home', string>>(
    `SELECT ${sum('u.amount')} AS amount, ${sum('u.home_amount')} AS home,
       ${sum('-t.net')} AS net, ${sum('-t.tax')} AS tax, ${sum('-t.gross')} AS gross,
       ${sum('-t.home_net')} AS "homeNet", ${sum('-t.home_tax')} AS "homeTax", ${sum('-t.home_gross')} AS "homeGross"
     FROM money_held_use u
     LEFT JOIN tax_rows t ON t.tenant_id = u.tenant_id AND t.match_id = u.match_id AND t.position = 1
     WHERE u.tenant_id = $1 AND u.held_match_id = $2 AND u.held_position = $3 AND ${stillUsed('u')}`,
    [tenant, match, position],
  );
  const found = rows[0]!;
  return { amount: BigInt(found.amount), home: BigInt(found.home), row: rowSums(found) };
}

type Judging = { source: Found; used: Used; invoice: OpenDocument; contact: string | null; invoiced: string };

export function judgeHeldUse({ date, amount }: HeldUse, { source, used, invoice, contact, invoiced }: Judging): Refused | undefined {
  const named = (code: string, column: string, message: string) => refused({ code, column, message });
  if (!source.stands) return named('unknown_held', 'from', 'this money held was undone or refused by the books');
  if (source.state !== 'booked') return named('not_booked', 'from', 'the money held is not in the books yet: try again shortly');
  if (!contact || contact !== source.contact) {
    return named('other_customer', 'from', 'the money is held for another customer than the one on this invoice');
  }
  if (source.currency !== invoice.currency) {
    return named('not-built', 'from', `money held in ${source.currency} pays only an invoice in ${source.currency}`);
  }
  const first = source.date > invoiced ? source.date : invoiced;
  if (date < first) return named('bad_date', 'date', `the day is not before ${first}, when both the money and the invoice existed`);
  const left = source.amount - used.amount;
  if (BigInt(amount) > left) {
    const message = left ? `only ${formatAmount(left, source.currency)} of this money is left` : 'all of this money is used';
    return named('outstanding', 'amount', message);
  }
}

async function booksOf(client: PoolClient, tenant: string) {
  const { rows } = await client.query<{ currency: string; zone: string }>(
    'SELECT home_currency AS currency, time_zone AS zone FROM books WHERE tenant_id = $1',
    [tenant],
  );
  return rows[0]!;
}

async function invoiceOf(client: PoolClient, tenant: string, id: string) {
  const { rows } = await client.query<{ contact: string | null; date: string; sent: boolean }>(
    `SELECT contact_id AS contact, document_date::text AS date, source_id IS NOT NULL AS sent FROM documents WHERE tenant_id = $1 AND id = $2`,
    [tenant, id],
  );
  return rows.at(0);
}

const inCurrency = (currency: string) => (part: EntryPart) => ({ ...part, currency });

type Entering = { home: string; currency: string; accounts: Account[]; amount: bigint; took: { home: bigint; row?: TaxOf } };

export function heldUseEntry({ home, currency, accounts, amount, took }: Entering, payment: Parameters<typeof allocate>[0] & { released?: bigint }) {
  const holding = (role: string) => accounts.find((each) => each.role === role);
  const roles = { tax: holding('tax'), taxPending: holding('tax_pending'), receivable: holding('receivable') };
  const settled = allocate(payment, amount, roles);
  if ('code' in settled) return refused(settled);
  const givenBack = took.row?.home.tax ?? 0n;
  const needed = missingRoles(holding, heldRole, ...(givenBack ? (['tax', 'tax_pending'] as const) : []));
  if (needed.length) return refused(noRole(...needed));
  const released = [
    ...entryPart(holding(heldRole)!.id, amount, 'debit'),
    ...settled.settled,
  ].map(inCurrency(currency));
  const back = givenBack
    ? [...entryPart(roles.tax!.id, givenBack, 'debit'), ...entryPart(roles.taxPending!.id, givenBack, 'credit')]
    : [];
  const lines = [...released, ...[...settled.due, ...back].map(inCurrency(home))];
  if (currency === home) return { lines };
  if (payment.released === undefined) return refused({ code: 'not-built', message: 'this invoice carries no home value to release' });
  const gain = took.home - payment.released;
  const missing = missingRoles(holding, 'fx_clearing', 'fx_result');
  if (gain && missing.length) return refused(noRole(...missing));
  const exchange = [...entryPart(holding('fx_clearing')?.id ?? '', -gain, 'credit'), ...entryPart(holding('fx_result')?.id ?? '', -gain, 'debit')];
  return { lines: [...lines, ...exchange.map(inCurrency(home))] };
}

async function judged(client: PoolClient, tenant: string, invoice: string, asked: HeldUse, given: By) {
  const { currency: home, zone } = await booksOf(client, tenant);
  const about = await invoiceOf(client, tenant, invoice);
  if (about?.sent) {
    return refused({ code: 'not-built', message: 'an invoice sent by the billing system cannot use money held yet' });
  }
  const [open] = await openDocuments(client, tenant, [{ document: invoice, amount: asked.amount }]);
  if (open?.kind !== 'invoice') return (await unheldAmong(client, tenant, [invoice])) ? notHeld('invoice') : undefined;
  const source = await heldSource(client, tenant, asked.from, asked.part);
  if (!source) return refused({ code: 'unknown_held', column: 'from', message: 'there is no money held with this id' });
  const used = await usedOf(client, tenant, asked.from, asked.part);
  const dates = { opened: await openingDate(client, tenant), now: today(zone, given.now) };
  const unfit =
    judgeOtherDate(asked.date, dates) ??
    judgeHeldUse(asked, { source, used, invoice: open, contact: about!.contact, invoiced: about!.date });
  if (unfit) return unfit;
  const booking = bookingDay(asked.date, given);
  if ('refused' in booking) return booking;
  const tax = await taxOn(client, tenant, asked.date);
  if ('refused' in tax) return tax;
  const amount = BigInt(asked.amount);
  const terms = { currency: source.currency, country: tax.country, registered: tax.settings !== undefined };
  const carried = source.currency === home ? { ...open, lines: open.lines.map((line) => ({ ...line, home: undefined })) } : open;
  const payment = judgeAllocation(amount, carried, terms);
  if ('refused' in payment) return payment;
  const took = takenFrom(source, used, amount);
  if (took.row?.tax && !tax.settings) {
    return refused({ code: 'not-registered', message: 'not registered for tax on this date, so the GST of the deposit cannot be moved' });
  }
  const accounts = await accountsOf(client, tenant);
  const entry = heldUseEntry({ home, currency: source.currency, accounts, amount, took }, payment);
  if ('refused' in entry) return entry;
  return { home, accounts, booking, source, took, payment, lines: entry.lines, registration: tax.settings && tax.registration };
}

async function stored(client: PoolClient, tenant: string, invoice: string, asked: HeldUse) {
  const { rows } = await client.query<{ same: boolean; stands: boolean }>(
    `SELECT m.released_at IS NULL AND NOT EXISTS (SELECT FROM postings r
         WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state NOT IN ('refused', 'conflicted')) AS stands,
       p.external_id LIKE $6 || $3 || '/%' AND coalesce(p.true_date, p.posting_date) = $4
       AND EXISTS (SELECT FROM money_held_use u WHERE u.tenant_id = m.tenant_id AND u.match_id = m.id
         AND u.held_match_id = $7 AND u.held_position = $8 AND u.amount = $5) AS same
     FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     WHERE m.tenant_id = $1 AND m.id = $2`,
    [tenant, asked.id, invoice, asked.date, asked.amount, prefix, asked.from, asked.part],
  );
  return rows.at(0);
}

async function save(client: PoolClient, tenant: string, invoice: string, asked: HeldUse, given: By): Promise<Recorded> {
  const earlier = await stored(client, tenant, invoice, asked);
  if (earlier) return earlier.same && earlier.stands ? { id: asked.id } : taken(asked.id, earlier);
  const found = await judged(client, tenant, invoice, asked, given);
  if (!found || 'refused' in found) return found;
  const { booking, lines, payment, source, took, registration } = found;
  const before = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM allocations a
     JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.kind = 'held_use'
     WHERE a.tenant_id = $1 AND a.document_id = $2`,
    [tenant, invoice],
  );
  const posting = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'held_use', $3, $4, $5)`,
    [tenant, posting, `${prefix}${invoice}/${before.rows[0]!.count + 1}`, booking.date, booking.trueDate],
  );
  for (const [position, { account, side, amount, currency }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, posting, position + 1, account, side, String(amount), currency],
    );
  }
  await client.query('INSERT INTO bank_matches (tenant_id, id, posting_id) VALUES ($1, $2, $3)', [tenant, asked.id, posting]);
  await client.query(
    'INSERT INTO allocations (tenant_id, match_id, position, document_id, amount, home_released) VALUES ($1, $2, 1, $3, $4, $5)',
    [tenant, asked.id, payment.document, String(payment.amount), payment.released?.toString() ?? null],
  );
  await client.query(
    `INSERT INTO money_held_use (tenant_id, match_id, held_match_id, held_position, amount, home_amount)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [tenant, asked.id, asked.from, asked.part, asked.amount, String(took.home)],
  );
  if (took.row && source.taxRow) {
    const { direction, code, reason, rate } = source.taxRow;
    const { net, tax, gross, home } = took.row;
    const row = randomUUID();
    await client.query(
      `INSERT INTO tax_rows (tenant_id, id, match_id, registration_id, position, direction, code, reason,
         currency, net, tax, gross, home_net, home_tax, home_gross, rate_quoted, rate_quote, rate_date, rate_source)
       VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        ...[tenant, row, asked.id, registration, direction, code, reason, source.currency],
        ...[-net, -tax, -gross, -home.net, -home.tax, -home.gross].map(String),
        ...rate,
      ],
    );
    const negated = { net: -net, tax: -tax, gross: -gross };
    await saveDue(client, tenant, { taxRow: row, ...negated }, posting, asked.date, { net: -home.net, tax: -home.tax, gross: -home.gross });
  }
  for (const due of payment.dues) await saveDue(client, tenant, due, posting, asked.date, due.home);
  await record(client, { tenant, at: given.now, by: given.by, action: 'coded', subject: asked.id });
  return { id: asked.id };
}

async function planned(client: PoolClient, tenant: string, invoice: string, asked: HeldUse, given: By) {
  const earlier = await stored(client, tenant, invoice, asked);
  if (earlier) return taken(asked.id, earlier);
  const found = await judged(client, tenant, invoice, asked, given);
  if (!found || 'refused' in found) return found;
  const { home, accounts, booking, lines, payment, source, took } = found;
  const money = (amount: bigint, currency = home) => ({ amount: String(amount), currency });
  const { rows } = await client.query<{ id: string; position: number; code: string }>(
    'SELECT id, position, code FROM tax_rows WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
    [tenant, payment.dues.map((due) => due.taxRow)],
  );
  const due = payment.dues.map((due) => {
    const { position: row, code } = rows.find(({ id }) => id === due.taxRow)!;
    const { net, tax, gross } = due.home ?? due;
    return { row, code, net: money(net), tax: money(tax), gross: money(gross) };
  });
  const back = took.row && source.taxRow ? [took.row.home] : [];
  const tax = [
    ...back.map(({ net, tax, gross }) => ({ row: asked.part, code: source.taxRow!.code, net: money(-net), tax: money(-tax), gross: money(-gross) })),
    ...due,
  ];
  const plan: BillPaymentPlan = {
    date: asked.date,
    entry: lines.map(({ account, side, amount, currency }) => {
      const { code, name } = accounts.find(({ id }) => id === account)!;
      return { code, name, side, amount: money(amount, currency) };
    }),
    tax,
    ...(tax.length && { dueDay: asked.date }),
  };
  return { plan, booking };
}

export async function planHeldUse(
  database: Database,
  tenant: string,
  invoice: string,
  asked: HeldUse,
  given: By,
): Promise<BillPaymentPlan | Refused | undefined> {
  if (!isUuid(invoice)) return undefined;
  const id = invoice.toLowerCase();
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

export async function useHeld(
  database: Database,
  send: Send | null,
  tenant: string,
  invoice: string,
  asked: HeldUse,
  given: By,
): Promise<Recorded> {
  if (!isUuid(invoice)) return undefined;
  const saved = await database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    return save(client, tenant, invoice.toLowerCase(), asked, given);
  });
  if (saved && 'id' in saved) await send?.(tenant);
  return saved;
}

export async function heldFor(client: PoolClient, tenant: string, invoice: string): Promise<HeldMoney[]> {
  const { rows } = await client.query<{ from: string; part: number; kind: HeldKind; date: string; currency: string; left: string }>(
    `SELECT * FROM (SELECT h.match_id AS "from", h.position AS part, h.kind, coalesce(p.true_date, p.posting_date)::text AS date, h.currency,
       (h.amount - coalesce((SELECT sum(u.amount) FROM money_held_use u
          WHERE u.tenant_id = h.tenant_id AND u.held_match_id = h.match_id AND u.held_position = h.position AND ${stillUsed('u')}), 0))::text AS "left"
     FROM money_held h
     JOIN bank_matches m ON m.tenant_id = h.tenant_id AND m.id = h.match_id
     JOIN documents d ON d.tenant_id = h.tenant_id AND d.id = $2 AND d.source_id IS NULL AND d.contact_id = m.contact_id AND d.currency = h.currency
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.state = 'booked'
     WHERE h.tenant_id = $1 AND ${stillHeld('h')}) x WHERE "left" <> '0' ORDER BY date, "from", part`,
    [tenant, invoice],
  );
  return rows.map(({ left, currency, ...held }) => ({ ...held, left: { amount: left, currency } }));
}
