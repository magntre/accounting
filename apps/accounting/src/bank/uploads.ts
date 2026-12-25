import type { BankUploadEntry, BankUploads } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';

const uploadsAPage = 50;

type Row = Omit<BankUploadEntry, 'at' | 'removedAt'> & { at: Date; removedAt: Date | null };

export async function bankUploadList(
  database: Database,
  tenant: string,
  account: string,
  before?: string,
  size = uploadsAPage,
): Promise<BankUploads> {
  const rows = await database.withTenant(tenant, async (client) => {
    const found = await client.query<Row>(
      `SELECT u.id, u.source, u.created_at AS at, u.removed_at AS "removedAt", c.lines, c.excluded, c.coded, c."from", c."to"
       FROM (
         SELECT tenant_id, id, source, created_at, removed_at FROM bank_uploads
         WHERE tenant_id = $1 AND bank_account_id = $2
           AND ($3::uuid IS NULL OR (created_at, id) <
             (SELECT created_at, id FROM bank_uploads WHERE tenant_id = $1 AND bank_account_id = $2 AND id = $3))
         ORDER BY created_at DESC, id DESC LIMIT $4
       ) u
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS lines, count(l.excluded_reason)::int AS excluded, count(m.line_id)::int AS coded,
           min(v.line_date)::text AS "from", max(v.line_date)::text AS "to"
         FROM bank_lines l
         JOIN LATERAL (SELECT line_date FROM bank_line_versions
           WHERE tenant_id = l.tenant_id AND line_id = l.id ORDER BY number DESC LIMIT 1) v ON true
         LEFT JOIN bank_matches m ON m.tenant_id = l.tenant_id AND m.line_id = l.id AND m.released_at IS NULL
         WHERE l.tenant_id = u.tenant_id AND l.upload_id = u.id AND l.same_as IS NULL
       ) c
       ORDER BY u.created_at DESC, u.id DESC`,
      [tenant, account, before ?? null, size + 1],
    );
    return found.rows;
  });
  const shown = rows.slice(0, size);
  return {
    uploads: shown.map(({ at, removedAt, ...upload }) => ({
      ...upload,
      at: at.toISOString(),
      removedAt: removedAt?.toISOString() ?? null,
    })),
    next: rows.length > size ? shown[shown.length - 1].id : null,
  };
}
