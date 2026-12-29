import type { PoolClient } from 'pg';
import type { CodedSplit, CodingChoices, LastTax } from '../../../../libs/api/src/routes.ts';
import type { TaxRules, TaxSettings } from '../countries/tax.ts';
import { creditedOn } from '../documents/credited.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { foreignCurrencies } from '../money.ts';
import type { Refused } from '../refusal.ts';
import { accountsOf, paidFromBank, payableFromBank, storedLine, taxOn } from './coding.ts';
import { asksSupplyInfo, nameable } from './parts.ts';
import { earlierCoding } from './earlier-coding.ts';
import { suggestionsFor } from './transfers.ts';
import { usualTaxesFor } from './usual-taxes.ts';

type Document = Omit<CodingChoices['documents'][number], 'outstanding'> & { outstanding: string };

const mostDocuments = 200;
const mostSearched = 1000;

type Offered = { amount: bigint; currency: string; abroad?: boolean };

async function documentsFor(
  client: PoolClient,
  tenant: string,
  { amount, currency, abroad = false }: Offered,
): Promise<CodingChoices['documents']> {
  if (!amount) return [];
  const { rows } = await client.query<Document & { currency: string }>(
    `SELECT id, kind, number, party, date, abs(outstanding)::text AS outstanding, currency FROM (
       SELECT d.id, d.kind, d.number, d.party, d.currency, d.document_date::text AS date,
         sum(l.gross) - ${creditedOn('d')} - ${paidFromBank} AS outstanding
       FROM documents d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       WHERE d.tenant_id = $1 AND d.settled_on IS NULL AND (d.currency = $2) <> $5 AND ${payableFromBank}
       GROUP BY d.tenant_id, d.id) open
     WHERE CASE kind WHEN 'invoice' THEN outstanding ELSE -outstanding END * sign($3::bigint) > 0
       AND (NOT $5 OR outstanding > 0)
     ORDER BY NOT $5 AND abs(outstanding) <> abs($3::bigint), date, party, number, id LIMIT $4`,
    [tenant, currency, String(amount), mostDocuments, abroad],
  );
  return rows.map(({ outstanding, currency, ...document }) => ({ ...document, outstanding: { amount: outstanding, currency } }));
}

async function billedFor(client: PoolClient, tenant: string, line: string, { amount, currency }: Offered, home: string): Promise<NonNullable<CodingChoices['billed']>> {
  if (!amount) return [];
  const { rows } = await client.query<{ id: string; number: string; party: string; total: string; currency: string; account: string | null; used: boolean; refunded: string | null }>(
    `WITH newest AS (
       SELECT tenant_id, id, number, party, currency, document_date FROM documents
       WHERE tenant_id = $1 AND kind = 'invoice' AND removed_at IS NULL AND source_id IS NOT NULL AND (currency = $3 OR ($3 = $7 AND $2::bigint > 0))
       ORDER BY document_date DESC, id DESC LIMIT $6),
     named AS (
       SELECT d.tenant_id, d.id, d.number, d.party, d.currency, sum(l.gross) AS total
       FROM newest d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       GROUP BY d.tenant_id, d.id, d.number, d.party, d.currency, d.document_date
       ORDER BY position(lower(d.number) in (SELECT lower(description) FROM bank_line_versions
         WHERE tenant_id = $1 AND line_id = $4 ORDER BY number DESC LIMIT 1)) = 0,
         d.currency <> $3 OR sum(l.gross) <> abs($2::bigint), d.document_date DESC, d.number DESC
       LIMIT $5)
     SELECT id, number, party, total::text AS total, currency, used IS NOT NULL AS used, coalesce(used,
       (SELECT min(code) FROM accounts WHERE tenant_id = $1 AND role = 'gateway_clearing' HAVING count(*) = 1)) AS account,
       (SELECT a.code FROM allocations r
          JOIN bank_matches m ON m.tenant_id = r.tenant_id AND m.id = r.match_id AND m.released_at IS NULL
          JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.kind = 'refund' AND p.state NOT IN ('refused', 'conflicted')
          JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id AND l.side = 'credit'
          JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id AND a.role = 'gateway_clearing'
        WHERE r.tenant_id = n.tenant_id AND r.document_id = n.id AND abs(r.amount) = -$2::bigint
          AND NOT EXISTS (SELECT FROM postings u WHERE u.tenant_id = p.tenant_id AND u.reverses_posting_id = p.id AND u.state NOT IN ('refused', 'conflicted'))
        ORDER BY p.posting_date DESC, a.code LIMIT 1) AS refunded
     FROM (SELECT d.*, (SELECT a.code FROM invoice_payments i
          JOIN posting_lines p ON p.tenant_id = i.tenant_id AND p.posting_id = i.posting_id AND p.side = 'debit'
          JOIN accounts a ON a.tenant_id = p.tenant_id AND a.id = p.account_id AND a.role = 'gateway_clearing'
        WHERE i.tenant_id = d.tenant_id AND i.document_id = d.id AND payment_not_refused(i)
        ORDER BY i.paid_on DESC, a.code LIMIT 1) AS used
       FROM named d) n`,
    [tenant, String(amount), currency, line, mostDocuments, mostSearched, home],
  );
  return rows.map(({ id, number, party, total, currency, account, used, refunded }) => ({
    id,
    number,
    party,
    total: { amount: total, currency },
    ...(account !== null && { account }),
    ...(used && { usedBefore: true as const }),
    ...(refunded !== null && { refundedFrom: refunded }),
  }));
}

