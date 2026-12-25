import { randomUUID } from 'node:crypto';
import type { Database } from '../../../../libs/database/src/database.ts';
import { payeeName, payeeRef, payeeRefs } from './payee.ts';

export type PayeeState = 'not-registered' | 'not-given';

export type Payee = { readonly ref: string; readonly state: PayeeState };

export async function registerPayee(
  database: Database,
  tenant: string,
  by: string,
  { ref, name }: { ref: string; name: string },
): Promise<Payee> {
  const values = [tenant, payeeRef(ref), payeeName(name)];
  await database.withTenant(tenant, async (client) => {
    const added = await client.query(
      'INSERT INTO payees (tenant_id, ref, name) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, ref) DO NOTHING',
      values,
    );
    const renamed = added.rowCount
      ? added
      : await client.query('UPDATE payees SET name = $3 WHERE tenant_id = $1 AND ref = $2 AND name <> $3', values);
    if (!renamed.rowCount) return;
    await client.query(
      'INSERT INTO payee_events (tenant_id, id, payee_ref, kind, name, made_by) VALUES ($1, $2, $3, $4, $5, $6)',
      [tenant, randomUUID(), ref, added.rowCount ? 'payee-registered' : 'payee-renamed', name, by],
    );
  });
  return { ref, state: 'not-given' };
}

export async function getPayees(database: Database, tenant: string, refs: readonly string[]): Promise<readonly Payee[]> {
  const wanted = payeeRefs(refs);
  const known = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ ref: string }>(
      'SELECT ref FROM payees WHERE tenant_id = $1 AND ref = ANY($2)',
      [tenant, wanted],
    );
    return new Set(rows.map(({ ref }) => ref));
  });
  return wanted.map((ref) => ({ ref, state: known.has(ref) ? 'not-given' : 'not-registered' }));
}

export async function listPayees(
  database: Database,
  tenant: string,
  most: number,
): Promise<{ rows: readonly { ref: string; name: string }[]; more: boolean }> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<{ ref: string; name: string }>(
      'SELECT ref, name FROM payees WHERE tenant_id = $1 ORDER BY name, ref LIMIT $2',
      [tenant, most + 1],
    ),
  );
  return { rows: rows.slice(0, most), more: rows.length > most };
}
