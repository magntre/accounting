import type { PoolClient } from 'pg';
import type { Money, TaxReturn, TaxReturnRecord } from '../../../../libs/api/src/routes.ts';
import type { Day } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { countedOn, counts, supplyJoins } from './filed.ts';
import { returnItem, stored, type Row } from './returns.ts';
import { stands } from './stands.ts';
import { periodHolding } from './return-preview.ts';
import { registration, type Registration } from './settings.ts';
import { dueCode, onReturn } from './adjustment.ts';

export type RecordRow = Omit<TaxReturnRecord, 'period' | 'boxes' | 'was'> &
  { start: Day; end: Day; boxes: Record<string, string> | null; was?: TaxReturnRecord['was'] | null };

export type EntryRow = Row & { lateStart: Day | null; lateEnd: Day | null; reason: string | null; reasonBy?: string | null };

export type ReadRow = EntryRow & { claimedFor: Day | null };

const elsewhere = (r: string) => `EXISTS (SELECT FROM tax_returns x WHERE x.tenant_id = ${r}.tenant_id
  AND x.registration_id = ${r}.registration_id AND x.period_end = ${r}.period_end AND x.state = 'external')`;

export const recordColumns = `r.id, r.period_start::text AS start, r.period_end::text AS "end", r.version,
  CASE WHEN w.return_id IS NOT NULL THEN 'withdrawn' ELSE coalesce(x.outcome, r.state) END AS state, r.boxes, r.filed_on::text AS "filedOn",
  r.requested_on::text AS "requestedOn",
  r.state = 'requested' AND ${elsewhere('r')} AS "changeOnly", x.decided_on::text AS "decidedOn", r.reference, r.note, w.was`;

export const recordedReturns = `tax_returns r
  LEFT JOIN return_decisions x ON x.tenant_id = r.tenant_id AND x.return_id = r.id
  LEFT JOIN return_withdrawals w ON w.tenant_id = r.tenant_id AND w.return_id = r.id`;

export function asRecord({ start, end, boxes, was, ...row }: RecordRow): TaxReturnRecord {
  const money = ([box, amount]: [string, string]): [string, Money] => [box, { amount, currency: 'NZD' }];
  return { ...row, ...(was && { was }), period: { start, end }, boxes: boxes && Object.fromEntries(Object.entries(boxes).map(money)) };
}

export function underTheirPeriods(found: Registration | Refused | undefined, rows: readonly ReadRow[]): EntryRow[] {
  return rows.map(({ claimedFor, ...row }) => {
    if (!claimedFor || row.lateStart) return row;
    if (!found || 'refused' in found) throw new Error(`no registration to place entry ${row.id}`);
    const registered = found.history[0].startsOn;
    const period = periodHolding(found, claimedFor > registered ? claimedFor : registered);
    if ('refused' in period) throw new Error(`no period to place entry ${row.id}`);
    return { ...row, lateStart: period.start, lateEnd: period.end };
  });
}

export function asReturn(header: RecordRow, entries: readonly EntryRow[]): TaxReturn {
  const lines: TaxReturn['lines'] = [];
  const late: TaxReturn['late'] = [];
  for (const group of Map.groupBy(entries, ({ lateStart }) => lateStart).values()) {
    const items = group.map(({ lateStart, lateEnd, reason, reasonBy, ...row }) => ({ ...returnItem(stored(row)), reason, ...(reasonBy && { reasonBy }) }));
    const [{ lateStart, lateEnd }] = group;
    if (lateStart) late.push({ period: { start: lateStart, end: lateEnd! }, items });
    else lines.push(...items.map(({ reason, reasonBy, ...item }) => item));
  }
  return { ...asRecord(header), lines, late: late.sort((a, b) => a.period.end.localeCompare(b.period.end)) };
}

const claimedFor = `CASE WHEN ${countedOn} >= f.period_start THEN i.claimed_for END`;

