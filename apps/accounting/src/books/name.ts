import type { PoolClient } from 'pg';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';

export const isName = (text: string): boolean => /^\P{Cc}{1,100}$/u.test(text) && /\S/.test(text);

export const badName = { code: 'name', message: 'the name is 1 to 100 characters, not all blank' };

export function recordNaming(client: PoolClient, tenant: string, { by, now }: { by: string; now: Date }): Promise<void> {
  return record(client, { tenant, at: now, by: { operator: by }, action: 'books_named', subject: tenant });
}

export async function booksName(database: Database, tenant: string): Promise<{ name: string | null } | Refused> {
  const books = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ name: string | null }>('SELECT name FROM books WHERE tenant_id = $1', [tenant]);
    return rows.at(0);
  });
  return books ?? refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
}

export async function setBooksName(
  database: Database,
  tenant: string,
  name: string,
  who: { by: string; now: Date },
): Promise<{ changed: boolean } | Refused> {
  if (!isName(name)) return refused(badName);
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ name: string | null }>('SELECT name FROM books WHERE tenant_id = $1 FOR UPDATE', [tenant]);
    if (!rows.length) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
    if (rows[0].name === name) return { changed: false };
    await client.query('UPDATE books SET name = $2 WHERE tenant_id = $1', [tenant, name]);
    await recordNaming(client, tenant, who);
    return { changed: true };
  });
}
