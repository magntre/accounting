import { isTenant as isUuid, type Database } from '../database/database.ts';
import { pageOf, pageSize, type Place } from './pages.ts';

export type ListedLine = Place & { amount: string; currency: string; description: string; excluded: string | null; held: boolean };

export async function linePage(
  database: Database,
  tenant: string,
  account: string,
  before: Place | undefined,
): Promise<{ lines: ListedLine[]; next: string | null } | undefined> {
  if (!isUuid(account)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const found = await client.query('SELECT FROM bank_accounts WHERE tenant_id = $1 AND id = $2', [tenant, account]);
    if (!found.rows.length) return undefined;
    const { rows } = await client.query<ListedLine>(
      `SELECT l.id, v.line_date::text AS date, v.amount::text AS amount, v.currency, v.description,
         l.excluded_reason AS excluded, l.held
       FROM bank_line_versions v JOIN bank_lines l ON l.tenant_id = v.tenant_id AND l.id = v.line_id
       WHERE v.tenant_id = $1 AND v.bank_account_id = $2 AND l.removed_at IS NULL
         AND v.line_date <= coalesce($3::date, 'infinity')
         AND ($3::date IS NULL OR (v.line_date, l.created_at, coalesce(l.position, l.file_row, 0), l.id) <
           (SELECT $3::date, c.created_at, coalesce(c.position, c.file_row, 0), c.id
            FROM bank_lines c WHERE c.tenant_id = $1 AND c.id = $4::uuid))
         AND NOT EXISTS (SELECT FROM bank_line_versions n
           WHERE n.tenant_id = v.tenant_id AND n.line_id = v.line_id AND n.number > v.number)
       ORDER BY v.line_date DESC, l.created_at DESC, coalesce(l.position, l.file_row, 0) DESC, l.id DESC LIMIT $5`,
      [tenant, account, before?.date ?? null, before?.id ?? null, pageSize + 1],
    );
    return pageOf(rows);
  });
}
