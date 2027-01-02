import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { locked, othersMayApprove } from '../days/store.ts';
import { keepJournal } from '../journal/store.ts';
import { refusedOwnEntry } from '../days/rules.ts';
import { assembleRun, type Assembled, type RunRequest } from './assemble.ts';
import { runFacts } from './facts.ts';
import { refusedCover, type Earlier } from './rules.ts';
import { marksOf } from './marks.ts';
import { answersFor, figuresOf, overpaidBy, paysAsPaid, type Answered } from './overpaid.ts';
import { draftCorrection, paidElsewhereReason, replacedRun, yesTakenBack } from './standing.ts';
import { readBack, written } from './stored.ts';
import { unworkedIn, type Unworked } from './unworked.ts';

export type LeftOut = { readonly employmentId: string; readonly note: string | null; readonly paidElsewhere?: boolean };

export type Calculation = RunRequest & { readonly replaces?: string; readonly leaveOut?: readonly LeftOut[] };

export type Calculated = { readonly id: string; readonly withoutHours: readonly string[] };

const notReplaced = `NOT ${replacedRun('r')}`;

async function assembled(
  client: PoolClient,
  tenant: string,
  request: RunRequest,
  on?: CalendarDate,
  corrected?: string,
  leaveOut: readonly string[] = [],
  elsewhere: readonly string[] = [],
): Promise<(Assembled & { readonly on: CalendarDate; readonly unworked: readonly Unworked[] }) | Refused> {
  const facts = await runFacts(client, tenant, request.from, request.to, on);
  const before = corrected === undefined ? [] : await paysAsPaid(client, tenant, corrected);
  const saidElsewhere = corrected === undefined ? [] : await leftOutOf(client, tenant, corrected, paidElsewhereReason);
  const run = assembleRun(request, facts, before.map(({ employmentId }) => employmentId), leaveOut, elsewhere, saidElsewhere);
  if (!('refused' in run)) {
    const inRun = [...run.pays.map(({ employmentId }) => employmentId), ...run.withoutHours];
    return { ...run, on: facts.today, unworked: unworkedIn(facts, request, inRun) };
  }
  const named = new Set(run.cannot.map(({ message }) => message));
  const refused = [
    ...run.cannot.map(({ employmentId, message, paid }) => ({ code: paid ? 'cannot_correct' : 'cannot_pay', message: `${employmentId} ${message}` })),
    ...run.refused.filter((message) => !named.has(message)).map((message) => ({ code: 'not_worked_out', message })),
  ];
  return { refused, more: 0 };
}

async function earlierRuns(client: PoolClient, tenant: string, { from, to, replaces }: Calculation): Promise<Earlier[]> {
  const { rows } = await client.query<Earlier>(
    `SELECT r.id, r.pay_cycle AS frequency, r.period_from::text AS "from", r.period_to::text AS "to",
       ${replacedRun('r')} AS replaced,
       ARRAY(SELECT p.employment_id::text FROM pay_run_pays p WHERE p.tenant_id = r.tenant_id AND p.run_id = r.id) AS paid
     FROM pay_runs r
     WHERE r.tenant_id = $1 AND (r.id = $4 OR (r.period_from <= $3 AND r.period_to >= $2 AND ${notReplaced}
       AND NOT coalesce(r.replaces = $4 AND ${draftCorrection('r')}, false)))`,
    [tenant, from, to, replaces ?? null],
  );
  return rows;
}

async function leftOutOf(client: PoolClient, tenant: string, run: string | undefined, reason?: string): Promise<string[]> {
  if (run === undefined) return [];
  const { rows } = await client.query<{ employmentId: string }>(
    `SELECT l.employment_id AS "employmentId" FROM pay_run_left_out l
     JOIN pay_runs r ON r.tenant_id = l.tenant_id AND r.id = l.run_id
     WHERE l.tenant_id = $1 AND l.run_id = $2 AND ($3::text IS NULL OR (l.reason = $3 AND NOT ${yesTakenBack('l', 'r')}))`,
    [tenant, run, reason ?? null],
  );
  return rows.map(({ employmentId }) => employmentId);
}

async function correctedBy(client: PoolClient, tenant: string, id: string | undefined): Promise<string | undefined> {
  if (id === undefined) return undefined;
  const { rows } = await client.query<{ replaces: string }>(
    `SELECT r.replaces FROM pay_runs r WHERE r.tenant_id = $1 AND r.id = $2 AND ${draftCorrection('r')}`,
    [tenant, id],
  );
  return rows[0]?.replaces ?? id;
}

