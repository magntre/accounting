import { randomUUID } from 'node:crypto';
import type { Database } from '../../../../libs/database/src/database.ts';
import { personName, personRef, personRefs } from './person.ts';

export type PersonState = 'not-registered' | 'not-given';

export type Person = { readonly ref: string; readonly state: PersonState };

export async function registerPerson(
  database: Database,
  tenant: string,
  by: string,
  { ref, name }: { ref: string; name: string },
): Promise<Person> {
  const values = [tenant, personRef(ref), personName(name)];
  await database.withTenant(tenant, async (client) => {
    const added = await client.query(
      'INSERT INTO persons (tenant_id, ref, name) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, ref) DO NOTHING',
      values,
    );
    const renamed = added.rowCount
      ? added
      : await client.query('UPDATE persons SET name = $3 WHERE tenant_id = $1 AND ref = $2 AND name <> $3', values);
    if (!renamed.rowCount) return;
    await client.query(
      'INSERT INTO person_events (tenant_id, id, person_ref, kind, name, made_by) VALUES ($1, $2, $3, $4, $5, $6)',
      [tenant, randomUUID(), ref, added.rowCount ? 'person-registered' : 'person-renamed', name, by],
    );
  });
  return { ref, state: 'not-given' };
}

export async function getPeople(database: Database, tenant: string, refs: readonly string[]): Promise<readonly Person[]> {
  const wanted = personRefs(refs);
  const known = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ ref: string }>(
      'SELECT ref FROM persons WHERE tenant_id = $1 AND ref = ANY($2)',
      [tenant, wanted],
    );
    return new Set(rows.map(({ ref }) => ref));
  });
  return wanted.map((ref) => ({ ref, state: known.has(ref) ? 'not-given' : 'not-registered' }));
}

export async function listPeople(
  database: Database,
  tenant: string,
  most: number,
): Promise<{ rows: readonly { ref: string; name: string }[]; more: boolean }> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<{ ref: string; name: string }>(
      'SELECT ref, name FROM persons WHERE tenant_id = $1 ORDER BY name, ref LIMIT $2',
      [tenant, most + 1],
    ),
  );
  return { rows: rows.slice(0, most), more: rows.length > most };
}
