import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { creditedLine, creditsOf } from '../documents/credited.ts';
import { closedThrough, laterLock } from '../books/closes.ts';
import { bookingDay, type Late } from '../books/first-open-day.ts';
import { refused, type Refused } from '../refusal.ts';
import { typedInvoice } from '../documents/unheld.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import { dayAfter } from '../dates.ts';
import type { Stored } from '../fx/guard.ts';
import { heldOnEveryDay } from '../fx/movements.ts';
import { toHome } from '../fx/rate.ts';
import { share } from '../fx/carried.ts';
import { rateOn } from '../fx/rates.ts';
import { foreignCurrencies, formatAmount } from '../money.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import {
  bookInvoice,
  bookPayments,
  keyOf,
  repaying,
  suppliedOn,
  type BookedLine,
  type BookedPayment,
  type Due,
  type Books,
  type Entry,
} from './booking.ts';
import type { Delivery, Sale, SalePayment } from './delivery.ts';
import type { Contact } from './contacts.ts';
import type { BookReason } from './intake.ts';
import { paidFromBank } from '../bank/coding.ts';
import { dueSinceIssue } from '../documents/tax-day.ts';

type Standing = { id: string; dueSinceIssue: boolean; currency: string; lines: (BookedLine & { taxRow: string | null })[]; paid: bigint; released?: bigint };
type Given = Books & { registrationId?: string; rates: Map<string, Stored> };
type Needed = { currency: string; dates: string[]; maxAgeDays: number };
type Dated = (entry: Entry) => [Entry, string | null];

export class NoRoleAccount extends Error {
  readonly roles: string;

  constructor(...roles: string[]) {
    super(`no account has the role ${roles.join(', ')}`);
    this.roles = roles.join(' ');
  }
}

export class NotBookable extends Error {
  readonly code: 'paid_before_opening' | 'gst_before_books' | 'open_item_differs';
  readonly value: string | undefined;

  constructor(code: NotBookable['code'], message: string, value?: string) {
    super(message);
    this.code = code;
    this.value = value;
  }
}

async function ratesOn(client: PoolClient, tenant: string, { currency, dates, maxAgeDays }: Needed) {
  const rates = new Map<string, Stored>();
  for (const date of new Set(dates)) {
    const rate = await rateOn(client, tenant, currency, date, maxAgeDays);
    if ('refused' in rate) return undefined;
    rates.set(date, rate);
  }
  return rates;
}

async function booksOn(client: PoolClient, tenant: string, date: string, needed: Needed): Promise<Given> {
  const found = await registration(client, tenant);
  if ('refused' in found) throw new Error('the books are not set up');
  const current = found.history.some(({ startsOn }) => startsOn <= date) ? settingsOn(found, date) : undefined;
  if (current && 'refused' in current) throw new Error('the tax settings are not usable');
  const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [
    tenant,
  ]);
  const roles = await client.query<{ role: string; id: string }>(
    `SELECT role, id FROM accounts WHERE tenant_id = $1
       AND role IN ('receivable', 'sales', 'tax', 'tax_pending', 'opening_balances', 'fx_clearing', 'fx_result')`,
    [tenant],
  );
  const account = (role: string) => {
    const held = roles.rows.find((row) => row.role === role);
    if (held) return held.id;
    const unpaid = current?.settings.basis === 'invoice' ? [] : ['tax_pending'];
    const booked = ['receivable', 'sales', 'tax', ...unpaid, ...(rates ? ['fx_clearing', 'fx_result'] : [])];
    throw new NoRoleAccount(...new Set([role, ...booked.filter((each) => !roles.rows.some((row) => row.role === each))]));
  };
  const gateways = await client.query<{ gateway: string; currency: string; account: string }>(
    `SELECT DISTINCT ON (gateway, currency) gateway, currency, account_id AS account
     FROM gateways WHERE tenant_id = $1 ORDER BY gateway, currency, seq DESC`,
    [tenant],
  );
  const home = books.rows[0]!.currency;
  const { currency } = needed;
  const rates = foreignCurrencies.includes(currency) && currency !== home ? await ratesOn(client, tenant, needed) : undefined;
  return {
    currency: home,
    rates: rates ?? new Map(),
    foreign: rates && {
      currency,
      toHome: (minor, on) => toHome({ minor, currency }, rates.get(on)!, home)?.minor,
      get clearing() {
        return account('fx_clearing');
      },
      get result() {
        return account('fx_result');
      },
    },
    settings: current?.settings,
    tax: found.country.tax,
    registrationId: found.id,
    accounts: {
      get receivable() {
        return account('receivable');
      },
      get sales() {
        return account('sales');
      },
      get tax() {
        return account('tax');
      },
      get taxPending() {
        return account('tax_pending');
      },
      get opening() {
        return account('opening_balances');
      },
    },
    gateway: (gateway, currency) =>
      gateways.rows.find((row) => row.gateway === gateway && row.currency === currency)?.account,
  };
}