async function draftsOf(client: PoolClient, tenant: string, corrected: string): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT r.id FROM pay_runs r WHERE r.tenant_id = $1 AND r.replaces = $2 AND ${draftCorrection('r')}`,
    [tenant, corrected],
  );
  return rows.map(({ id }) => id);
}

async function throwAway(client: PoolClient, tenant: string, corrected: string): Promise<boolean> {
  const drafts = await draftsOf(client, tenant, corrected);
  await client.query('DELETE FROM pay_run_pays WHERE tenant_id = $1 AND run_id = ANY($2)', [tenant, drafts]);
  await client.query('DELETE FROM pay_run_left_out WHERE tenant_id = $1 AND run_id = ANY($2)', [tenant, drafts]);
  await client.query('DELETE FROM pay_runs WHERE tenant_id = $1 AND id = ANY($2)', [tenant, drafts]);
  return drafts.length > 0;
}

export function throwAwayCorrection(database: Database, actor: Actor, id: string): Promise<Refused | undefined> {
  const { tenant } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const notMine = await notAllowed(client, actor, 'pay.run');
    if (notMine) return notMine;
    const corrected = await correctedBy(client, tenant, id);
    if (corrected === id || !(await throwAway(client, tenant, corrected!))) {
      return refused('not_a_draft', 'only a correction that is not approved can be thrown away: look again');
    }
    return undefined;
  });
}

export function calculateRun(database: Database, actor: Actor, request: Calculation, on?: CalendarDate): Promise<Calculated | Refused> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const notMine = await notAllowed(client, actor, 'pay.run');
    if (notMine) return notMine;
    const replaces = await correctedBy(client, tenant, request.replaces);
    const notes = new Map((request.leaveOut ?? []).map(({ employmentId, note }) => [employmentId, note]));
    const elsewhere = (request.leaveOut ?? []).filter((one) => one.paidElsewhere).map(({ employmentId }) => employmentId);
    const before = await leftOutOf(client, tenant, replaces);
    if (elsewhere.some((employment) => !before.includes(employment))) {
      return refused('not_left_out', 'only someone the corrected run left out can stay out as paid another way');
    }
    const run = await assembled(client, tenant, request, on, replaces, [...notes.keys()], elsewhere);
    if ('refused' in run) return run;
    const paid = run.pays.map(({ employmentId }) => employmentId);
    const asked = { ...request, ...(replaces !== undefined && { replaces }) };
    const cover = refusedCover({ ...asked, paid }, await earlierRuns(client, tenant, asked));
    if (cover) return cover;
    if (replaces !== undefined && replaces !== request.replaces) await throwAway(client, tenant, replaces);
    else if (replaces !== undefined && (await draftsOf(client, tenant, replaces)).length) {
      return refused('not_current', 'a correction of this run is already waiting: open it');
    }
    const id = randomUUID();
    const { frequency, from, to, payDate } = request;
    await client.query(
      `INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date, replaces, without_hours, calculated_on,
         calculated_by, employer_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, (SELECT name FROM employer_names WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1))`,
      [tenant, id, frequency, from, to, payDate, replaces ?? null, run.withoutHours, run.on, user],
    );
    for (const { employmentId, pay, hoursIds, leaveIds, alternativeDates } of run.pays) {
      await client.query(
        `INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids, alternative_dates)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, employmentId, written(pay), hoursIds, leaveIds, alternativeDates],
      );
    }
    for (const { employmentId, reason } of run.leftOut) {
      await client.query('INSERT INTO pay_run_left_out (tenant_id, run_id, employment_id, reason, note) VALUES ($1, $2, $3, $4, $5)', [
        tenant,
        id,
        employmentId,
        reason,
        notes.get(employmentId) ?? null,
      ]);
    }
    return { id, withoutHours: run.withoutHours };
  });
}

type Waiting = { frequency: PayFrequency; from: string; to: string; payDate: string; calculatedOn: string; calculatedBy: string; withoutHours: string[]; replaces: string | null };

const comparable = ({ pays, withoutHours, leftOut }: Assembled) => ({
  leftOut: new Map(leftOut.map(({ employmentId, reason }) => [employmentId, reason])),
  withoutHours: [...withoutHours].sort(),
  pays: new Map(pays.map(({ employmentId, ...rest }) => [employmentId, readBack(written(rest))])),
});

async function storedRun(client: PoolClient, tenant: string, id: string, withoutHours: string[]): Promise<Assembled> {
  const { rows } = await client.query<{ employmentId: string; pay: string; hoursIds: string[]; leaveIds: string[]; alternativeDates: CalendarDate[] }>(
    `SELECT employment_id AS "employmentId", pay::text AS pay, hours_ids::text[] AS "hoursIds", leave_ids::text[] AS "leaveIds",
       alternative_dates::text[] AS "alternativeDates"
     FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2`,
    [tenant, id],
  );
  const left = await client.query<Assembled['leftOut'][number]>(
    'SELECT employment_id AS "employmentId", reason FROM pay_run_left_out WHERE tenant_id = $1 AND run_id = $2',
    [tenant, id],
  );
  return { pays: rows.map(({ pay, ...rest }) => ({ ...rest, pay: readBack(pay) })), withoutHours, leftOut: left.rows };
}

