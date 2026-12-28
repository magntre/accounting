import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Paid } from './assemble.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { changedSince, runsOver, type Change } from './changed.ts';
import { correctionOf, replacedRun } from './standing.ts';
import { readBack } from './stored.ts';

export type StoredRun = {
  readonly id: string;
  readonly frequency: PayFrequency;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly payDate: CalendarDate;
  readonly replaces: string | null;
  readonly replaced: boolean;
  readonly corrects: string | null;
  readonly correction: string | null;
  readonly calculatedBy: string;
  readonly approvedBy: string | null;
  readonly withoutHours: readonly string[];
  readonly paid: number;
  readonly grossCents: string;
  readonly netCents: string;
  readonly changed: readonly Change[];
  readonly inCorrection: boolean;
};

export type StoredPay = { readonly employmentId: string; readonly pay: Paid; readonly alternativeDates: readonly string[] };

const total = (field: 'gross' | 'net') => `coalesce(sum((p.pay->'${field}'->'minor'->>'$bigint')::numeric), 0)::text`;

type Stored = Omit<StoredRun, 'changed' | 'inCorrection'>;

async function withChanges<Run extends { readonly id: string; readonly correction: string | null }>(
  client: PoolClient,
  tenant: string,
  runs: readonly Run[],
) {
  const changed = await changedSince(client, tenant, runs.flatMap(({ id, correction }) => (correction === null ? [id] : [id, correction])));
  return runs.map((run) => ({
    ...run,
    changed: changed.get(run.id) ?? [],
    inCorrection: run.correction !== null && !changed.has(run.correction),
  }));
}

const newest = 'ORDER BY r.period_to DESC, r.calculated_at DESC, r.id DESC';

const runs = (from: string) => `SELECT r.id, r.pay_cycle AS frequency, r.period_from::text AS "from", r.period_to::text AS "to",
    r.pay_date::text AS "payDate", r.replaces,
    ${replacedRun('r')} AS replaced,
    (SELECT w.run_id FROM pay_run_approvals w WHERE w.tenant_id = r.tenant_id AND w.run_id = r.replaces) AS corrects,
    ${correctionOf('r')} AS correction,
    r.calculated_by AS "calculatedBy", a.approved_by AS "approvedBy", r.without_hours::text[] AS "withoutHours",
    count(p.employment_id)::int AS paid, ${total('gross')} AS "grossCents", ${total('net')} AS "netCents"
  FROM ${from} r
  LEFT JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
  LEFT JOIN pay_run_pays p ON p.tenant_id = r.tenant_id AND p.run_id = r.id
  WHERE r.tenant_id = $1`;

const grouped = 'GROUP BY r.tenant_id, r.id, r.pay_cycle, r.period_from, r.period_to, r.pay_date, r.replaces, r.calculated_by, r.without_hours, a.approved_by';

export function listRuns(
  database: Database,
  actor: Actor,
  before?: string,
  size = 50,
): Promise<{ readonly runs: readonly StoredRun[]; readonly next: string | null } | Refused> {
  return database.withTenant(actor.tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'pay.read');
    if (forbidden) return forbidden;
    const older = `AND (r.period_to, r.calculated_at, r.id) <
      (SELECT b.period_to, b.calculated_at, b.id FROM pay_runs b WHERE b.tenant_id = $1 AND b.id = $3)`;
    const listed = `(SELECT * FROM pay_runs r WHERE r.tenant_id = $1 ${before ? older : ''} ${newest} LIMIT $2)`;
    const values = [actor.tenant, size + 1, ...(before ? [before] : [])];
    const { rows } = await client.query<Stored>(`${runs(listed)} ${grouped}, r.period_to, r.calculated_at ${newest}`, values);
    const shown = rows.slice(0, size);
    return { runs: await withChanges(client, actor.tenant, shown), next: rows.length > size ? shown.at(-1)!.id : null };
  });
}

export function readRun(
  database: Database,
  actor: Actor,
  id: string,
): Promise<
  | {
      readonly run: StoredRun;
      readonly pays: readonly StoredPay[];
      readonly corrected: readonly StoredPay[];
      readonly employerName: string | null;
      readonly idInUse: boolean;
    }
  | Refused
> {
  return database.withTenant(actor.tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'pay.read');
    if (forbidden) return forbidden;
    const { rows } = await client.query<Stored>(`${runs('pay_runs')} AND r.id = $2 ${grouped}`, [actor.tenant, id]);
    const [run] = rows;
    if (!run) return refused('unknown_run', 'there is no such run');
    const paysOf = async (runId: string) => {
      const { rows: stored } = await client.query<{ employmentId: string; pay: string; alternativeDates: string[] }>(
        `SELECT employment_id AS "employmentId", pay::text AS pay, alternative_dates::text[] AS "alternativeDates"
         FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2`,
        [actor.tenant, runId],
      );
      return stored.map(({ pay, ...rest }) => ({ ...rest, pay: readBack<Paid>(pay) }));
    };
    const named = await client.query<{ employerName: string | null; idInUse: boolean }>(
      `SELECT r.employer_name AS "employerName", coalesce((
         SELECT n.state = 'NOT_SAVED' AND n.reason = 'ID_IN_USE' FROM pay_run_posting_answers n
         WHERE n.tenant_id = r.tenant_id AND n.run_id = r.id AND n.journal_id = (SELECT i.journal_id FROM pay_run_journal_ids i
           WHERE i.tenant_id = r.tenant_id AND i.run_id = r.id ORDER BY i.number DESC LIMIT 1)
         ORDER BY n.number DESC LIMIT 1), false) AS "idInUse"
       FROM pay_runs r WHERE r.tenant_id = $1 AND r.id = $2`,
      [actor.tenant, id],
    );
    return {
      run: (await withChanges(client, actor.tenant, [run]))[0]!,
      pays: await paysOf(id),
      corrected: run.corrects === null ? [] : await paysOf(run.corrects),
      ...named.rows[0]!,
    };
  });
}

export type ChangedRun = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly approved: boolean;
  readonly correction: string | null;
  readonly inCorrection: boolean;
  readonly changed: readonly Change[];
};

export function changedRuns(database: Database, actor: Actor, { from, to }: { readonly from: string; readonly to: string }): Promise<readonly ChangedRun[]> {
  return database.withTenant(actor.tenant, async (client) => {
    if (await notAllowed(client, actor, 'pay.read')) return [];
    const over = await withChanges(client, actor.tenant, await runsOver(client, actor.tenant, from, to));
    const changed = over.filter((run) => run.changed.length);
    const told = new Set(changed.map(({ correction }) => correction));
    return changed.filter(({ id }) => !told.has(id));
  });
}