function rateColumns(rate: Stored | undefined): (string | null)[] {
  return rate ? [rate.quoted, rate.quote, rate.date, rate.source] : [null, null, null, null];
}

export async function standingOf(client: PoolClient, tenant: string, sourceId: string): Promise<Standing | undefined> {
  const { rows } = await client.query<{
    id: string;
    currency: string;
    homeNet: string | null;
    homeTax: string | null;
    homeGross: string | null;
    homeDueGross: string;
    homeDueTax: string;
    net: string | null;
    tax: string;
    gross: string;
    taxRow: string | null;
    code: BookedLine['code'] | null;
    dueGross: string;
    dueTax: string;
    paid: string;
    released: string;
    unvalued: string;
    dueSinceIssue: boolean;
    bookedHome: string | null;
    bookedGross: string;
  }>(
    `SELECT d.id, d.currency, ${dueSinceIssue('d')} AS "dueSinceIssue", (l.net - ${creditedLine('net', 'l')})::text AS net,
       (l.tax - ${creditedLine('tax', 'l')})::text AS tax, (l.gross - ${creditedLine('gross', 'l')})::text AS gross,
       t.id AS "taxRow", t.code, (l.home_net - ${creditedLine('home_net', 'l')})::text AS "homeNet",
       (l.home_tax - ${creditedLine('home_tax', 'l')})::text AS "homeTax",
       (l.home_gross - ${creditedLine('home_gross', 'l')})::text AS "homeGross",
       coalesce(u.gross, 0)::text AS "dueGross", coalesce(u.tax, 0)::text AS "dueTax",
       coalesce(u.home_gross, 0)::text AS "homeDueGross", coalesce(u.home_tax, 0)::text AS "homeDueTax",
       ((SELECT coalesce(sum(i.amount), 0) FROM invoice_payments i
        WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND payment_not_refused(i)) + ${paidFromBank})::text AS paid,
       (SELECT coalesce(sum(i.home_released), 0) FROM invoice_payments i WHERE i.tenant_id = d.tenant_id
          AND i.document_id = d.id AND payment_not_refused(i))::text AS released,
       (SELECT coalesce(sum(i.amount), 0) FROM invoice_payments i WHERE i.tenant_id = d.tenant_id
          AND i.document_id = d.id AND i.home_released IS NULL AND payment_not_refused(i))::text AS unvalued,
       (sum(l.home_gross) OVER ())::text AS "bookedHome", coalesce(sum(l.gross) OVER (), 0)::text AS "bookedGross"
     FROM documents d
     LEFT JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     LEFT JOIN tax_rows t ON t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
     LEFT JOIN LATERAL (SELECT sum(x.gross) AS gross, sum(x.tax) AS tax, sum(x.home_gross) AS home_gross,
         sum(x.home_tax) AS home_tax FROM tax_dues x
       WHERE x.tenant_id = t.tenant_id AND x.tax_row_id = t.id AND NOT EXISTS (SELECT FROM postings p
         WHERE p.tenant_id = x.tenant_id AND p.id = x.posting_id
           AND (p.state = 'refused' AND p.kind IN ('invoice', 'payment', 'bank', 'reversal', 'refund')
             OR p.state = 'conflicted' AND p.kind = 'reversal'))) u ON true
     WHERE d.tenant_id = $1 AND d.source_id = $2 ORDER BY l.position`,
    [tenant, sourceId],
  );
  if (!rows.length) return undefined;
  const { bookedHome, bookedGross, released, unvalued } = rows[0]!;
  return {
    ...(bookedHome !== null && { released: BigInt(released) + share(BigInt(bookedHome), BigInt(unvalued), BigInt(bookedGross) || 1n) }),
    id: rows[0]!.id,
    currency: rows[0]!.currency,
    dueSinceIssue: rows[0]!.dueSinceIssue,
    paid: BigInt(rows[0]!.paid),
    lines: rows.filter(({ net }) => net !== null).map((row) => ({
      code: row.code ?? 'outside',
      taxRow: row.taxRow,
      net: BigInt(row.net!),
      tax: BigInt(row.tax),
      gross: BigInt(row.gross),
      dueGross: BigInt(row.dueGross),
      dueTax: BigInt(row.dueTax),
      home: {
        net: BigInt(row.homeNet ?? row.net!),
        tax: BigInt(row.homeTax ?? row.tax),
        gross: BigInt(row.homeGross ?? row.gross),
        dueGross: BigInt(row.homeDueGross),
        dueTax: BigInt(row.homeDueTax),
      },
    })),
  };
}

