import type { PoolClient } from 'pg';
import type { InvoiceApprovalRefusal, InvoiceApproved, InvoiceBuyer, InvoiceDraft, InvoicePlan } from '../../../../libs/api/src/routes.ts';
import { accountsOf } from '../bank/coding.ts';
import { bookingDay, dayToName, type Late } from '../books/first-open-day.ts';
import { documentMoved } from '../books/late.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { contactById, contactFromName, contactNamed, lockContacts, sameName, tidyName } from '../invoices/contacts.ts';
import { post } from '../invoices/record.ts';
import { refused, type Refused } from '../refusal.ts';
import { invoiceBasisAtTheStart } from './tax-day.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import { record, type Actor } from '../users/events.ts';
import { foreignOn } from './approve.ts';
import type { Context } from './drafts.ts';
import { freeSequence, invoiceNumber, usualNumbering, type Numbering } from './invoice-number.ts';
import { settingsFor } from './invoice-settings.ts';
import { shown } from './invoice-drafts.ts';
import { dueAtIssue, insertDocument } from './open-items.ts';
import { bookSale, readBuyer, type SaleContext, type TypedSale } from './sales.ts';

type Accounts = Awaited<ReturnType<typeof accountsOf>>;

type Stale = { stale: 'unknown' | 'changed' };

type Asked = { id: string; revision: number; buyer?: InvoiceBuyer };

type Held = InvoiceDraft & { approved: boolean };

type Sound = { sale: TypedSale; number: string; sequence: number; registration: string | undefined; accounts: Accounts; known: string | null; keeps: InvoiceBuyer | undefined };

async function saleBooks(client: PoolClient, tenant: string) {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
  const accounts = await accountsOf(client, tenant);
  const receivable = accounts.find(({ role }) => role === 'receivable')?.id;
  const taxPending = accounts.find(({ role }) => role === 'tax_pending')?.id;
  const needsUnpaid = !(await invoiceBasisAtTheStart(client, tenant));
  if (!receivable || (needsUnpaid && !taxPending)) {
    const missing = missingRoles((role) => accounts.some((account) => account.role === role), 'receivable', ...(needsUnpaid ? ['tax_pending' as const] : []));
    return refused<InvoiceApprovalRefusal>({ ...noRole(...missing), code: 'no_chart' });
  }
  const context: SaleContext = {
    currency: books.rows[0]!.currency,
    openingDate: await openingDate(client, tenant),
    accounts,
    country: found.country,
    settingsAt: (day) => {
      if (!found.history.some(({ startsOn }) => startsOn <= day)) return undefined;
      const current = settingsOn(found, day);
      return 'refused' in current ? current : current.settings;
    },
    control: { receivable, taxPending, tax: accounts.find(({ role }) => role === 'tax')?.id },
  };
  return { context, registration: found.id, accounts };
}

async function held(client: PoolClient, tenant: string, { id, revision }: Asked, locked: '' | 'FOR UPDATE'): Promise<Held | Stale> {
  const { rows } = await client.query<Held>(
    `SELECT id, revision, customer, invoice_date::text AS date, due_date::text AS "dueDate", currency, reference, note, lines,
       money_from::text AS "moneyFrom", approved_at IS NOT NULL AS approved
     FROM invoice_drafts WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL ${locked}`,
    [tenant, id],
  );
  if (!rows.length) return { stale: 'unknown' };
  return rows[0]!.revision === revision ? shown(rows[0]!) : { stale: 'changed' };
}

async function reached(client: PoolClient, tenant: string, contact: string) {
  const { rows } = await client.query<{ has: boolean; sender: boolean }>(
    "SELECT email <> '' OR cardinality(address_lines) > 0 AS has, source_id IS NOT NULL AS sender FROM contacts WHERE tenant_id = $1 AND id = $2",
    [tenant, contact],
  );
  return rows[0]!;
}

async function keepBuyer(client: PoolClient, tenant: string, contact: string, { email, addressLines }: InvoiceBuyer, added: boolean, { by, now }: { by: Actor; now: Date }) {
  await lockContacts(client, tenant);
  const { rowCount } = await client.query(
    `UPDATE contacts SET email = $3, address_lines = $4, changed_at = greatest($5::bigint, changed_at + 1)
     WHERE tenant_id = $1 AND id = $2 AND source_id IS NULL AND email = '' AND cardinality(address_lines) = 0`,
    [tenant, contact, email, addressLines, String(BigInt(now.getTime()) * 1_000_000n)],
  );
  if (rowCount) await record(client, { tenant, at: now, by, action: added ? 'contact_added' : 'contact_changed', subject: contact });
}

