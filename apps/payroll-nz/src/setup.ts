import { isTenant, type Database } from '../../../libs/database/src/database.ts';

export type Setup = { created: boolean } | { refused: string[] };

export async function setup(database: Database, tenant: string, timeZone: string): Promise<Setup> {
  const zone = zoneName(timeZone);
  const refused = [
    ...(isTenant(tenant) ? [] : ['the tenant is not a tenant id']),
    ...(zone ? [] : ['the time zone is not one known here']),
  ];
  if (!zone || refused.length) return { refused };
  return database.withTenant(tenant, async (client) => {
    const { rowCount } = await client.query(
      'INSERT INTO employers (tenant_id, time_zone) VALUES ($1, $2) ON CONFLICT (tenant_id) DO NOTHING',
      [tenant, zone],
    );
    if (rowCount) return { created: true };
    const { rows } = await client.query<{ time_zone: string }>('SELECT time_zone FROM employers WHERE tenant_id = $1', [tenant]);
    const [stored] = rows;
    if (stored?.time_zone === zone) return { created: false };
    return { refused: [`the employer is already set up with the time zone ${stored?.time_zone}`] };
  });
}

function zoneName(name: string): string | undefined {
  if (!/^[A-Za-z]/.test(name)) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}
