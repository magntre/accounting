import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { insertReversal } from '../books/reversal.ts';
import { chainOf, payRunKey, payRunPrefix, reversalTarget, standingReplacement, superseded } from './chain.ts';

export const abandoned = 'ABANDONED';

export const lockedThrough = (refusal: string | null) => /^PERIOD_LOCKED through (\d{4}-\d{2}-\d{2})/.exec(refusal ?? '')?.[1];

export async function requeueLocked(client: PoolClient, tenant: string, posting: string): Promise<void> {
  const { rows } = await client.query<{ key: string; refusal: string; original: string | null; after: string | null }>(
    `SELECT external_id AS key, refusal, reverses_posting_id AS original, after_posting_id AS after
     FROM postings WHERE tenant_id = $1 AND id = $2`,
    [tenant, posting],
  );
  const { key, refusal, original, after } = rows[0]!;
  const through = lockedThrough(refusal);
  if (!through) return;
  const [run] = key.slice(payRunPrefix.length).split('/');
  const open = (await client.query<{ day: string }>('SELECT ($1::date + 1)::text AS day', [through])).rows[0]!.day;
  if (original) {
    await insertReversal(client, tenant, { id: original, key: payRunKey(run!), date: open });
    return;
  }
  if (!(await dated(client, tenant, run!, through))) return;
  const next = randomUUID();
  await client.query(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, after_posting_id)
     VALUES ($1, $2, 'pay_run', $3, $4, $5)`,
    [tenant, next, key, open, after],
  );
  await client.query(
    `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
     SELECT tenant_id, $2, position, account_id, side, amount, currency
     FROM posting_lines WHERE tenant_id = $1 AND posting_id = $3`,
    [tenant, next, posting],
  );
}

async function dated(client: PoolClient, tenant: string, run: string, through: string): Promise<boolean> {
  const [, ...replaced] = await chainOf(client, tenant, run);
  if (replaced.length === 0) return false;
  if ((await standingReplacement(client, tenant, run)) || (await superseded(client, tenant, [run])).size) return false;
  const target = reversalTarget(replaced);
  if (typeof target === 'object') return target.reversal?.state === 'booked';
  const { rowCount } = await client.query(
    `SELECT FROM pay_runs r JOIN pay_runs o ON o.tenant_id = r.tenant_id AND o.id = r.replaces
     WHERE r.tenant_id = $1 AND r.id = $2 AND o.pay_date <= $3`,
    [tenant, run, through],
  );
  return Boolean(rowCount);
}

export async function refuseCorrection(client: PoolClient, tenant: string, reversal: string, through: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE postings e SET state = 'refused', refusal = 'PERIOD_LOCKED through ' || $3, updated_at = now()
     FROM postings v JOIN postings b ON b.tenant_id = v.tenant_id AND b.id = v.reverses_posting_id
     WHERE v.tenant_id = $1 AND v.id = $2 AND b.posting_date > $3::date
       AND e.tenant_id = $1 AND e.after_posting_id = v.id AND e.state = 'pending' AND e.sent_at IS NULL
       AND NOT EXISTS (SELECT FROM postings o WHERE o.tenant_id = $1 AND o.after_posting_id = v.id
         AND o.state = 'pending' AND o.posting_date > $3::date)`,
    [tenant, reversal, through],
  );
  if (!rowCount) return false;
  await client.query(
    `UPDATE postings SET state = 'refused', refusal = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
    [tenant, reversal, abandoned],
  );
  return true;
}
