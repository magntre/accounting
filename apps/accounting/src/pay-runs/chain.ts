import type { PoolClient } from 'pg';
import type { State } from '../outbox/store.ts';
import { refuseCorrection } from './locked.ts';

export const payRunPrefix = 'acc:pay-run/';
export const payRunKey = (id: string) => `${payRunPrefix}${id}`;

export type Booking = { state: State; date: string; refusal: string | null };
export type Link = {
  id: string;
  lines: number;
  posting: (Booking & { id: string; sent: boolean }) | null;
  reversal: (Booking & { id: string }) | null;
};
export type Target = Link & { posting: NonNullable<Link['posting']> };

export const locked = (booking: Booking | null | undefined) =>
  booking?.state === 'refused' && booking.refusal?.startsWith('PERIOD_LOCKED') === true;

export function reversalTarget(replaced: Link[]): Target | 'unanswered' | undefined {
  for (const link of replaced) {
    const { posting } = link;
    if (posting?.state === 'booked') return { ...link, posting };
    if (posting?.state === 'conflicted' || (posting?.state === 'pending' && posting.sent)) return 'unanswered';
  }
}

const replacedBy = `WITH RECURSIVE chain AS (
  SELECT id AS root, id, replaces, 0 AS depth FROM pay_runs WHERE tenant_id = $1 AND id = ANY($2)
  UNION ALL SELECT c.root, r.id, r.replaces, c.depth + 1 FROM pay_runs r JOIN chain c ON r.id = c.replaces WHERE r.tenant_id = $1
)`;

const lockedRun = (run: string) => `(EXISTS (SELECT FROM postings x WHERE x.tenant_id = $1
  AND x.external_id = '${payRunPrefix}' || ${run}.id AND x.state = 'refused' AND x.refusal LIKE 'PERIOD_LOCKED%')
  AND NOT EXISTS (SELECT FROM postings y WHERE y.tenant_id = $1
  AND y.external_id = '${payRunPrefix}' || ${run}.id AND y.state <> 'refused'))`;

export async function chainsOf(client: PoolClient, tenant: string, ids: string[]): Promise<Map<string, Link[]>> {
  const { rows } = await client.query<Link & { root: string }>(
    `${replacedBy} SELECT c.root, c.id,
       (SELECT count(*)::int FROM pay_run_lines l WHERE l.tenant_id = $1 AND l.run_id = c.id) AS lines,
       (SELECT json_build_object('id', p.id, 'state', p.state, 'date', p.posting_date, 'refusal', p.refusal,
          'sent', p.sent_at IS NOT NULL) FROM postings p
        WHERE p.tenant_id = $1 AND p.external_id = '${payRunPrefix}' || c.id ORDER BY p.created_at DESC LIMIT 1) AS posting,
       (SELECT json_build_object('id', v.id, 'state', v.state, 'date', v.posting_date, 'refusal', v.refusal) FROM postings v
        WHERE v.tenant_id = $1 AND v.external_id = '${payRunPrefix}' || c.id || '/void'
        ORDER BY v.created_at DESC LIMIT 1) AS reversal
     FROM chain c ORDER BY c.depth`,
    [tenant, ids],
  );
  const chains = new Map<string, Link[]>();
  for (const { root, ...link } of rows) {
    const chain = chains.get(root) ?? [];
    chain.push(link);
    chains.set(root, chain);
  }
  return chains;
}

export async function chainOf(client: PoolClient, tenant: string, id: string): Promise<Link[]> {
  return (await chainsOf(client, tenant, [id])).get(id) ?? [];
}

export async function standingReplacements(client: PoolClient, tenant: string, ids: string[]): Promise<Set<string>> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT DISTINCT r.replaces AS id FROM pay_runs r WHERE r.tenant_id = $1 AND r.replaces = ANY($2) AND NOT ${lockedRun('r')}`,
    [tenant, ids],
  );
  return new Set(rows.map(({ id }) => id));
}

export async function standingReplacement(client: PoolClient, tenant: string, id: string): Promise<boolean> {
  return (await standingReplacements(client, tenant, [id])).has(id);
}

const successors = `WITH RECURSIVE later AS (
  SELECT replaces AS root, id FROM pay_runs WHERE tenant_id = $1 AND replaces = ANY($2)
  UNION ALL SELECT l.root, r.id FROM pay_runs r JOIN later l ON r.replaces = l.id WHERE r.tenant_id = $1
)`;

export async function superseded(client: PoolClient, tenant: string, ids: string[]): Promise<Set<string>> {
  const { rows } = await client.query<{ id: string }>(
    `${successors} SELECT DISTINCT r.root AS id FROM later r WHERE
       NOT EXISTS (SELECT FROM pay_run_lines l WHERE l.tenant_id = $1 AND l.run_id = r.id)
       OR EXISTS (SELECT FROM postings p WHERE p.tenant_id = $1 AND p.external_id = '${payRunPrefix}' || r.id
         AND p.state = 'booked')`,
    [tenant, ids],
  );
  return new Set(rows.map(({ id }) => id));
}

export async function retireReplaced(client: PoolClient, tenant: string, id: string): Promise<void> {
  await client.query(
    `${replacedBy} UPDATE postings SET state = 'refused', refusal = 'REPLACED', updated_at = now()
     WHERE tenant_id = $1 AND state = 'pending' AND sent_at IS NULL
       AND external_id IN (SELECT '${payRunPrefix}' || id FROM chain WHERE depth > 0)`,
    [tenant, [id]],
  );
}

async function replacementHeld(client: PoolClient, tenant: string, id: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `${successors} SELECT FROM later r WHERE
       EXISTS (SELECT FROM pay_run_lines l WHERE l.tenant_id = $1 AND l.run_id = r.id)
       AND NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = $1 AND p.external_id = '${payRunPrefix}' || r.id)
       AND NOT EXISTS (SELECT FROM pay_runs n WHERE n.tenant_id = $1 AND n.replaces = r.id)`,
    [tenant, [id]],
  );
  return Boolean(rowCount);
}

export async function claimPayRunPosting(
  client: PoolClient,
  tenant: string,
  posting: string,
  through?: string,
  closed = '',
): Promise<boolean | 'judge' | 'closed'> {
  const { rows } = await client.query<{ key: string; date: string; sent: boolean; waits: boolean }>(
    `SELECT p.external_id AS key, p.posting_date::text AS date, p.sent_at IS NOT NULL AS sent, a.id IS NOT NULL AND NOT EXISTS (SELECT FROM postings b
       WHERE b.tenant_id = a.tenant_id AND b.external_id = a.external_id AND b.state = 'booked') AS waits
     FROM postings p LEFT JOIN postings a ON a.tenant_id = p.tenant_id AND a.id = p.after_posting_id
     WHERE p.tenant_id = $1 AND p.id = $2 AND p.state = 'pending'`,
    [tenant, posting],
  );
  const found = rows.at(0);
  if (!found) return false;
  if (found.sent) return true;
  const [run, reversal] = found.key.slice(payRunPrefix.length).split('/');
  const held = reversal
    ? await replacementHeld(client, tenant, run!)
    : found.waits || (await standingReplacement(client, tenant, run!));
  if (held) return false;
  if (found.date <= closed) return 'closed';
  if (reversal && through === undefined) return 'judge';
  if (through && (await refuseCorrection(client, tenant, posting, through))) return false;
  await client.query('UPDATE postings SET sent_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, posting]);
  return true;
}
