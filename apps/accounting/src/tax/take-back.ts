import type { PoolClient } from 'pg';
import type { Day } from '../countries/tax.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record } from '../users/events.ts';
import { whole, type Recorder } from './filing.ts';
import { registration } from './settings.ts';
import { stands } from './stands.ts';

export async function takenBackFrom(client: PoolClient, tenant: string, registrationId: string) {
  const { rows } = await client.query<{ start: Day; end: Day }>(
    `SELECT r.period_start::text AS start, r.period_end::text AS "end" FROM tax_returns r
     WHERE r.tenant_id = $1 AND r.registration_id = $2 AND r.state = 'external' AND ${stands('r')} AND NOT EXISTS (
       SELECT FROM tax_returns x WHERE x.tenant_id = r.tenant_id AND x.registration_id = r.registration_id
         AND x.period_end >= r.period_end AND x.state <> 'external' AND ${stands('x')})
     ORDER BY r.period_end DESC`,
    [tenant, registrationId],
  );
  return rows;
}

export async function takeBackElsewhere(database: Database, tenant: string, from: Day, { by, now }: Recorder) {
  return whole(database, tenant, async (client) => {
    const found = await registration(client, tenant);
    if ('refused' in found) return found;
    if (!found.id) return refused({ code: 'not_elsewhere', message: 'no return is recorded as filed elsewhere for that period' });
    const { rows } = await client.query<{ id: string; start: Day; end: Day; state: string }>(
      `SELECT id, period_start::text AS start, period_end::text AS "end", state FROM tax_returns r
       WHERE tenant_id = $1 AND registration_id = $2 AND period_end >= $3 AND ${stands('r')} ORDER BY period_end`,
      [tenant, found.id, from],
    );
    if (!rows.some(({ end, state }) => end === from && state === 'external')) {
      return refused({ code: 'not_elsewhere', message: 'no return is recorded as filed elsewhere for that period' });
    }
    if (rows.some(({ state }) => state !== 'external')) {
      return refused({ code: 'later_return', message: 'a return is recorded here for that period or a later one' });
    }
    const ids = rows.map(({ id }) => id);
    await client.query('DELETE FROM return_items WHERE tenant_id = $1 AND return_id = ANY($2::uuid[])', [tenant, ids]);
    await client.query('DELETE FROM tax_returns WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenant, ids]);
    for (const { id, start, end } of rows) {
      const reason = `${start}_to_${end}`.replaceAll('-', '_');
      await record(client, { tenant, at: now, by, action: 'tax_elsewhere_taken_back', subject: id, reason });
    }
    return { returns: ids.length };
  });
}