export function approveRun(
  database: Database,
  actor: Actor,
  id: string,
  answered: readonly Answered[] = [],
  confirmed: readonly string[] = [],
  notElsewhere: readonly string[] = [],
  unworked: readonly string[] = [],
): Promise<Refused | undefined> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const notMine = await notAllowed(client, actor, 'pay.approve');
    if (notMine) return notMine;
    const { rows } = await client.query<Waiting>(
      `SELECT r.pay_cycle AS frequency, r.period_from::text AS "from", r.period_to::text AS "to", r.pay_date::text AS "payDate",
         r.calculated_on::text AS "calculatedOn", r.calculated_by AS "calculatedBy",
         r.without_hours::text[] AS "withoutHours", r.replaces
       FROM pay_runs r
       WHERE r.tenant_id = $1 AND r.id = $2 AND ${notReplaced}
         AND NOT EXISTS (SELECT FROM pay_run_approvals a WHERE a.tenant_id = r.tenant_id AND a.run_id = r.id)`,
      [tenant, id],
    );
    const [waiting] = rows;
    if (!waiting) return refused('not_waiting', 'this run is not waiting for approval: look again');
    const { frequency, from, to, payDate, calculatedOn, calculatedBy, withoutHours, replaces } = waiting;
    const own = refusedOwnEntry({
      approver: user,
      enteredBy: calculatedBy,
      othersMayApprove: await othersMayApprove(client, actor, ['pay.approve']),
    });
    if (own) return own;
    const stored = await storedRun(client, tenant, id, withoutHours);
    const leftOut = stored.leftOut.map(({ employmentId }) => employmentId);
    if (!isDeepStrictEqual(new Set(confirmed), new Set(leftOut))) {
      return refused('unconfirmed', 'confirm by name each person who is left out of this run');
    }
    const takenIn = (await leftOutOf(client, tenant, replaces ?? undefined)).filter((employment) =>
      stored.pays.some(({ employmentId }) => employmentId === employment),
    );
    if (!isDeepStrictEqual(new Set(notElsewhere), new Set(takenIn))) {
      return refused('unasked', 'say for each person this correction takes in whether they were paid for the period another way');
    }
    const elsewhere = await leftOutOf(client, tenant, id, paidElsewhereReason);
    const now = await assembled(client, tenant, {
      frequency,
      from: parseDate(from),
      to: parseDate(to),
      payDate: parseDate(payDate),
    }, parseDate(calculatedOn), replaces ?? undefined, leftOut, elsewhere);
    if ('refused' in now || !isDeepStrictEqual(comparable(now), comparable(stored))) {
      return refused('changed', 'the records have changed since this was calculated: calculate it again');
    }
    const before = replaces === null ? [] : await paysAsPaid(client, tenant, replaces);
    const answers = answersFor(overpaidBy(stored.pays, before), answered);
    if ('refused' in answers) return answers;
    if (replaces !== null && answers.some(({ answer }) => answer === 'not-paid') && (await marksOf(client, tenant, replaces)).marks.paidOn !== null) {
      return refused('marked_paid', 'the run this one corrects is marked paid: either that date or the answer is wrong');
    }
    if (!isDeepStrictEqual(new Set(unworked), new Set(now.unworked.map(({ employmentId }) => employmentId)))) {
      return refused('unconfirmed_hours', 'confirm by name each person with no hours entered, or none on a day they usually work');
    }
    await client.query('INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry, approved_at) VALUES ($1, $2, $3, $4, clock_timestamp())', [
      tenant,
      id,
      user,
      calculatedBy === user,
    ]);
    await client.query(
      `INSERT INTO pay_run_overpayments (tenant_id, run_id, employment_id, answer, over_cents, paid)
       SELECT $1, $2, * FROM unnest($3::uuid[], $4::text[], $5::bigint[], $6::jsonb[])`,
      [
        tenant,
        id,
        answers.map(({ employmentId }) => employmentId),
        answers.map(({ answer }) => answer),
        answers.map(({ overCents }) => overCents.toString()),
        answers.map(({ answer, was }) => (answer === 'neither' ? written(figuresOf(was)) : null)),
      ],
    );
    await keepJournal(client, tenant, id);
    return undefined;
  });
}
