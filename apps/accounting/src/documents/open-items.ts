import type { OpeningItemRemoved } from '../../../../libs/api/src/routes.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockPostings, type BookedOpening } from '../books/opening-balances.ts';
import type { Read } from '../books/own-columns.ts';
import { readCsv } from '../csv.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import type { Stored } from '../fx/guard.ts';
import type { Amounts } from '../invoices/booking.ts';
import { contactFromName, unnamed } from '../invoices/contacts.ts';
import { refused, type Refused } from '../refusal.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import { record, type Actor } from '../users/events.ts';
import { creditedOn, creditsOf } from './credited.ts';
import { atTheStart } from './opening-gst.ts';
import { typedInvoice, suppliedOn } from './unheld.ts';
import { judgeItems, openingTotals, openItemsFile, totalsOf, type Account, type Item, type Summed, type Totals } from './items.ts';
import { invoiceBasisAtTheStart } from './tax-day.ts';
import { inCurrency, itemRows, type ItemsMapping } from './own-items.ts';
import { latestSupply, supplyInfoNow } from '../tax/supply.ts';
import { dealtWith } from '../menu/dealt.ts';

export type Planned = {
  currency: string;
  registration?: string;
  added: Item[];
  known: number;
  contacts: number;
  totals: Totals;
  opening: Totals;
  unused?: string[];
  left?: number[];
};
export type By = { by: Actor; now: Date };
export type Listed = { id: string; kind: string; number: string; party: string; date: string; dueDate: string | null; gross: string; credited: string; paid: string; unbooked: string; currency: string };

const contentOf = (date: string, lines: (string | null)[][]) =>
  JSON.stringify([date, lines.map((line) => JSON.stringify(line)).sort()]);

async function openingOf(client: PoolClient, tenant: string, home: string): Promise<{ date: string; balances: Totals } | undefined> {
  const { rows } = await client.query<Omit<BookedOpening, 'amount'> & { date: string; amount: string }>(
    `SELECT p.posting_date::text AS date, p.id AS entry, a.id AS account, a.role, l.side, l.amount::text AS amount, l.currency
     FROM postings p
     JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE p.tenant_id = $1 AND p.kind = 'opening' AND p.state <> 'refused' AND NOT EXISTS (
       SELECT FROM postings r WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')
     ORDER BY p.id, l.position`,
    [tenant],
  );
  if (!rows.length) return undefined;
  const lines = rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
  return { date: rows[0].date, balances: openingTotals(lines, home) };
}

type StoredContent = { id: string; content: string; dueDate: string | null };

async function storedContent(client: PoolClient, tenant: string, { kind, number, party }: Item, home: string): Promise<StoredContent | undefined> {
  const { rows } = await client.query<{ id: string; date: string; dueDate: string | null; fields: (string | null)[] }>(
    `SELECT d.id, d.document_date::text AS date, d.due_date::text AS "dueDate",
       ARRAY[l.account_id::text, t.code, l.tax::text, l.gross::text, d.currency,
         CASE WHEN d.currency <> $5 THEN l.home_gross::text END] AS fields
     FROM documents d
     JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     LEFT JOIN tax_rows t ON t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
     WHERE d.tenant_id = $1 AND d.kind = $2 AND d.party = $3 AND d.number = $4 AND d.removed_at IS NULL`,
    [tenant, kind, party, number, home],
  );
  if (!rows.length) return undefined;
  return { id: rows[0].id, content: contentOf(rows[0].date, rows.map(({ fields }) => fields)), dueDate: rows[0].dueDate };
}

export const keptBy = `CASE
  WHEN d.source_id IS NOT NULL THEN 'sent'
  WHEN EXISTS (SELECT FROM allocations a
    JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
    WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id) THEN 'paid'
  WHEN EXISTS (SELECT FROM bill_drafts b WHERE b.tenant_id = d.tenant_id AND b.id = d.id AND b.approved_at IS NOT NULL) OR ${typedInvoice('d')} THEN 'booked'
  WHEN EXISTS (SELECT FROM (${creditsOf}) c WHERE c.tenant_id = d.tenant_id AND c.document_id = d.id) THEN 'credited'
END`;

export type OpenItem = Pick<Item, 'number' | 'party' | 'date'> & {
  id: string;
  kind: Item['kind'];
  gross: string;
  currency: string;
  kept: 'paid' | 'credited' | 'sent' | null;
};