async function heldAbroad(client: PoolClient, tenant: string) {
  const { rows } = await client.query<Record<'code' | 'currency', string>>(
    `SELECT a.code, c.currency
     FROM accounts a CROSS JOIN unnest($2::text[]) AS c(currency)
     WHERE a.tenant_id = $1 AND a.role = 'gateway_clearing' AND EXISTS (
       SELECT FROM money_movements m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
       WHERE m.tenant_id = a.tenant_id AND m.account_id = a.id AND m.currency = c.currency
         AND p.state NOT IN ('refused', 'conflicted'))
     ORDER BY a.code, c.currency`,
    [tenant, foreignCurrencies],
  );
  return rows;
}

export function taxCodes({ codes, labels }: TaxRules, settings: TaxSettings): CodingChoices['taxCodes'] {
  return codes(settings).map(({ code, direction, reasons, taxed }) => ({
    code,
    direction,
    label: labels[code],
    supplyInfo: asksSupplyInfo(direction, taxed),
    reasons: reasons.map((reason) => ({ code: reason, label: labels[reason] })),
  }));
}

type Last = {
  match: string;
  posting: string;
  bank: string;
  contactId: string | null;
  contactName: string | null;
  paid: boolean;
};

const taxRoles = ['tax', 'tax_pending'];

const currencyRoles = ['fx_clearing', 'fx_result', 'transfers'];

