import { dueCode, onReturn } from './adjustment.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Money, TaxReturnItem, TaxReturnPreview } from '../../../../libs/api/src/routes.ts';
import type { Day } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import type { Refused } from '../refusal.ts';
import { books } from '../reports/reports.ts';
import { countsOn, filedReturns, periodToPreview, supplyJoins, unfiledPeriods } from './filed.ts';
import { lessened, chosenPeriod, previewReturn, type Choice, type Preview, type TakeableDue } from './return-preview.ts';
import { registration } from './settings.ts';
import { stands } from './stands.ts';
import { writeOffStands } from './written-off.ts';
import { supplyInfoNow } from './supply.ts';

export type Row = { total: number } & Record<'id' | 'posting' | 'date' | 'code' | 'net' | 'tax' | 'gross', string> &
  Record<'awaits' | 'reverses' | 'supplyInfo' | 'bankLineId' | 'description', string | null> &
  Record<'documentId' | 'documentKind' | 'number' | 'party' | 'documentDate', string | null> & { belongs?: string; bankAccountId?: string | null };

export type StoredDue = TakeableDue & Pick<Row, 'bankAccountId' | 'bankLineId' | 'description' | 'documentId' | 'documentKind' | 'number' | 'party'>;

export type Asked = { periodEnd?: Day; late?: Choice[] };

const listed = 100;

const posted = `SELECT count(*) OVER ()::int AS total, d.id, p.id AS posting, p.reverses_posting_id AS reverses,
    d.reduces_id AS awaits,
    ${countsOn}::text AS date, least(d.due_date, paid_early.day)::text AS belongs, ${dueCode('d', 't')} AS code,
    CASE WHEN k.held_on IS NULL THEN ${supplyInfoNow} ELSE 'held' END AS "supplyInfo", ${onReturn('d', 'home_net')}::text AS net, ${onReturn('d', 'home_tax')}::text AS tax,
    ${onReturn('d', 'home_gross')}::text AS gross, m.line_id AS "bankLineId", l.bank_account_id AS "bankAccountId", coalesce(v.description, j.reason, (SELECT 'Money held, used on invoice ' || h.number FROM money_held_use u
      JOIN allocations a ON a.tenant_id = u.tenant_id AND a.match_id = u.match_id
      JOIN documents h ON h.tenant_id = a.tenant_id AND h.id = a.document_id
      WHERE u.tenant_id = m.tenant_id AND u.match_id = m.id), CASE WHEN d.closing THEN (SELECT 'Credit note ' || n.number FROM credit_notes n
      WHERE n.tenant_id = d.tenant_id AND n.posting_id = coalesce(p.reverses_posting_id, p.id)) END) AS description, c.id AS "documentId", c.kind AS "documentKind",
    c.number, c.party, c.document_date::text AS "documentDate"
  FROM tax_dues d
  JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
  JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state = 'booked'
  LEFT JOIN bank_matches m ON m.tenant_id = d.tenant_id AND m.posting_id = coalesce(p.reverses_posting_id, p.id)
  LEFT JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id
  LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN journals j ON j.tenant_id = t.tenant_id AND j.posting_id = t.journal_posting_id
  LEFT JOIN documents c ON c.tenant_id = t.tenant_id AND c.id = t.document_id
  ${supplyJoins}
  WHERE d.tenant_id = $1`;

export const booked = `${posted}
    AND NOT EXISTS (SELECT FROM return_items i WHERE i.tenant_id = d.tenant_id AND i.due_id = d.id AND i.released_at IS NULL)
    AND NOT ${writeOffStands('d')}`;

const inOrder = `ORDER BY ${countsOn}, p.created_at, t.position, d.id`;

export function stored({ total, net, tax, gross, documentDate, ...row }: Row): StoredDue {
  return {
    ...row,
    documentDate: documentDate ?? undefined,
    currency: 'NZD',
    net: BigInt(net),
    tax: BigInt(tax),
    gross: BigInt(gross),
  };
}

export function returnItem(due: StoredDue): TaxReturnItem {
  const money = (amount: bigint): Money => ({ amount: String(amount), currency: due.currency });
  return {
    id: due.id,
    date: due.date,
    code: due.code,
    net: money(due.net),
    tax: money(due.tax),
    gross: money(due.gross),
    bankLineId: due.bankLineId,
    ...(due.bankAccountId && { bankAccountId: due.bankAccountId }),
    description: due.description,
    document: due.documentId ? { id: due.documentId, kind: due.documentKind!, number: due.number!, party: due.party! } : null,
  };
}

export async function duesWithin(client: PoolClient, tenant: string, from: Day, to: Day): Promise<StoredDue[]> {
  const query = `${booked} AND ${countsOn} BETWEEN $2 AND $3 ${inOrder}`;
  return (await client.query<Row>(query, [tenant, from, to])).rows.map(stored);
}

export async function duesOf(client: PoolClient, tenant: string, id: string): Promise<StoredDue[]> {
  const query = `${posted} AND EXISTS (SELECT FROM return_items i
    WHERE i.tenant_id = d.tenant_id AND i.due_id = d.id AND i.return_id = $2)`;
  return (await client.query<Row>(query, [tenant, id])).rows.map(stored);
}

async function duesBefore(client: PoolClient, tenant: string, day: Day): Promise<{ count: number; dues: StoredDue[] }> {
  const query = `${booked} AND ${countsOn} < $2 AND p.reverses_posting_id IS NULL
    AND NOT EXISTS (SELECT FROM tax_returns f
      WHERE f.tenant_id = d.tenant_id AND ${countsOn} BETWEEN f.period_start AND f.period_end AND ${stands('f')})
    AND NOT EXISTS (SELECT FROM postings r
      WHERE r.tenant_id = p.tenant_id AND r.reverses_posting_id = p.id AND r.state = 'booked')
    ${inOrder} LIMIT ${listed}`;
  const { rows } = await client.query<Row>(query, [tenant, day]);
  return { count: rows[0]?.total ?? 0, dues: rows.map(stored) };
}