async function freeNumber(client: PoolClient, tenant: string, numbering: Numbering, atOnce = 100): Promise<number> {
  const asked = Array.from({ length: atOnce }, (_, step) => invoiceNumber({ ...numbering, next: numbering.next + step }).toLowerCase());
  const { rows } = await client.query<{ number: string }>(
    `SELECT lower(number) AS number FROM documents WHERE tenant_id = $1 AND kind = 'invoice' AND lower(number) = ANY($2::text[])
     UNION SELECT lower(unbooked_number) FROM sent_invoices WHERE tenant_id = $1 AND lower(unbooked_number) = ANY($2::text[])`,
    [tenant, asked],
  );
  const free = freeSequence(numbering, new Set(rows.map(({ number }) => number)));
  return free < numbering.next + atOnce ? free : freeNumber(client, tenant, { ...numbering, next: free }, atOnce * 2);
}

async function considered(client: PoolClient, tenant: string, draft: Held, buyer: InvoiceBuyer | undefined, maxAgeDays: number): Promise<Sound | Refused> {
  const books = await saleBooks(client, tenant);
  if ('refused' in books) return books;
  const { context, registration: registered, accounts } = books;
  const known = draft.customer?.trim() ? ((await contactNamed(client, tenant, tidyName(draft.customer)))?.id ?? null) : null;
  const given = buyer && readBuyer(buyer);
  if (given && 'refused' in given) return given;
  const reach = known === null ? { has: false, sender: false } : await reached(client, tenant, known);
  const { currency: home } = context;
  const foreign = await foreignOn(client, tenant, { currency: draft.currency, date: draft.moneyFrom ?? draft.date, home, accounts, maxAgeDays });
  if (foreign && 'refused' in foreign) return foreign;
  const sale = bookSale(draft.id, draft, { ...reach, given: Boolean(given) }, { ...context, foreign });
  if ('refused' in sale) return sale;
  const { rows } = await client.query<{ next: number }>(
    'SELECT coalesce(max(sequence), 0) + $2::int AS next FROM invoice_drafts WHERE tenant_id = $1',
    [tenant, usualNumbering.next],
  );
  const { prefix } = await settingsFor(client, tenant);
  const sequence = await freeNumber(client, tenant, { prefix, next: rows[0]!.next });
  const number = invoiceNumber({ prefix, next: sequence });
  const keeps = sale.showsBuyerContact && !reach.has ? given : undefined;
  return { sale, number, sequence, registration: registered, accounts, known, keeps };
}

async function likely(client: PoolClient, tenant: string, { party, date, total, currency }: TypedSale, contact: string | null): Promise<InvoicePlan['warnings']> {
  const { rows } = await client.query<{ id: string; number: string; on: string }>(
    `SELECT d.id, d.number, d.document_date::text AS "on" FROM documents d
     WHERE d.tenant_id = $1 AND d.kind = 'invoice' AND d.removed_at IS NULL AND d.currency = $3
       AND d.document_date BETWEEN $2::date - 7 AND $2::date + 7
       AND (d.contact_id = $5 OR ${sameName('d.party')} = ${sameName('$4::text')})
       AND (SELECT sum(l.gross) FROM document_lines l WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id) = $6
     ORDER BY d.document_date, d.id LIMIT 20`,
    [tenant, date, currency, party, contact, String(total)],
  );
  return rows.map(({ id, number, on }) => ({
    code: 'likely_invoice',
    value: id,
    on,
    message: `the customer has invoice ${number} of ${on} for the same amount`,
  }));
}

