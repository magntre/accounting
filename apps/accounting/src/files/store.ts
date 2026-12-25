import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import { record, type Actor } from '../users/events.ts';

export const maxFileBytes = 20 * 1024 * 1024;

const signatures = [
  ['application/pdf', Buffer.from('%PDF-')],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
] as const;

export type MediaType = (typeof signatures)[number][0];

export type Target = { kind: 'bank_line' | 'document' | 'journal'; id: string };

export type Context = { by: Actor; now: Date };

const targets = {
  bank_line: { column: 'bank_line_id', found: 'bank_lines WHERE tenant_id = $1 AND id = $2 AND removed_at IS NULL' },
  document: { column: 'document_id', found: 'documents WHERE tenant_id = $1 AND id = $2' },
  journal: { column: 'journal_id', found: 'journals WHERE tenant_id = $1 AND posting_id = $2' },
} as const;

export function mediaTypeOf(content: Buffer): MediaType | undefined {
  return signatures.find(([, start]) => content.subarray(0, start.length).equals(start))?.[0];
}

export function cleanName(given: string): string {
  const last = given.normalize('NFC').split(/[/\\]/).at(-1)!;
  const shown = last.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim();
  return [...shown].slice(0, 200).join('').trim() || 'file';
}

const locked = (client: PoolClient, tenant: string) =>
  client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`files ${tenant}`]);

export type Added = { id: string; added: boolean } | { refused: 'FILE_EMPTY' | 'FILE_TOO_LARGE' | 'FILE_TYPE' | 'FILE_QUOTA' };

export async function addFile(
  database: Database,
  tenant: string,
  { name, content }: { name: string; content: Buffer },
  quota: number,
  { by, now }: Context,
): Promise<Added> {
  if (!content.length) return { refused: 'FILE_EMPTY' };
  if (content.length > maxFileBytes) return { refused: 'FILE_TOO_LARGE' };
  const type = mediaTypeOf(content);
  if (!type) return { refused: 'FILE_TYPE' };
  const sha256 = createHash('sha256').update(content).digest();
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const { rows: same } = await client.query<{ id: string }>('SELECT id FROM files WHERE tenant_id = $1 AND sha256 = $2', [tenant, sha256]);
    if (same[0]) return { id: same[0].id, added: false };
    const { rows } = await client.query<{ held: string }>('SELECT coalesce(sum(size), 0)::text AS held FROM files WHERE tenant_id = $1', [tenant]);
    if (Number(rows[0]!.held) + content.length > quota) return { refused: 'FILE_QUOTA' as const };
    const id = randomUUID();
    await client.query(
      `INSERT INTO files (tenant_id, id, sha256, media_type, size, name, content, added_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, id, sha256, type, content.length, cleanName(name), content, now],
    );
    await record(client, { tenant, at: now, by, action: 'file_added', subject: id });
    return { id, added: true };
  });
}

export type Linked = { changed: boolean } | { refused: 'UNKNOWN_FILE' | 'UNKNOWN_TARGET' };

export async function attachFile(database: Database, tenant: string, file: string, to: Target, { by, now }: Context): Promise<Linked> {
  const { column, found } = targets[to.kind];
  return database.withTenant(tenant, async (client) => {
    const known = await client.query('SELECT FROM files WHERE tenant_id = $1 AND id = $2', [tenant, file]);
    if (!known.rowCount) return { refused: 'UNKNOWN_FILE' as const };
    if (!(await client.query(`SELECT FROM ${found}`, [tenant, to.id])).rowCount) return { refused: 'UNKNOWN_TARGET' as const };
    const { rowCount } = await client.query(
      `INSERT INTO file_links (tenant_id, id, file_id, ${column}, linked_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [tenant, randomUUID(), file, to.id, now],
    );
    if (rowCount) await record(client, { tenant, at: now, by, action: 'file_attached', subject: file });
    return { changed: Boolean(rowCount) };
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