export type OpenList = { currency: string; items: OpenItem[]; compared?: { totals: Totals; opening: Totals } };

export async function openList(database: Database, tenant: string): Promise<OpenList | Refused> {
  return database.withTenant(tenant, async (client) => {
    const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
    const book = books.rows[0];
    if (!book) return refused({ code: 'no_books', message: 'set up the books first' });
    const { currency } = book;
    const opening = await openingOf(client, tenant, currency);
    const { rows } = await client.query<OpenItem>(
      `SELECT d.id, d.kind, d.number, d.party, d.document_date::text AS date, sum(l.gross)::text AS gross, d.currency,
         ${keptBy} AS kept
       FROM documents d
       JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       WHERE d.tenant_id = $1 AND d.kind IN ('invoice', 'bill') AND d.removed_at IS NULL AND ${atTheStart}
         AND (d.source_id IS NULL OR d.document_date <= $2)
       GROUP BY d.tenant_id, d.id ORDER BY d.kind DESC, d.document_date, d.party, d.number`,
      [tenant, opening?.date ?? null],
    );
    if (!opening) return { currency, items: rows };
    const totals = await notReturned(client, tenant, totalsOf(await savedAtTheStart(client, tenant, opening.date, currency)));
    return { currency, items: rows, compared: { totals, opening: opening.balances } };
  });
}

async function notReturned(client: PoolClient, tenant: string, totals: Totals): Promise<Totals> {
  return (await invoiceBasisAtTheStart(client, tenant)) ? { ...totals, taxPending: 0n } : totals;
}

export async function itemTotals(client: PoolClient, tenant: string, date: string, home: string): Promise<Totals | undefined> {
  const saved = await savedAtTheStart(client, tenant, date, home);
  return saved.length ? notReturned(client, tenant, totalsOf(saved)) : undefined;
}

async function savedAtTheStart(client: PoolClient, tenant: string, date: string, home: string): Promise<Summed[]> {
  const { rows } = await client.query<{ kind: Item['kind']; currency: string; gross: string; tax: string; homeGross: string; homeTax: string }>(
    `SELECT d.kind, d.currency, sum(l.gross)::text AS gross, sum(l.tax)::text AS tax,
       sum(coalesce(l.home_gross, l.gross))::text AS "homeGross", sum(coalesce(l.home_tax, l.tax))::text AS "homeTax"
     FROM documents d
     JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     WHERE d.tenant_id = $1 AND d.kind IN ('invoice', 'bill') AND d.document_date <= $2 AND d.removed_at IS NULL AND ${atTheStart}
     GROUP BY d.kind, d.currency`,
    [tenant, date],
  );
  return rows.map(({ kind, currency, gross, tax, homeGross, homeTax }) => {
    const atHome = { net: BigInt(homeGross) - BigInt(homeTax), tax: BigInt(homeTax), gross: BigInt(homeGross) };
    const line = { gross: BigInt(gross), tax: BigInt(tax) };
    return currency === home ? { kind, lines: [line] } : { kind, currency, lines: [{ ...line, home: atHome }] };
  });
}

async function plan(client: PoolClient, tenant: string, file: Read, own: boolean): Promise<Planned | Refused> {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [
    tenant,
  ]);
  const { currency } = books.rows[0];
  const opening = await openingOf(client, tenant, currency);
  if (!opening) return refused({ code: 'no_opening', message: 'open items come after the opening balances' });
  const accounts = await client.query<Account>(
    `SELECT a.id, a.code, a.role,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
       a.stopped_at IS NOT NULL AS stopped
     FROM accounts a WHERE a.tenant_id = $1`,
    [tenant],
  );
  const items = judgeItems(own ? inCurrency(file.rows, currency) : file.rows, {
    currency,
    openingDate: opening.date,
    accounts: accounts.rows,
    country: found.country,
    settingsAt: (day) => {
      if (!found.history.some(({ startsOn }) => startsOn <= day)) return undefined;
      const current = settingsOn(found, day);
      return 'refused' in current ? current : current.settings;
    },
  });
  if ('refused' in items) return items;
  const added: Item[] = [];
  for (const item of items) {
    const stored = await storedContent(client, tenant, item, currency);
    const given = contentOf(
      item.date,
      item.lines.map(({ account, code, tax, gross, home }) => [
        ...[account, code, String(tax), String(gross), item.currency ?? currency],
        home ? String(home.gross) : null,
      ]),
    );
    if (stored === undefined) added.push(item);
    else if (stored.content !== given || (item.dueDate && item.dueDate !== stored.dueDate)) {
      const message = `this ${item.kind} is stored with other content: see open-items list, then open-items remove`;
      return refused({ code: 'item_exists', row: item.row, value: stored.id, message });
    }
  }
  const known = items.length - added.length;
  const { unused, left } = file;
  const contacts = await unnamed(client, tenant, added.map(({ party }) => party));
  const totals = await notReturned(client, tenant, totalsOf([...(await savedAtTheStart(client, tenant, opening.date, currency)), ...added]));
  return { currency, registration: found.id, added, known, contacts, totals, opening: opening.balances, unused, left };
}