export async function planInvoice(
  database: Database,
  tenant: string,
  asked: Asked,
  { maxAgeDays, lockedThrough }: { maxAgeDays: number; lockedThrough?: string },
): Promise<InvoicePlan | Refused | Stale> {
  if (!isUuid(asked.id)) return { stale: 'unknown' };
  const plan = await database.withTenant(tenant, async (client): Promise<(InvoicePlan & { taxDue: 'issued' | 'paid'; suppliedOn: string }) | Refused | Stale> => {
    await client.query('SET TRANSACTION READ ONLY');
    const draft = await held(client, tenant, asked, '');
    if ('stale' in draft) return draft;
    if (draft.approved) return { stale: 'changed' };
    const sound = await considered(client, tenant, draft, asked.buyer, maxAgeDays);
    if ('refused' in sound) return sound;
    const { sale, number, accounts, known } = sound;
    const money = (amount: bigint, currency = sale.currency) => ({ amount: String(amount), currency });
    const named = new Map(accounts.map((account) => [account.id, account]));
    const contact = known ? await contactById(client, tenant, known) : undefined;
    return {
      number,
      date: sale.date,
      dueDate: sale.dueDate,
      total: money(sale.total),
      ...(sale.inBooks && { inBooks: { total: money(sale.inBooks.total, sale.inBooks.currency), tax: money(sale.inBooks.tax, sale.inBooks.currency) } }),
      rate: sale.rate ? { quoted: sale.rate.quoted, quote: sale.rate.quote, date: sale.rate.date, source: sale.rate.source } : null,
      contact: contact ?? { id: null, name: tidyName(sale.party) },
      entry: sale.entry.lines.map(({ account, side, amount, currency }) => {
        const { code, name } = named.get(account)!;
        return { code, name, side, amount: money(amount, currency) };
      }),
      tax: sale.lines.flatMap(({ code, net, tax, gross }, index) =>
        code === null ? [] : [{ row: index + 1, code, net: money(net), tax: money(tax), gross: money(gross) }],
      ),
      warnings: await likely(client, tenant, sale, known),
      taxDue: sale.taxDue,
      suppliedOn: draft.moneyFrom ?? sale.date,
    };
  });
  if (!('number' in plan)) return plan;
  const { taxDue, suppliedOn, ...answer } = plan;
  const bookedOn = dayToName(answer.date, { lockedThrough });
  if (!bookedOn) return answer;
  const booking = { date: bookedOn, trueDate: answer.date, ...(taxDue === 'issued' && { gstDay: suppliedOn }) };
  return { ...answer, moved: await documentMoved(database, tenant, booking, true, answer.tax, taxDue) };
}

export async function approveInvoice(
  database: Database,
  send: Send | null,
  tenant: string,
  asked: Asked & Late,
  { by, now, maxAgeDays }: Context & { maxAgeDays: number },
): Promise<InvoiceApproved | Refused | Stale> {
  if (!isUuid(asked.id)) return { stale: 'unknown' };
  const approval = await database.withTenant(tenant, async (client): Promise<InvoiceApproved | Refused | Stale> => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    const draft = await held(client, tenant, asked, 'FOR UPDATE');
    if ('stale' in draft) return draft;
    const { id } = draft;
    if (draft.approved) {
      const { rows } = await client.query<{ number: string }>('SELECT number FROM documents WHERE tenant_id = $1 AND id = $2', [tenant, id]);
      return { id, number: rows[0]!.number };
    }
    const sound = await considered(client, tenant, draft, asked.buyer, maxAgeDays);
    if ('refused' in sound) return sound;
    const { sale, number, sequence, registration: registered, known, keeps } = sound;
    const booking = bookingDay(sale.date, asked);
    if ('refused' in booking) return booking;
    const contact = known ?? (await contactFromName(client, tenant, sale.party, now));
    if (keeps) await keepBuyer(client, tenant, contact, keeps, known === null, { by, now });
    await insertDocument(client, tenant, id, { ...sale, kind: 'invoice', number, contact }, { currency: sale.currency, registration: registered });
    const dated = { ...sale.entry, date: booking.date };
    const posting = await post(client, tenant, 'invoice', dated, sale.currency, booking.trueDate);
    if (!posting) throw new Error('the key of the invoice entry is taken');
    if (sale.taxDue === 'issued') await dueAtIssue(client, tenant, id, posting);
    await client.query('UPDATE invoice_drafts SET approved_at = $3, sequence = $4 WHERE tenant_id = $1 AND id = $2', [tenant, id, now, sequence]);
    await record(client, { tenant, at: now, by, action: 'invoice_approved', subject: id });
    return { id, number };
  });
  if ('id' in approval) await send?.(tenant);
  return approval;
}