export async function post(
  client: PoolClient,
  tenant: string,
  kind: 'invoice' | 'payment' | 'bill',
  { key, date, lines }: Entry,
  saleCurrency: string,
  trueDate: string | null = null,
): Promise<string | undefined> {
  const id = randomUUID();
  const { rowCount } = await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tenant_id, external_id) WHERE state <> 'refused' DO NOTHING`,
    [tenant, id, kind, key, date, trueDate],
  );
  if (!rowCount) return undefined;
  for (const [position, { account, side, amount, currency = saleCurrency }] of lines.entries()) {
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, id, position + 1, account, side, String(amount), currency],
    );
  }
  return id;
}

async function pay(
  client: PoolClient,
  tenant: string,
  document: string,
  taxRows: (string | null)[],
  payments: SalePayment[],
  booked: BookedPayment[],
  currency: string,
  books: Given,
  dated: Dated,
  attempt = 1,
): Promise<BookReason | undefined> {
  for (const planned of booked) {
    const account = planned.movement?.account;
    const held = account && (await heldOnEveryDay(client, tenant, { account, currency }));
    const { key, entry, dues, movement } = held ? repaying(held, planned, books) : planned;
    const home = planned.released === undefined ? null : String(planned.released);
    const payment = payments.find((candidate) => candidate.key === key)!;
    const [open, trueDate] = dated(entry);
    const posting = await post(client, tenant, 'payment', open, currency, trueDate);
    if (!posting) return 'PAYMENT_ID_IN_USE';
    const { rowCount } = await client.query(
      `INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount, home_released, attempt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING`,
      [tenant, payment.gateway, payment.id, document, posting, payment.date, String(payment.applied), home, attempt],
    );
    if (!rowCount) return 'PAYMENT_ID_IN_USE';
    if (movement) {
      const { account, date, foreign, home } = movement;
      await client.query(
        `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount,
           rate_quoted, rate_quote, rate_date, rate_source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [tenant, posting, account, currency, date, String(foreign), String(home), ...rateColumns(books.rates.get(date))],
      );
    }
    await keepDues(client, tenant, posting, payment.date, taxRows, dues);
  }
  return undefined;
}

