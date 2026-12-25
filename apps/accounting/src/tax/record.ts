import type { Money, TaxReturn, TaxReturnRecord } from '../../../../libs/api/src/routes.ts';
import type { Day } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { countedOn } from './filed.ts';
import { returnItem, stored, type Row } from './returns.ts';

export type RecordRow = Omit<TaxReturnRecord, 'period' | 'boxes'> &
  { start: Day; end: Day; boxes: Record<string, string> | null };

export type EntryRow = Row & { lateStart: Day | null; lateEnd: Day | null; reason: string | null };

export const recordColumns = `id, period_start::text AS start, period_end::text AS "end", state, boxes,
  filed_on::text AS "filedOn", reference, note`;

export function asRecord({ start, end, boxes, ...row }: RecordRow): TaxReturnRecord {
  const money = ([box, amount]: [string, string]): [string, Money] => [box, { amount, currency: 'NZD' }];
  return { ...row, period: { start, end }, boxes: boxes && Object.fromEntries(Object.entries(boxes).map(money)) };
}

export function asReturn(header: RecordRow, entries: readonly EntryRow[]): TaxReturn {
  const lines: TaxReturn['lines'] = [];
  const late: TaxReturn['late'] = [];
  for (const group of Map.groupBy(entries, ({ lateStart }) => lateStart).values()) {
    const items = group.map(({ lateStart, lateEnd, reason, ...row }) => ({ ...returnItem(stored(row)), reason }));
    const [{ lateStart, lateEnd }] = group;
    if (lateStart) late.push({ period: { start: lateStart, end: lateEnd! }, items });
    else lines.push(...items.map(({ reason, ...item }) => item));
  }
  return { ...asRecord(header), lines, late };
}

const entries = `SELECT 0 AS total, d.id, d.posting_id AS posting, p.reverses_posting_id AS reverses,
    ${countedOn}::text AS date, t.code, NULL AS "supplyInfo", d.home_net::text AS net, d.home_tax::text AS tax,
    d.home_gross::text AS gross, m.line_id AS "bankLineId", v.description, c.id AS "documentId", c.kind AS "documentKind",
    c.number, c.party, c.document_date::text AS "documentDate", e.period_start::text AS "lateStart",
    e.period_end::text AS "lateEnd", i.late_reason AS reason
  FROM return_items i
  JOIN tax_returns f ON f.tenant_id = i.tenant_id AND f.id = i.return_id
  JOIN tax_dues d ON d.tenant_id = i.tenant_id AND d.id = i.due_id
  JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
  JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id
  LEFT JOIN bank_matches m ON m.tenant_id = d.tenant_id AND m.posting_id = coalesce(p.reverses_posting_id, p.id)
  LEFT JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
  LEFT JOIN documents c ON c.tenant_id = t.tenant_id AND c.id = t.document_id
  LEFT JOIN supply_information s ON s.tenant_id = t.tenant_id AND s.document_id = t.document_id
  LEFT JOIN tax_returns e ON e.tenant_id = f.tenant_id AND e.registration_id = f.registration_id
    AND ${countedOn} < f.period_start AND ${countedOn} BETWEEN e.period_start AND e.period_end
  WHERE i.tenant_id = $1 AND i.return_id = $2
  ORDER BY ${countedOn}, p.created_at, t.position, d.id`;

export async function taxReturn(database: Database, tenant: string, id: string): Promise<TaxReturn | undefined> {
  return database.withTenant(tenant, async (client) => {
    const header = await client.query<RecordRow>(
      `SELECT ${recordColumns} FROM tax_returns WHERE tenant_id = $1 AND id = $2`,
      [tenant, id],
    );
    if (!header.rows[0]) return undefined;
    return asReturn(header.rows[0], (await client.query<EntryRow>(entries, [tenant, id])).rows);
  });
}
