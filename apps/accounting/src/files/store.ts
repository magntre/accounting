import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { maxUploadBytes, type AttachedFile, type FileElsewhere } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { record, type Actor } from '../users/events.ts';

export const maxFileBytes = maxUploadBytes;

const signatures = [
  ['application/pdf', Buffer.from('%PDF-')],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
] as const;

export type MediaType = (typeof signatures)[number][0];

export type Target = { kind: 'bank_line' | 'invoice' | 'bill' | 'journal' | 'draft'; id: string };

export type Context = { by: Actor; now: Date };

const targets = {
  bank_line: { column: 'bank_line_id', found: 'bank_lines WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL' },
  invoice: { column: 'document_id', found: "documents WHERE tenant_id = $1 AND id = $2 AND kind = 'invoice' AND removed_at IS NULL" },
  bill: { column: 'document_id', found: "documents WHERE tenant_id = $1 AND id = $2 AND kind = 'bill' AND removed_at IS NULL" },
  journal: { column: 'journal_id', found: 'journals WHERE tenant_id = $1 AND posting_id = $2' },
  draft: { column: 'draft_id', found: 'bill_drafts WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL AND approved_at IS NULL' },
} as const;

export function mediaTypeOf(content: Buffer): MediaType | undefined {
  return signatures.find(([, start]) => content.subarray(0, start.length).equals(start))?.[0];
}

export function cleanName(given: string): string {
  const last = given.normalize('NFC').split(/[/\\]/).at(-1)!;
  const shown = last.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim();
  return [...shown].slice(0, 200).join('').trim() || 'file';
}

const described = 'f.id, f.name, f.media_type AS type, f.size AS bytes, f.added_at AS "addedAt"';
const partBytes = 1024 * 1024;

const heldBytes = async (client: PoolClient, tenant: string) => {
  const { rows } = await client.query<{ held: string }>('SELECT coalesce(sum(size), 0)::text AS held FROM files WHERE tenant_id = $1', [tenant]);
  return Number(rows[0]!.held);
};

export const usedBytes = (database: Database, tenant: string) => database.withTenant(tenant, (client) => heldBytes(client, tenant));

export async function linkedFiles(database: Database, tenant: string, to: Target): Promise<AttachedFile[] | undefined> {
  if (!isUuid(to.id)) return undefined;
  const { column, found } = targets[to.kind];
  return database.withTenant(tenant, async (client) => {
    if (!(await client.query(`SELECT FROM ${found}`, [tenant, to.id])).rowCount) return undefined;
    const { rows } = await client.query<Omit<AttachedFile, 'addedAt'> & { addedAt: Date }>(
      `SELECT ${described} FROM file_links l JOIN files f ON f.tenant_id = l.tenant_id AND f.id = l.file_id
       WHERE l.tenant_id = $1 AND l.${column} = $2 AND l.removed_at IS NULL ORDER BY l.linked_at, f.id`,
      [tenant, to.id],
    );
    return rows.map((row) => ({ ...row, addedAt: row.addedAt.toISOString() }));
  });
}

export async function findFile(database: Database, tenant: string, id: string): Promise<Pick<AttachedFile, 'name' | 'type' | 'bytes'> | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<Pick<AttachedFile, 'name' | 'type' | 'bytes'>>(
      'SELECT name, media_type AS type, size AS bytes FROM files WHERE tenant_id = $1 AND id = $2',
      [tenant, id],
    );
    return rows[0];
  });
}

export async function* fileParts(database: Database, tenant: string, id: string, bytes: number): AsyncGenerator<Buffer> {
  for (let from = 1; from <= bytes; from += partBytes) {
    const { rows } = await database.withTenant(tenant, (client) =>
      client.query<{ part: Buffer }>('SELECT substring(content FROM $3 FOR $4) AS part FROM files WHERE tenant_id = $1 AND id = $2', [tenant, id, from, partBytes]),
    );
    yield rows[0]!.part;
  }
}

export const lockFiles = (client: PoolClient, tenant: string) =>
  client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`files ${tenant}`]);

export type Added = { id: string; added: boolean; on?: FileElsewhere } | { refused: 'file_empty' | 'too_large' | 'file_type' | 'file_quota' };