async function keepDues(client: PoolClient, tenant: string, posting: string, date: string, taxRows: (string | null)[], dues: Due[]) {
  for (const { line, net, tax, gross, home } of dues) {
    await client.query(
      `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ...[tenant, randomUUID(), taxRows[line], posting, date],
        ...[net, tax, gross, home.net, home.tax, home.gross].map(String),
      ],
    );
  }
}

const owing = ({ lines, paid }: Standing) => lines.reduce((sum, { gross }) => sum + gross, 0n) - paid;

export async function stillOwed(client: PoolClient, tenant: string, posting: string): Promise<boolean> {
  const { rows } = await client.query<{ sourceId: string; amount: string }>(
    `SELECT d.source_id AS "sourceId", i.amount::text AS amount
     FROM invoice_payments i JOIN documents d ON d.tenant_id = i.tenant_id AND d.id = i.document_id
     WHERE i.tenant_id = $1 AND i.posting_id = $2`,
    [tenant, posting],
  );
  if (!rows[0]) return false;
  return BigInt(rows[0].amount) <= owing((await standingOf(client, tenant, rows[0].sourceId))!);
}

export async function payAgain(
  client: PoolClient,
  tenant: string,
  posting: string,
  maxAgeDays: number,
  { lockedThrough = '', bookOn }: Late,
): Promise<string | Refused | undefined> {
  await lockPostings(client, tenant);
  const { rows } = await client.query<Record<'sourceId' | 'gateway' | 'id' | 'date' | 'saleDate' | 'amount', string> & { attempt: number }>(
    `SELECT d.source_id AS "sourceId", i.gateway, i.payment_id AS id, i.paid_on::text AS date,
       d.document_date::text AS "saleDate", i.amount::text AS amount, i.attempt
     FROM invoice_payments i JOIN documents d ON d.tenant_id = i.tenant_id AND d.id = i.document_id
     WHERE i.tenant_id = $1 AND i.posting_id = $2`,
    [tenant, posting],
  );
  if (!rows[0]) return undefined;
  const { sourceId, gateway, id, date, saleDate, amount, attempt } = rows[0];
  const standing = (await standingOf(client, tenant, sourceId))!;
  const { currency, lines, paid } = standing;
  const applied = BigInt(amount);
  if (applied > owing(standing)) {
    return refused({ code: 'owes_less', message: 'the invoice no longer owes as much as this payment' });
  }
  const closed = laterLock(await closedThrough(client, tenant), lockedThrough);
  const day = bookingDay(date, { lockedThrough: closed, bookOn });
  if ('refused' in day) return day;
  const books = await booksOn(client, tenant, saleDate, { currency, dates: [date], maxAgeDays });
  const taxRows = lines.map(({ taxRow }) => taxRow);
  const key = JSON.stringify([gateway, id]);
  const payment = { key, id, gateway, date, applied, currency };
  const settings = taxRows.some((row) => row !== null) ? books.settings : undefined;
  const given = { ...books, settings, dueSinceIssue: standing.dueSinceIssue };
  const planned = bookPayments(currency, lines, paid, [payment], given, standing.released);
  const reason =
    'reason' in planned
      ? planned.reason
      : await pay(client, tenant, standing.id, taxRows, [payment], planned.booked, currency, books, (entry) => [
          { ...entry, date: day.date },
          day.trueDate,
        ], attempt + 1);
  if (reason) return refused({ code: 'not_bookable', value: reason, message: `the payment cannot be booked: ${reason}` });
  const made = await client.query<{ id: string }>(
    `SELECT id FROM postings WHERE tenant_id = $1 AND external_id = $2 AND state <> 'refused'`,
    [tenant, keyOf('pay', key)],
  );
  return made.rows[0]!.id;
}

const sender = (id: string) => `SELECT id FROM contacts WHERE tenant_id = $1 AND source_id = ${id}`;

async function create(
  client: PoolClient,
  tenant: string,
  sourceId: string,
  contact: Contact,
  sale: Sale,
  maxAgeDays: number,
  dated: Dated,
  taxWithPayment = false,
): Promise<BookReason | undefined> {
  const supplied = suppliedOn(sale);
  const dates = [supplied, ...sale.payments.map(({ date }) => date)];
  const books = await booksOn(client, tenant, sale.date, { currency: sale.currency, dates, maxAgeDays });
  const taxed = taxWithPayment && sale.lines.some(({ tax }) => tax !== 0n);
  const returned = taxed && books.settings?.basis === 'invoice';
  if (taxed && !returned && books.settings?.basis !== 'payments') {
    throw new NotBookable('gst_before_books', 'its GST would belong to a period before these books, as the GST basis for its date is not the payments basis');
  }
  const booking = bookInvoice(sourceId, sale, returned ? { ...books, returnedGstAccount: books.accounts.opening } : books);
  if ('reason' in booking) return booking.reason;
  const open = await client.query(
    `SELECT FROM documents WHERE tenant_id = $1 AND kind = 'invoice' AND number = $2
       AND source_id IS NULL AND removed_at IS NULL`,
    [tenant, sale.number],
  );
  if (open.rowCount) return 'NUMBER_IN_USE';
  const id = randomUUID();
  const rate = rateColumns(books.rates.get(supplied));
  const { rowCount } = await client.query(
    `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id,
       rate_quoted, rate_quote, rate_date, rate_source, contact_id)
     VALUES ($1, $2, 'invoice', $3, $4, $5, $6, $7, $8, $9, $10, $11, (${sender('$12')})) ON CONFLICT DO NOTHING`,
    [tenant, id, sale.number, contact.name, sale.date, sale.currency, sourceId, ...rate, contact.sourceId],
  );
  if (!rowCount) return 'NUMBER_IN_USE';
  const taxRows: (string | null)[] = [];
  for (const [index, { code, reason, description, net, tax, gross, home }] of booking.lines.entries()) {
    const position = index + 1;
    const amounts = [net, tax, gross].map(String);
    const homeAmounts = [home.net, home.tax, home.gross].map(String);
    await client.query(
      `INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, description,
         home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ...[tenant, id, position, books.accounts.sales, ...amounts, description],
        ...(books.foreign ? homeAmounts : [null, null, null]),
      ],
    );
    const taxRow = books.settings ? randomUUID() : null;
    taxRows.push(taxRow);
    if (!taxRow) continue;
    await client.query(
      `INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code, reason,
         currency, net, tax, gross, home_net, home_tax, home_gross, rate_quoted, rate_quote, rate_date, rate_source)
       VALUES ($1, $2, $3, $4, $5, 'sale', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        ...[tenant, taxRow, id, books.registrationId, position, code, reason, sale.currency],
        ...[...amounts, ...homeAmounts, ...rate],
      ],
    );
  }
  if (booking.invoice) {
    const [entry, trueDate] = dated(booking.invoice);
    const posting = await post(client, tenant, 'invoice', entry, sale.currency, trueDate);
    if (!posting) throw new Error('the key of the invoice entry is taken');
    await keepDues(client, tenant, posting, sale.date, taxRows, booking.issued);
  }
  return pay(client, tenant, id, taxRows, sale.payments, booking.payments, sale.currency, books, dated);
}

async function numberTaken(client: PoolClient, tenant: string, sourceId: string, number: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT FROM documents WHERE tenant_id = $1 AND number = $2 AND source_id IS NOT NULL AND removed_at IS NULL
     UNION ALL SELECT FROM sent_invoices WHERE tenant_id = $1 AND unbooked_number = $2 AND source_id <> $3`,
    [tenant, number, sourceId],
  );
  return !!rowCount;
}