const fileOf = (bytes: Uint8Array, mapping?: ItemsMapping): Read | Refused =>
  mapping ? itemRows(bytes, mapping) : readCsv(bytes, openItemsFile);

export async function planItems(database: Database, tenant: string, bytes: Uint8Array, mapping?: ItemsMapping): Promise<Planned | Refused> {
  const file = fileOf(bytes, mapping);
  if ('refused' in file) return file;
  return database.withTenant(tenant, (client) => plan(client, tenant, file, !!mapping));
}

type Written = Pick<Item, 'number' | 'party' | 'date' | 'dueDate'> & {
  kind: string;
  contact: string;
  currency?: string;
  rate?: Stored;
  lines: (Item['lines'][number] & { description?: string | null; reason?: string; home?: Amounts })[];
};

export async function insertDocument(
  client: PoolClient,
  tenant: string,
  id: string,
  item: Written,
  books: { currency: string; registration?: string },
): Promise<void> {
  const { registration } = books;
  const currency = item.currency ?? books.currency;
  const rate = item.rate
    ? [item.rate.quoted, item.rate.quote, item.rate.date, item.rate.source]
    : [null, null, null, null];
  await client.query(
    `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, due_date, contact_id,
       rate_quoted, rate_quote, rate_date, rate_source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [tenant, id, item.kind, item.number, item.party, item.date, currency, item.dueDate, item.contact, ...rate],
  );
  for (const [index, { account, code, direction, reason, net, tax, gross, supplyInfo, description, home }] of item.lines.entries()) {
    const position = index + 1;
    const amounts = [net, tax, gross].map(String);
    const homeAmounts = home ? [home.net, home.tax, home.gross].map(String) : undefined;
    await client.query(
      `INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, description,
         home_net, home_tax, home_gross)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [tenant, id, position, account, ...amounts, description ?? null, ...(homeAmounts ?? [null, null, null])],
    );
    if (code === null) continue;
    await client.query(
      `INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code, reason,
         supply_info, currency, net, tax, gross, home_net, home_tax, home_gross, rate_quoted, rate_quote, rate_date, rate_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
      [
        ...[tenant, randomUUID(), id, registration, position, direction, code, reason ?? null, supplyInfo, currency],
        ...[...amounts, ...(homeAmounts ?? amounts), ...rate],
      ],
    );
  }
}

export async function dueAtIssue(client: PoolClient, tenant: string, id: string, posting: string): Promise<void> {
  await client.query(
    `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
     SELECT t.tenant_id, gen_random_uuid(), t.id, $3,
       ${suppliedOn('d')}, t.net, t.tax, t.gross, t.home_net, t.home_tax, t.home_gross
     FROM tax_rows t JOIN documents d ON d.tenant_id = t.tenant_id AND d.id = t.document_id
     WHERE t.tenant_id = $1 AND t.document_id = $2`,
    [tenant, id, posting],
  );
}

export async function saveItems(database: Database, tenant: string, bytes: Uint8Array, { by, now, mapping }: By & { mapping?: ItemsMapping }): Promise<Planned | Refused> {
  const file = fileOf(bytes, mapping);
  if ('refused' in file) return file;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const planned = await plan(client, tenant, file, !!mapping);
    if ('refused' in planned || !planned.added.length) return planned;
    for (const item of planned.added) {
      const contact = await contactFromName(client, tenant, item.party, now);
      await insertDocument(client, tenant, randomUUID(), { ...item, contact }, planned);
    }
    await record(client, { tenant, at: now, by, action: 'items_imported' });
    return planned;
  });
}

export async function listItems(database: Database, tenant: string): Promise<Listed[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Listed>(
      `SELECT d.id, d.kind, d.number, d.party, d.document_date::text AS date,
         coalesce(i.due_date, d.due_date)::text AS "dueDate", sum(l.gross)::text AS gross, ${creditedOn('d')}::text AS credited, d.currency,
         s.paid::text, s.unbooked::text
       FROM documents d
       CROSS JOIN LATERAL (
         SELECT coalesce(sum(x.amount) FILTER (WHERE p.state NOT IN ('refused', 'conflicted')), 0) AS paid,
           coalesce(sum(x.amount) FILTER (WHERE p.state IN ('refused', 'conflicted')), 0) AS unbooked
         FROM (
           SELECT a.amount, m.posting_id FROM allocations a
           JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
           WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id
           UNION ALL SELECT i.amount, i.posting_id FROM invoice_payments i
           WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND NOT ${dealtWith('i')}
         ) x JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = x.posting_id
       ) s
       JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       LEFT JOIN sent_invoices i ON i.tenant_id = d.tenant_id AND i.source_id = d.source_id
       WHERE d.tenant_id = $1 AND d.removed_at IS NULL
       GROUP BY d.tenant_id, d.id, i.due_date, s.paid, s.unbooked ORDER BY d.document_date, d.kind, d.party, d.number`,
      [tenant],
    );
    return rows;
  });
}

const keptWhy = {
  sent: 'the billing system sent this invoice, so it cannot be removed here',
  paid: 'a bank line pays this open item: see bank undo first',
  booked: 'this is an approved bill, not an open item: its booking stands',
  credited: 'a credit note is on this open item, so it stays',
};

async function valuesOf(client: PoolClient, tenant: string, id: string): Promise<OpeningItemRemoved> {
  type Row = Omit<OpeningItemRemoved, 'lines'> & {
    currency: string;
    home: string;
    account: string;
    code: string | null;
    gross: string;
    tax: string;
    supplyInfo: OpeningItemRemoved['lines'][number]['supplyInfo'];
    worth: string;
  };
  const { rows } = await client.query<Row>(
    `SELECT d.kind, d.number, d.party, d.document_date::text AS date, d.due_date::text AS "dueDate", d.currency, b.home_currency AS home,
       a.code AS account, t.code, l.gross::text, l.tax::text, ${supplyInfoNow} AS "supplyInfo", l.home_gross::text AS worth
     FROM documents d
     JOIN books b ON b.tenant_id = d.tenant_id
     JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     LEFT JOIN tax_rows t ON t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
     ${latestSupply('t')}
     WHERE d.tenant_id = $1 AND d.id = $2 ORDER BY l.position`,
    [tenant, id],
  );
  const { kind, number, party, date, dueDate, currency, home } = rows[0]!;
  const lines = rows.map(({ account, code, gross, tax, supplyInfo, worth }) => ({
    account,
    code,
    supplyInfo,
    gross: { amount: gross, currency },
    tax: { amount: tax, currency },
    worth: currency === home ? null : { amount: worth, currency: home },
  }));
  return { kind, number, party, date, dueDate, lines };
}

export async function removeItem(database: Database, tenant: string, id: string, { by, now }: By): Promise<OpeningItemRemoved | Refused> {
  const unknown = refused({ code: 'no_item', message: 'there is no open item with this id, or it is removed already' });
  if (!isUuid(id)) return unknown;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const held = await client.query<{ kept: keyof typeof keptWhy | null }>(
      `SELECT ${keptBy} AS kept FROM documents d WHERE d.tenant_id = $1 AND d.id = $2`,
      [tenant, id],
    );
    const kept = held.rows[0]?.kept;
    if (kept) return refused({ code: `item_${kept}`, message: keptWhy[kept] });
    const { rowCount } = await client.query(
      'UPDATE documents SET removed_at = $3 WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL AND source_id IS NULL',
      [tenant, id, now],
    );
    if (!rowCount) return unknown;
    await record(client, { tenant, at: now, by, action: 'item_removed', subject: id });
    return valuesOf(client, tenant, id);
  });
}