const entries = `SELECT 0 AS total, d.id, d.posting_id AS posting, p.reverses_posting_id AS reverses,
    ${countedOn}::text AS date, ${dueCode('d', 't')} AS code, NULL AS "supplyInfo", ${onReturn('d', 'home_net')}::text AS net, ${onReturn('d', 'home_tax')}::text AS tax,
    ${onReturn('d', 'home_gross')}::text AS gross, m.line_id AS "bankLineId", l.bank_account_id AS "bankAccountId", coalesce(v.description, j.reason, (SELECT 'Money held, used on invoice ' || h.number FROM money_held_use u
      JOIN allocations a ON a.tenant_id = u.tenant_id AND a.match_id = u.match_id
      JOIN documents h ON h.tenant_id = a.tenant_id AND h.id = a.document_id
      WHERE u.tenant_id = m.tenant_id AND u.match_id = m.id)) AS description, c.id AS "documentId", c.kind AS "documentKind",
    c.number, c.party, c.document_date::text AS "documentDate", e.period_start::text AS "lateStart",
    e.period_end::text AS "lateEnd", i.late_reason AS reason, coalesce(u.name, ev.operator) AS "reasonBy",
    (${claimedFor})::text AS "claimedFor"
  FROM tax_returns o
  JOIN tax_returns f ON f.tenant_id = o.tenant_id AND f.registration_id = o.registration_id
    AND f.period_end = o.period_end AND f.version <= o.version AND (f.id = o.id OR (${counts('f')} AND NOT ${elsewhere('o')}))
  JOIN return_items i ON i.tenant_id = f.tenant_id AND i.return_id = f.id
  JOIN tax_dues d ON d.tenant_id = i.tenant_id AND d.id = i.due_id
  JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
  JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id
  LEFT JOIN bank_matches m ON m.tenant_id = d.tenant_id AND m.posting_id = coalesce(p.reverses_posting_id, p.id)
  LEFT JOIN bank_lines l ON l.tenant_id = m.tenant_id AND l.id = m.line_id
  LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN journals j ON j.tenant_id = t.tenant_id AND j.posting_id = t.journal_posting_id
  LEFT JOIN documents c ON c.tenant_id = t.tenant_id AND c.id = t.document_id
  ${supplyJoins}
  LEFT JOIN LATERAL (SELECT e.period_start, e.period_end FROM tax_returns e
    WHERE e.tenant_id = f.tenant_id AND e.registration_id = f.registration_id
      AND coalesce(${claimedFor}, ${countedOn}) < f.period_start
      AND coalesce(${claimedFor}, ${countedOn}) BETWEEN e.period_start AND e.period_end
    ORDER BY NOT ${stands('e')}, e.period_start LIMIT 1) e ON true
  LEFT JOIN events ev ON ev.tenant_id = f.tenant_id AND ev.subject = f.id AND ev.action = 'tax_filed'
    AND ev.reason IS NULL AND i.late_reason IS NOT NULL
  LEFT JOIN users u ON u.tenant_id = ev.tenant_id AND u.id = ev.user_id
  WHERE o.tenant_id = $1 AND o.id = $2
  ORDER BY ${countedOn}, p.created_at, t.position, d.id`;

export async function returnOn(client: PoolClient, tenant: string, id: string): Promise<TaxReturn | undefined> {
  const header = await client.query<RecordRow>(
    `SELECT ${recordColumns} FROM ${recordedReturns} WHERE r.tenant_id = $1 AND r.id = $2`,
    [tenant, id],
  );
  if (!header.rows[0]) return undefined;
  const { rows } = await client.query<ReadRow>(entries, [tenant, id]);
  const found = rows.some(({ claimedFor, lateStart }) => claimedFor && !lateStart) ? await registration(client, tenant) : undefined;
  return asReturn(header.rows[0], underTheirPeriods(found, rows));
}

export function taxReturn(database: Database, tenant: string, id: string): Promise<TaxReturn | undefined> {
  return database.withTenant(tenant, (client) => returnOn(client, tenant, id));
}