export const untouched = `NOT EXISTS (SELECT FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
    WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)
  AND NOT EXISTS (SELECT FROM (${creditsOf}) n WHERE n.tenant_id = d.tenant_id AND n.document_id = d.id)`;

async function misentered(client: PoolClient, tenant: string, sale: Sale, open: bigint): Promise<string | undefined> {
  const { rows } = await client.query<{ currency: string; total: string; free: boolean }>(
    `SELECT d.currency, sum(l.gross)::text AS total, ${untouched} AS free
     FROM documents d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     WHERE d.tenant_id = $1 AND d.kind = 'invoice' AND d.number = $2 AND d.source_id IS NULL AND d.removed_at IS NULL AND NOT ${typedInvoice('d')}
     GROUP BY d.tenant_id, d.id ORDER BY d.party`,
    [tenant, sale.number],
  );
  const taking = rows.filter(({ free, currency, total }) => free && currency === sale.currency && total === String(open));
  if (!rows.length || taking.length === 1) return undefined;
  if (taking.length > 1) return 'and so does another open invoice';
  const item = rows[0]!;
  if (!item.free) return 'and already has a payment or credit';
  if (item.currency !== sale.currency) return `but another currency (${item.currency}, not ${sale.currency})`;
  return `but another amount (${formatAmount(BigInt(item.total), item.currency)}, not ${formatAmount(open, sale.currency)})`;
}