export async function addFile(
  database: Database,
  tenant: string,
  { name, content }: { name: string; content: Buffer },
  quota: number,
  context: Context,
  to?: Target,
): Promise<Added | { refused: 'unknown_target' }> {
  const { by, now } = context;
  if (!content.byteLength) return { refused: 'file_empty' };
  if (content.byteLength > maxFileBytes) return { refused: 'too_large' };
  const type = mediaTypeOf(content);
  if (!type) return { refused: 'file_type' };
  const sha256 = createHash('sha256').update(content).digest();
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockFiles(client, tenant);
    if (to && !(await holds(client, tenant, to))) return { refused: 'unknown_target' as const };
    const { rows: same } = await client.query<{ id: string }>('SELECT id FROM files WHERE tenant_id = $1 AND sha256 = $2', [tenant, sha256]);
    if (same[0]) {
      const on = to && (await elsewhere(client, tenant, same[0].id, to));
      if (to) await link(client, tenant, same[0].id, to, context);
      return { id: same[0].id, added: false, ...(on && { on }) };
    }
    if ((await heldBytes(client, tenant)) + content.byteLength > quota) return { refused: 'file_quota' as const };
    const id = randomUUID();
    await client.query(
      `INSERT INTO files (tenant_id, id, sha256, media_type, size, name, content, added_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, id, sha256, type, content.byteLength, cleanName(name), content, now],
    );
    await record(client, { tenant, at: now, by, action: 'file_added', subject: id });
    if (to) await link(client, tenant, id, to, context);
    return { id, added: true };
  });
}

async function elsewhere(client: PoolClient, tenant: string, file: string, to: Target): Promise<FileElsewhere | undefined> {
  const { rows } = await client.query<FileElsewhere>(
    `SELECT CASE WHEN l.draft_id IS NOT NULL THEN 'draft' WHEN l.bank_line_id IS NOT NULL THEN 'line' WHEN l.journal_id IS NOT NULL THEN 'journal' ELSE d.kind END AS kind,
       coalesce(l.draft_id, l.document_id, l.bank_line_id, l.journal_id) AS id
     FROM file_links l
     LEFT JOIN documents d ON d.tenant_id = l.tenant_id AND d.id = l.document_id
     LEFT JOIN bill_drafts b ON b.tenant_id = l.tenant_id AND b.id = l.draft_id
     LEFT JOIN bank_lines n ON n.tenant_id = l.tenant_id AND n.id = l.bank_line_id
     WHERE l.tenant_id = $1 AND l.file_id = $2 AND l.removed_at IS NULL AND coalesce(l.draft_id, l.document_id, l.bank_line_id, l.journal_id) <> $3
       AND d.removed_at IS NULL AND b.discarded_at IS NULL AND b.approved_at IS NULL AND n.removed_at IS NULL
     ORDER BY l.linked_at, l.id LIMIT 1`,
    [tenant, file, to.id],
  );
  return rows[0];
}

export type Linked = { changed: boolean } | { refused: 'unknown_file' | 'unknown_target' };

const holds = async (client: PoolClient, tenant: string, to: Target) =>
  Boolean((await client.query(`SELECT FROM ${targets[to.kind].found}`, [tenant, to.id])).rowCount);

async function link(client: PoolClient, tenant: string, file: string, to: Target, { by, now }: Context): Promise<boolean> {
  const { rowCount } = await client.query(
    `INSERT INTO file_links (tenant_id, id, file_id, ${targets[to.kind].column}, linked_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`,
    [tenant, randomUUID(), file, to.id, now],
  );
  if (rowCount) await record(client, { tenant, at: now, by, action: 'file_attached', subject: file });
  return Boolean(rowCount);
}

export async function attachFile(database: Database, tenant: string, file: string, to: Target, context: Context): Promise<Linked> {
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockFiles(client, tenant);
    const known = await client.query('SELECT FROM files WHERE tenant_id = $1 AND id = $2', [tenant, file]);
    if (!known.rowCount) return { refused: 'unknown_file' as const };
    if (!(await holds(client, tenant, to))) return { refused: 'unknown_target' as const };
    return { changed: await link(client, tenant, file, to, context) };
  });
}

export async function detachFile(database: Database, tenant: string, file: string, from: Target, { by, now }: Context): Promise<{ changed: boolean }> {
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE file_links SET removed_at = $4 WHERE tenant_id = $1 AND file_id = $2 AND ${targets[from.kind].column} = $3
       AND removed_at IS NULL`,
      [tenant, file, from.id, now],
    );
    if (rowCount) await record(client, { tenant, at: now, by, action: 'file_detached', subject: file });
    return { changed: Boolean(rowCount) };
  });
}