async function lastCoding(client: PoolClient, tenant: string, line: string): Promise<CodingChoices['last']> {
  const { rows } = await client.query<Last>(
    `WITH asked AS (SELECT description, amount FROM bank_line_versions
       WHERE tenant_id = $1 AND line_id = $2 ORDER BY number DESC LIMIT 1)
     SELECT m.id AS match, m.posting_id AS posting, b.account_id AS bank, c.id AS "contactId", c.name AS "contactName",
       EXISTS (SELECT FROM allocations a WHERE a.tenant_id = m.tenant_id AND a.match_id = m.id) AS paid
     FROM asked
     JOIN bank_line_versions v ON v.tenant_id = $1 AND v.description = asked.description AND (v.amount > 0) = (asked.amount > 0)
     JOIN bank_matches m ON m.tenant_id = v.tenant_id AND m.line_id = v.line_id AND m.line_version = v.number
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.state <> 'refused'
     JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
     LEFT JOIN contacts c ON c.tenant_id = m.tenant_id AND c.id = m.contact_id
     WHERE asked.description <> ''
       AND NOT EXISTS (SELECT FROM bank_matches o WHERE o.tenant_id = m.tenant_id AND o.posting_id = m.posting_id AND o.leg = 2)
     ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
    [tenant, line],
  );
  const last = rows.at(0);
  if (!last) return null;
  const contact = last.contactId === null ? null : { id: last.contactId, name: last.contactName! };
  return { ...(await codedAs(client, tenant, last)), contact };
}

async function codedAs(client: PoolClient, tenant: string, last: Pick<Last, 'match' | 'posting' | 'bank' | 'paid'>) {
  const entry = await client.query<{ code: string; role: string | null }>(
    `SELECT a.code, a.role FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE l.tenant_id = $1 AND l.posting_id = $2 AND a.id <> $3`,
    [tenant, last.posting, last.bank],
  );
  const taxed = await client.query<{ code: string; reason: string | null }>(
    'SELECT code, reason FROM tax_rows WHERE tenant_id = $1 AND match_id = $2',
    [tenant, last.match],
  );
  return proposed(entry.rows, taxed.rows, last.paid);
}

const month = 'jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?';

const dates = new RegExp(`\\b(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(/\\d{2,4})?|\\d{1,2}[ -]?(${month})([ -]?\\d{2,4})?|(${month})\\.?[ -]?(\\d{1,2}|20\\d{2})(?![/-]\\d)|\\d{1,2}/20\\d{2})\\b`, 'g');

export function shape(description: string): string {
  const words = description.normalize('NFC').toLowerCase().replace(dates, ' ').replace(/\d{3,}/g, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}/u.test(words) ? words : '';
}

const monthAlone = new RegExp(`^(${month})$`);

export function plainWords(description: string): string {
  const words = description.normalize('NFC').toLowerCase().split(/\s+/)
    .filter((word) => !/\p{N}/u.test(word))
    .map((word) => word.replace(/^\P{L}+|[^\p{L}\p{M}]+$/gu, ''))
    .filter((word) => word && !monthAlone.test(word));
  return words.filter((word) => /\p{L}.*\p{L}/u.test(word)).length >= 2 ? words.join(' ') : '';
}

export function agreed(newestTwo: Proposed[]): (Proposed & { account: string }) | undefined {
  const [newest, before] = newestTwo;
  if (!newest?.account || !before) return undefined;
  const same = newest.account === before.account && newest.tax === before.tax && newest.reason === before.reason;
  return same ? { ...newest, account: newest.account } : undefined;
}

type Alike = Pick<Last, 'match' | 'posting' | 'bank' | 'paid'> & { date: string; text: string; amount: string };

type Booked = { code: string; role: string | null; amount: string };

type Taxed = { code: string; reason: string | null; net: string; gross: string };

const size = (value: string) => (value.startsWith('-') ? BigInt(value.slice(1)) : BigInt(value));

export function splitInTwo(total: string, entry: Booked[], rows: Taxed[], paid = false): CodedSplit['parts'] | undefined {
  if (paid || entry.some(({ role }) => currencyRoles.includes(role ?? ''))) return undefined;
  const own = entry.filter(({ role }) => !taxRoles.includes(role ?? ''));
  if (own.length !== 2 || (rows.length !== 0 && rows.length !== 2)) return undefined;
  if (rows.some((row, index) => size(row.net) !== BigInt(own[index]!.amount))) return undefined;
  const amounts = own.map(({ amount }, index) => (rows[index] ? size(rows[index].gross) : BigInt(amount)));
  if (amounts[0]! + amounts[1]! !== size(total)) return undefined;
  return own.map(({ code }, index) => {
    const row = rows[index];
    return { account: code, amount: String(amounts[index]), ...(row && { tax: row.code, ...(row.reason === null ? {} : { reason: row.reason }) }) };
  });
}

async function splitAs(client: PoolClient, tenant: string, earlier: Alike): Promise<CodedSplit | undefined> {
  const entry = await client.query<Booked>(
    `SELECT a.code, a.role, l.amount FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE l.tenant_id = $1 AND l.posting_id = $2 AND a.id <> $3 ORDER BY l.position`,
    [tenant, earlier.posting, earlier.bank],
  );
  const taxed = await client.query<Taxed>(
    'SELECT code, reason, net, gross FROM tax_rows WHERE tenant_id = $1 AND match_id = $2 ORDER BY position',
    [tenant, earlier.match],
  );
  const parts = splitInTwo(earlier.amount, entry.rows, taxed.rows, earlier.paid);
  return parts && { date: earlier.date, text: earlier.text, parts };
}

const longestWord = (words: string) => words.split(' ').reduce((longest, word) => (word.length > longest.length ? word : longest), '');

async function codedBefore(client: PoolClient, tenant: string, line: string): Promise<Pick<CodingChoices, 'again' | 'alike' | 'split'>> {
  const asked = await client.query<{ description: string; bank: string; incoming: boolean }>(
    `SELECT description, bank_account_id AS bank, amount > 0 AS incoming FROM bank_line_versions
     WHERE tenant_id = $1 AND line_id = $2 ORDER BY number DESC LIMIT 1`,
    [tenant, line],
  );
  const own = asked.rows.at(0);
  if (!own) return {};
  const searched = new Map<string, Alike[]>();
  const search = async (word: string) => {
    const known = searched.get(word);
    if (known) return known;
    const { rows } = await client.query<Alike>(
      `SELECT m.id AS match, m.posting_id AS posting, b.account_id AS bank, v.line_date::text AS date, v.description AS text, v.amount,
         EXISTS (SELECT FROM allocations a WHERE a.tenant_id = m.tenant_id AND a.match_id = m.id) AS paid
       FROM bank_line_versions v
       JOIN bank_matches m ON m.tenant_id = v.tenant_id AND m.line_id = v.line_id AND m.line_version = v.number AND m.released_at IS NULL
       JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.state <> 'refused'
       JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
       WHERE v.tenant_id = $1 AND v.bank_account_id = $2 AND (v.amount > 0) = $3 AND position($4 in lower(normalize(v.description))) > 0
         AND NOT EXISTS (SELECT FROM bank_matches o WHERE o.tenant_id = m.tenant_id AND o.posting_id = m.posting_id AND o.leg = 2)
       ORDER BY m.created_at DESC, m.id DESC LIMIT 500`,
      [tenant, own.bank, own.incoming, word],
    );
    searched.set(word, rows);
    return rows;
  };
  const reading = async (read: (description: string) => string) => {
    const wanted = read(own.description);
    return wanted ? (await search(longestWord(wanted))).filter(({ text }) => read(text) === wanted) : [];
  };
  const same = (await reading(shape)).slice(0, 2);
  const coded = [];
  for (const each of same) coded.push(await codedAs(client, tenant, each));
  const both = agreed(coded);
  if (both) return { again: { ...both, date: same[0]!.date, text: same[0]!.text } };
  const [latest] = await reading(plainWords);
  const used = latest && (await codedAs(client, tenant, latest));
  if (used?.account) return { alike: { ...used, account: used.account, date: latest.date, text: latest.text } };
  const split = latest && (await splitAs(client, tenant, latest));
  return split ? { split } : {};
}

type Proposed = { account?: string; tax?: string; reason?: string };

export function proposed(entry: { code: string; role: string | null }[], rows: { code: string; reason: string | null }[], paid = false): Proposed {
  if (paid) return {};
  const chosen = entry.filter(({ role }) => !currencyRoles.includes(role ?? ''));
  const own = chosen.filter(({ role }) => !taxRoles.includes(role ?? ''));
  const accounts = new Set((own.length ? own : chosen).map(({ code }) => code));
  const [account] = accounts.size === 1 ? accounts : [];
  const [row] = rows.length === 1 ? rows : [];
  return {
    ...(account === undefined ? {} : { account }),
    ...(row && { tax: row.code, ...(row.reason === null ? {} : { reason: row.reason }) }),
  };
}

type Side = { match: string; account: string; tax: string; reason: string | null; date: string; text: string };

export function taxByAccount(newestFirst: Side[]): Map<string, LastTax> {
  const last = new Map<string, LastTax>();
  for (const sides of Map.groupBy(newestFirst, ({ match }) => match).values()) {
    const { account, tax, reason, date, text } = sides[0]!;
    if (last.has(account) || sides.some((side) => side.account !== account)) continue;
    last.set(account, { tax, date, text, ...(reason === null ? {} : { reason }) });
  }
  return last;
}

async function lastTaxes(client: PoolClient, tenant: string, line: string): Promise<Map<string, LastTax>> {
  const { rows } = await client.query<Side>(
    `WITH recent AS (
       SELECT m.id, m.posting_id, m.line_id, m.line_version, m.created_at, t.code, t.reason
       FROM bank_matches m
       JOIN tax_rows t ON t.tenant_id = m.tenant_id AND t.match_id = m.id
       JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.state <> 'refused'
       WHERE m.tenant_id = $1 AND m.released_at IS NULL AND m.line_id IS NOT NULL
         AND NOT EXISTS (SELECT FROM tax_rows o WHERE o.tenant_id = t.tenant_id AND o.match_id = t.match_id AND o.id <> t.id)
         AND NOT EXISTS (SELECT FROM allocations a WHERE a.tenant_id = m.tenant_id AND a.match_id = m.id)
       ORDER BY m.created_at DESC, m.id DESC LIMIT 500)
     SELECT r.id AS match, a.code AS account, r.code AS tax, r.reason, v.line_date::text AS date, v.description AS text
     FROM recent r
     JOIN bank_line_versions v ON v.tenant_id = $1 AND v.line_id = r.line_id AND v.number = r.line_version
     JOIN (SELECT amount FROM bank_line_versions WHERE tenant_id = $1 AND line_id = $3 ORDER BY number DESC LIMIT 1) asked
       ON (v.amount > 0) = (asked.amount > 0)
     JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
     JOIN posting_lines l ON l.tenant_id = v.tenant_id AND l.posting_id = r.posting_id AND l.account_id <> b.account_id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE coalesce(a.role, '') <> ALL($2)
     ORDER BY r.created_at DESC, r.id DESC`,
    [tenant, [...taxRoles, ...currencyRoles], line],
  );
  return taxByAccount(rows);
}

export async function codingChoices(database: Database, tenant: string, id: string): Promise<CodingChoices | Refused | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const line = await storedLine(client, tenant, id);
    if (!line) return undefined;
    const tax = await taxOn(client, tenant, line.date);
    if ('refused' in tax) return tax;
    const accounts = (await accountsOf(client, tenant)).filter(nameable);
    const offered = { amount: BigInt(line.amount), currency: line.currency };
    const foreignDocuments = line.currency === line.home ? await documentsFor(client, tenant, { ...offered, abroad: true }) : [];
    const last = tax.settings ? await lastTaxes(client, tenant, id) : new Map<string, LastTax>();
    const usual = tax.settings ? await usualTaxesFor(client, tenant, tax.country, offered.amount > 0n) : undefined;
    const held = line.currency === line.home && offered.amount > 0n ? await heldAbroad(client, tenant) : [];
    const holds = (code: string) => held.filter((each) => each.code === code).map(({ currency }) => currency);
    const billed = await billedFor(client, tenant, id, offered, line.home);
    const before = await codedBefore(client, tenant, id);
    const transfers = await suggestionsFor(client, tenant, { id, ...line });
    const earlier = await earlierCoding(client, tenant, id);
    return {
      registered: tax.settings !== undefined,
      taxCodes: tax.settings ? taxCodes(tax.country.tax, tax.settings) : [],
      accounts: accounts.map(({ code, name, type, role }) => {
        const used = last.get(code);
        const proposed = usual?.get(code);
        return { code, name, type, role, ...(used && { last: used }), ...(proposed && { usual: proposed }), ...(holds(code).length ? { holds: holds(code) } : {}) };
      }),
      documents: await documentsFor(client, tenant, offered),
      ...(foreignDocuments.length ? { foreignDocuments } : {}),
      ...(billed.length ? { billed } : {}),
      ...before,
      ...(earlier && { earlier }),
      ...(transfers && { transfers }),
      last: await lastCoding(client, tenant, id),
    };
  });
}
