import type { Answer } from '../journal/posting.ts';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Paid } from './assemble.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { changedSince, runsOver, type Change } from './changed.ts';
import { marksOf, type Earlier, type Marks } from './marks.ts';
import { overpaymentsOf, paysAsPaid, type Overpayment } from './overpaid.ts';
import { runFacts } from './facts.ts';
import { unworkedIn, type Unworked } from './unworked.ts';
import { correctionOf, replacedRun, takenBackReason, yesTakenBack, missedEnd } from './standing.ts';
import { bornSince } from '../records/born.ts';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';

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
  readonly leftOut: readonly { readonly employmentId: string; readonly reason: string; readonly note: string | null; readonly recorded: boolean }[];
  readonly takenIn: readonly string[];
  readonly paid: number;
  readonly grossCents: string;
  readonly netCents: string;
  readonly changed: readonly Change[];
  readonly inCorrection: boolean;
};

export type StoredPay = { readonly employmentId: string; readonly pay: Paid; readonly alternativeDates: readonly string[] };

async function unworkedNow(client: PoolClient, tenant: string, { id, from, to }: Pick<StoredRun, 'id' | 'from' | 'to'>, inRun: readonly string[]) {
  const { rows } = await client.query<{ on: string }>('SELECT calculated_on::text AS "on" FROM pay_runs WHERE tenant_id = $1 AND id = $2', [tenant, id]);
  return unworkedIn(await runFacts(client, tenant, from, to, parseDate(rows[0]!.on)), { from, to }, inRun);
}

const total = (field: 'gross' | 'net') =>
  `coalesce(sum((coalesce(o.paid, p.pay)->'${field}'->'minor'->>'$bigint')::numeric), 0)::text`;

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
    (SELECT coalesce(json_agg(json_build_object('employmentId', l.employment_id,
        'reason', CASE WHEN ${yesTakenBack('l', 'r')} THEN '${takenBackReason}' ELSE l.reason END, 'note', l.note,
        'recorded', EXISTS (SELECT FROM pay_elsewhere e WHERE e.tenant_id = l.tenant_id AND e.employment_id = l.employment_id
          AND e.period_from = r.period_from AND e.period_to = r.period_to AND e.record IS NOT NULL
          AND NOT EXISTS (SELECT FROM pay_elsewhere n WHERE n.tenant_id = e.tenant_id AND n.replaces = e.id)))), '[]')
      FROM pay_run_left_out l WHERE l.tenant_id = r.tenant_id AND l.run_id = r.id) AS "leftOut",
    ARRAY(SELECT l.employment_id::text FROM pay_run_left_out l
      JOIN pay_run_pays p ON p.tenant_id = l.tenant_id AND p.run_id = r.id AND p.employment_id = l.employment_id
      WHERE l.tenant_id = r.tenant_id AND l.run_id = r.replaces) AS "takenIn",
    count(p.employment_id)::int AS paid, ${total('gross')} AS "grossCents", ${total('net')} AS "netCents"
  FROM ${from} r
  LEFT JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
  LEFT JOIN pay_run_pays p ON p.tenant_id = r.tenant_id AND p.run_id = r.id
  LEFT JOIN pay_run_overpayments o ON o.tenant_id = p.tenant_id AND o.run_id = p.run_id AND o.employment_id = p.employment_id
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

export type AfterLastDay = { readonly employmentId: string; readonly lastDay: string };

async function afterLastDayIn(client: PoolClient, tenant: string, run: string) {
  const { rows } = await client.query<AfterLastDay>(
    `SELECT m.id AS "employmentId", m.ends::text AS "lastDay"
     FROM pay_runs r
     JOIN employments m ON m.tenant_id = r.tenant_id AND ${missedEnd('r', 'm')}
     WHERE r.tenant_id = $1 AND r.id = $2`,
    [tenant, run],
  );
  return rows;
}

export function readRun(
  database: Database,
  actor: Actor,
  id: string,
): Promise<
  | {
      readonly run: StoredRun;
      readonly pays: readonly StoredPay[];
      readonly unworked: readonly Unworked[];
      readonly corrected: readonly StoredPay[];
      readonly overpayments: readonly Overpayment[];
      readonly afterLastDay: readonly AfterLastDay[];
      readonly bornChanged: readonly string[];
      readonly employerName: string | null;
      readonly idInUse: boolean;
      readonly notYetBooked: boolean;
      readonly marks: Marks;
      readonly earlier: Earlier;
    }
  | Refused
> {
  return database.withTenant(actor.tenant, async (client) => {
    const forbidden = await notAllowed(client, actor, 'pay.read');
    if (forbidden) return forbidden;
    const { rows } = await client.query<Stored>(`${runs('pay_runs')} AND r.id = $2 ${grouped}`, [actor.tenant, id]);
    const [run] = rows;
    if (!run) return refused('unknown_run', 'there is no such run');
    const sent = await client.query<{ employerName: string | null; state: Answer['state'] | null; reason: string | null }>(
      `SELECT r.employer_name AS "employerName", n.state, n.reason
       FROM pay_runs r
       LEFT JOIN LATERAL (SELECT array_agg(journal_id ORDER BY number DESC) AS ids FROM pay_run_journal_ids
         WHERE tenant_id = r.tenant_id AND run_id = r.id) i ON true
       LEFT JOIN LATERAL (SELECT state, reason FROM pay_run_posting_answers
         WHERE tenant_id = r.tenant_id AND run_id = r.id
           AND coalesce(journal_id, i.ids[cardinality(i.ids)], r.id) = coalesce(i.ids[1], r.id)
         ORDER BY number DESC LIMIT 1) n ON true
       WHERE r.tenant_id = $1 AND r.id = $2`,
      [actor.tenant, id],
    );
    const { employerName, state, reason } = sent.rows[0]!;
    const pays = await paysAsPaid<Paid>(client, actor.tenant, id);
    const inRun = [...pays.map(({ employmentId }) => employmentId), ...run.withoutHours];
    return {
      run: (await withChanges(client, actor.tenant, [run]))[0]!,
      pays,
      unworked: run.approvedBy === null ? await unworkedNow(client, actor.tenant, run, inRun) : [],
      corrected: run.corrects === null ? [] : await paysAsPaid<Paid>(client, actor.tenant, run.corrects),
      overpayments: await overpaymentsOf(client, actor.tenant, id),
      afterLastDay: run.replaced ? [] : await afterLastDayIn(client, actor.tenant, id),
      bornChanged: (await bornSince(client, actor.tenant, { run: id })).map(({ employmentId }) => employmentId),
      employerName,
      idInUse: state === 'NOT_SAVED' && reason === 'ID_IN_USE',
      notYetBooked: state === 'SAVED' || state === 'HELD',
      ...(await marksOf(client, actor.tenant, id)),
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