async function uncodedLines(client: PoolClient, tenant: string, from: Day, to: Day): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM bank_lines l
     JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
     JOIN LATERAL (SELECT line_date FROM bank_line_versions v WHERE v.tenant_id = l.tenant_id AND v.line_id = l.id
       ORDER BY v.number DESC LIMIT 1) v ON true
     WHERE l.tenant_id = $1 AND l.removed_at IS NULL AND l.gone_at IS NULL AND l.excluded_reason IS NULL
       AND v.line_date >= greatest(b.first_date, $2::date) AND v.line_date <= $3
       AND NOT EXISTS (SELECT FROM bank_matches m
         WHERE m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL)`,
    [tenant, from, to],
  );
  return rows[0].count;
}

async function savePreview(client: PoolClient, tenant: string, registration: string, preview: Preview<StoredDue>, lateReasons: readonly string[]): Promise<string> {
  const late = preview.late.flatMap(({ items }) => items.filter(({ included }) => included));
  const ids = [...preview.current, ...late.map(({ due }) => due)].map(({ id }) => id).sort();
  const reasons = Object.fromEntries(
    late.filter(({ ground }) => lateReasons.includes(ground)).map(({ due, ground }) => [due.id, ground]),
  );
  const same = await client.query<{ id: string }>(
    `SELECT id FROM return_previews WHERE tenant_id = $1 AND registration_id = $2 AND period_end = $3
       AND due_ids = $4::uuid[] AND late_reasons = $5::jsonb AND period_start = $6 LIMIT 1`,
    [tenant, registration, preview.period.end, ids, reasons, preview.period.start],
  );
  if (same.rows[0]) return same.rows[0].id;
  const id = randomUUID();
  await client.query(
    `INSERT INTO return_previews (tenant_id, id, registration_id, period_end, due_ids, late_reasons, period_start)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [tenant, id, registration, preview.period.end, ids, reasons, preview.period.start],
  );
  return id;
}

async function workedReturn(client: PoolClient, tenant: string, { periodEnd, late: choices = [] }: Asked, now: Date) {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const zone = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
  const chosen = chosenPeriod(found, today(zone.rows[0].zone, now), periodEnd);
  if ('refused' in chosen) return chosen;
  const filed = await filedReturns(client, tenant, found);
  const period = periodToPreview(found, chosen, filed, periodEnd);
  if ('refused' in period) return period;
  const from = filed.at(0)?.start ?? period.start;
  const dues = await duesWithin(client, tenant, from < period.start ? from : period.start, period.end);
  const preview = previewReturn(found, period, dues, filed, choices);
  return 'refused' in preview ? preview : { found, preview };
}

export async function returnAsItStands(database: Database, tenant: string, periodEnd: Day, now: Date) {
  return database.withTenant(tenant, async (client) => {
    const worked = await workedReturn(client, tenant, { periodEnd }, now);
    if ('refused' in worked) return worked;
    const { found, preview } = worked;
    const unfiled = await duesBefore(client, tenant, preview.period.start);
    const uncoded = await uncodedLines(client, tenant, found.history[0].startsOn, preview.period.end);
    return { boxRules: found.country.tax.returnBoxes, preview, unfiled: unfiled.count, uncoded };
  });
}

export async function periodsNotRecorded(database: Database, tenant: string, now: Date) {
  return database.withTenant(tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found || !found.history.length) return [];
    const zone = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    return unfiledPeriods(found, await filedReturns(client, tenant, found), today(zone.rows[0].zone, now));
  });
}

export async function taxReturnPreview(
  database: Database,
  tenant: string,
  asked: Asked,
  now: Date,
): Promise<Omit<TaxReturnPreview, 'holding'> | Refused> {
  const read = await database.withTenant(tenant, async (client) => {
    const worked = await workedReturn(client, tenant, asked, now);
    if ('refused' in worked) return worked;
    const { found, preview } = worked;
    const { period } = preview;
    const unfiled = await duesBefore(client, tenant, period.start);
    const uncoded = await uncodedLines(client, tenant, found.history[0].startsOn, period.end);
    const id = await savePreview(client, tenant, found.id!, preview, found.country.tax.lateReasons);
    return { id, preview, unfiled, uncoded, lateReasons: [...found.country.tax.lateReasons] };
  });
  if ('refused' in read) return read;
  const { period, figures, current, late, unclaimed } = read.preview;
  const waiting = await books(database, tenant, period.end);
  if ('refused' in waiting) return waiting;
  const money = (amount: bigint): Money => ({ amount: String(amount), currency: figures.currency });
  return {
    id: read.id,
    late: late.map((group) => ({
      period: group.period,
      items: group.items.map(({ due, advice, ground, included }) => ({ ...returnItem(due), advice, ground, included })),
    })),
    lateReasons: read.lateReasons,
    period,
    currency: figures.currency,
    boxes: Object.fromEntries(Object.entries(figures.boxes).map(([box, amount]) => [box, money(amount)])),
    toPay: money(figures.toPay),
    rounding: money(figures.rounding),
    lines: current.map(returnItem),
    unfiled: { count: read.unfiled.count, items: read.unfiled.dues.map(returnItem) },
    unclaimed: lessened(unclaimed).map(returnItem),
    uncodedLines: read.uncoded,
    warnings: figures.warnings,
    unsettled: waiting.unsettled,
  };
}
