import type { PoolClient } from 'pg';
import { isTenant, type Database } from '../../../libs/database/src/database.ts';

export type Setup = { created: boolean; renamed: boolean } | { refused: string[] };

export async function setup(database: Database, tenant: string, timeZone: string, named?: string): Promise<Setup> {
  const zone = zoneName(timeZone);
  const name = named?.trim();
  const refused = [
    ...(isTenant(tenant) ? [] : ['the tenant is not a tenant id']),
    ...(zone ? [] : ['the time zone is not one known here']),
    ...(name === undefined || /^[^\p{C}]{1,100}$/u.test(name) ? [] : ['the name is 1 to 100 characters on one line']),
  ];
  if (!zone || refused.length) return { refused };
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      'INSERT INTO employers (tenant_id, time_zone) VALUES ($1, $2) ON CONFLICT (tenant_id) DO NOTHING',
      [tenant, zone],
    );
    if (!rowCount) {
      const { rows } = await client.query<{ time_zone: string }>('SELECT time_zone FROM employers WHERE tenant_id = $1', [tenant]);
      const [stored] = rows;
      if (stored?.time_zone !== zone) return { refused: [`the employer is already set up with the time zone ${stored?.time_zone}`] };
    }
    const renamed = name !== undefined && (await recorded(client, tenant, name));
    return { created: Boolean(rowCount), renamed };
  });
}

async function recorded(client: PoolClient, tenant: string, name: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `INSERT INTO employer_names (tenant_id, name) SELECT $1, $2::text
     WHERE $2::text IS DISTINCT FROM (SELECT name FROM employer_names WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1)`,
    [tenant, name],
  );
  return rowCount === 1;
}

function zoneName(name: string): string | undefined {
  if (!/^[A-Za-z]/.test(name)) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}