async function attach(
  client: PoolClient,
  tenant: string,
  sourceId: string,
  contact: Contact,
  sale: Sale,
  open: bigint,
): Promise<{ party: string } | 'BEFORE_OPENING_UNMATCHED'> {
  const { rows } = await client.query<{ id: string; party: string }>(
    `SELECT d.id, d.party FROM documents d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     WHERE d.tenant_id = $1 AND d.kind = 'invoice' AND d.number = $2 AND d.currency = $3
       AND d.source_id IS NULL AND NOT ${typedInvoice('d')} AND d.removed_at IS NULL AND ${untouched}
     GROUP BY d.tenant_id, d.id HAVING sum(l.gross) = $4`,
    [tenant, sale.number, sale.currency, String(open)],
  );
  if (rows.length !== 1) return 'BEFORE_OPENING_UNMATCHED';
  await client.query(
    `UPDATE documents SET source_id = $3, contact_id = coalesce((${sender('$4')}), contact_id) WHERE tenant_id = $1 AND id = $2`,
    [tenant, rows[0]!.id, sourceId, contact.sourceId],
  );
  return rows[0]!;
}

export async function recordSale(
  client: PoolClient,
  tenant: string,
  { invoiceId, contact, sale }: Delivery,
  payments: string[],
  maxAgeDays: number,
  { lockedThrough = '', bookOn }: Late = {},
  pressed?: { matched?: string },
): Promise<BookReason | undefined> {
  if (!contact || !sale) throw new Error('only a delivery that is not held is booked');
  await lockPostings(client, tenant);
  let closed = laterLock(await closedThrough(client, tenant), lockedThrough);
  let unnamed = false;
  const dated: Dated = (entry) => {
    if (entry.date > closed) return [entry, null];
    const open = dayAfter(closed);
    unnamed ||= bookOn !== open;
    return [{ ...entry, date: open }, entry.date];
  };
  const openedOn = await openingDate(client, tenant);
  let added = sale.payments.filter(({ key }) => payments.includes(key));
  let standing = await standingOf(client, tenant, invoiceId);
  if (!standing && (await numberTaken(client, tenant, invoiceId, sale.number))) return 'NUMBER_IN_USE';
  if (openedOn && !standing && sale.date <= openedOn) {
    const before = sale.payments.filter(({ date }) => date <= openedOn);
    const open =
      sale.lines.reduce((sum, { net, tax }) => sum + net + tax, 0n) - before.reduce((sum, { applied }) => sum + applied, 0n);
    if (open === 0n) {
      await client.query('UPDATE sent_invoices SET unbooked_number = $3 WHERE tenant_id = $1 AND source_id = $2', [
        tenant,
        invoiceId,
        sale.number,
      ]);
      return undefined;
    }
    const wrong = pressed && (await misentered(client, tenant, sale, open));
    if (wrong) {
      throw new NotBookable('open_item_differs', `open invoice ${sale.number} has this number ${wrong}: have it corrected, then release again`, wrong);
    }
    const item = await attach(client, tenant, invoiceId, contact, sale, open);
    if (typeof item === 'string') {
      closed = laterLock(closed, openedOn);
      if (bookOn !== dayAfter(closed)) return item;
      if (before.length) throw new NotBookable('paid_before_opening', 'part of it was paid before these books start: enter what is still owing as an open invoice');
      return create(client, tenant, invoiceId, contact, { ...sale, payments: added }, maxAgeDays, dated, true);
    }
    if (pressed) pressed.matched = item.party;
    added = added.filter(({ date }) => date > openedOn);
    standing = await standingOf(client, tenant, invoiceId);
  } else if (openedOn && added.some(({ date }) => date <= openedOn)) {
    return 'BEFORE_OPENING_UNMATCHED';
  }
  if (!standing) {
    const reason = await create(client, tenant, invoiceId, contact, { ...sale, payments: added }, maxAgeDays, dated);
    return reason ?? (unnamed ? 'PERIOD_CLOSED' : undefined);
  }
  const dates = added.map(({ date }) => date);
  const books = await booksOn(client, tenant, sale.date, { currency: standing.currency, dates, maxAgeDays });
  const taxed = standing.lines.some(({ taxRow }) => taxRow !== null);
  const given = { ...books, settings: taxed ? books.settings : undefined, dueSinceIssue: standing.dueSinceIssue };
  const paid = bookPayments(standing.currency, standing.lines, standing.paid, added, given, standing.released);
  if ('reason' in paid) return paid.reason;
  const taxRows = standing.lines.map(({ taxRow }) => taxRow);
  const reason = await pay(client, tenant, standing.id, taxRows, added, paid.booked, sale.currency, books, dated);
  return reason ?? (unnamed ? 'PERIOD_CLOSED' : undefined);
}
