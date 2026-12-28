import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { locked } from '../days/store.ts';
import { againSince, dueRuns, inTurn, refusedRuns, type Due, type Run } from './plan.ts';
import { postingOf, type Answer, type Posting } from './posting.ts';

export type Post = (posting: Posting) => Promise<Answer>;

export type Sent = { readonly run: string; readonly payDate: string; readonly answer: Answer };
export type SentAgain = Sent & { booked: boolean };

async function storedRuns(client: PoolClient, tenant: string, only?: string): Promise<Run[]> {
  const { rows } = await client.query<{
    id: string;
    replaces: string | null;
    approved: boolean;
    posting: Posting | null;
    state: Answer['state'] | null;
    reason: string | null;
    bookedDate: string | null;
    reversalDate: string | null;
    answeredOn: string | null;
  }>(
    `SELECT r.id, r.replaces, a.run_id IS NOT NULL AS approved, p.posting, n.state, n.reason,
       n.booked_date::text AS "bookedDate", n.reversal_date::text AS "reversalDate",
       (n.answered_at AT TIME ZONE 'Pacific/Auckland')::date::text AS "answeredOn"
     FROM pay_runs r
     LEFT JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
     LEFT JOIN pay_run_postings p ON p.tenant_id = r.tenant_id AND p.run_id = r.id
     LEFT JOIN LATERAL (SELECT state, reason, booked_date, reversal_date, answered_at FROM pay_run_posting_answers
       WHERE tenant_id = r.tenant_id AND run_id = r.id ORDER BY number DESC LIMIT 1) n ON true
     WHERE r.tenant_id = $1 AND ($2::uuid IS NULL OR r.id = $2)
     ORDER BY r.pay_date, r.calculated_at`,
    [tenant, only ?? null],
  );
  return rows.map(({ id, replaces, approved, posting, state, reason, bookedDate, reversalDate, answeredOn }) => ({
    id,
    approved,
    ...(replaces && { replaces }),
    ...(posting && { posting }),
    ...(answeredOn && { answeredOn }),
    ...(state && {
      answer: { state, reason: reason!, ...(bookedDate && { bookedDate }), ...(reversalDate && { reversalDate }) },
    }),
  }));
}

async function queued(client: PoolClient, tenant: string, { run, posting, replaces }: Due): Promise<Posting> {
  if (posting) return posting;
  const { rows: runs } = await client.query<{ payDate: string }>(
    'SELECT pay_date::text AS "payDate" FROM pay_runs WHERE tenant_id = $1 AND id = $2',
    [tenant, run],
  );
  const { rows } = await client.query<{ lines: Posting['lines'] }>(
    'SELECT lines FROM pay_run_journals WHERE tenant_id = $1 AND run_id = $2',
    [tenant, run],
  );
  if (!rows[0]) throw new Error(`run ${run} has no journal kept: run setup again`);
  const made = postingOf({ id: run, payDate: runs[0]!.payDate }, rows[0].lines, replaces);
  await client.query('INSERT INTO pay_run_postings (tenant_id, run_id, posting) VALUES ($1, $2, $3)', [
    tenant,
    run,
    JSON.stringify(made),
  ]);
  return made;
}

async function keep(client: PoolClient, tenant: string, run: string, answer: Answer) {
  const before = (await storedRuns(client, tenant, run))[0]?.answer;
  if (isDeepStrictEqual(before, answer) || before?.state === 'BOOKED' || before?.state === 'REFUSED') return;
  const { state, reason, bookedDate, reversalDate } = answer;
  await client.query(
    `INSERT INTO pay_run_posting_answers (tenant_id, run_id, state, reason, booked_date, reversal_date)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [tenant, run, state, reason, bookedDate ?? null, reversalDate ?? null],
  );
}

export async function sendJournals(database: Database, tenant: string, post: Post, tell: (sent: Sent) => void = () => {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  const tried = new Set<string>();
  for (;;) {
    const posting = await database.withTenant(tenant, async (client) => {
      await locked(client, tenant);
      const due = dueRuns(await storedRuns(client, tenant)).find(({ run }) => !tried.has(run));
      return due && queued(client, tenant, due);
    });
    if (!posting) break;
    tried.add(posting.id);
    const answer = await post(posting);
    await database.withTenant(tenant, async (client) => {
      await locked(client, tenant);
      await keep(client, tenant, posting.id, answer);
    });
    const one = { run: posting.id, payDate: posting.pay_date, answer };
    tell(one);
    sent.push(one);
  }
  const stored = await database.withTenant(tenant, (client) => storedRuns(client, tenant));
  for (const one of refusedRuns(stored).filter(({ run }) => !tried.has(run))) {
    tell(one);
    sent.push(one);
  }
  return sent;
}

export async function sendAgain(database: Database, tenant: string, since: string, post: Post, tell: (sent: SentAgain) => void = () => {}): Promise<SentAgain[]> {
  const stored = await database.withTenant(tenant, (client) => storedRuns(client, tenant));
  const sent: SentAgain[] = [];
  await inTurn(againSince(stored, since), post, ({ posting: { id, pay_date }, booked }, answer) => {
    const one = { run: id, payDate: pay_date, answer, booked };
    tell(one);
    sent.push(one);
  });
  return sent;
}
