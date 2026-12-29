import type { PoolClient } from 'pg';
import { addDays, parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { CalculatedPay, PartDay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { PaymentKind } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import type { Away, Declared, Employed, RunFacts, Taken, Terms, Worked } from './assemble.ts';
import { recordedEarned, recordedTaken, uncounted, type LeaveKind, type PaidElsewhere, type Past } from './past.ts';
import { replacedRun } from './standing.ts';
import { extraCentsOf, type Figures } from './overpaid.ts';
import { readBack } from './stored.ts';
import { isPaidByTheDay, takenBy } from './paid-leave.ts';
import { leaveRulesFor } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';

type Dated<T, K extends keyof T> = Omit<T, K> & Record<K, string>;

const ordinaryOf = ({ gross, extraCents }: Figures) => gross.minor - extraCents;

type PaidRun = {
  periodFrom: string;
  periodTo: string;
  paidOn: string;
  pay: string;
  paid: string | null;
  hoursIds: string[];
  leaveIds: string[];
};

export function pastRunOf({ periodFrom, periodTo, paidOn, pay, paid, hoursIds, leaveIds }: PaidRun): Past['runs'][number] {
  const { gross, lines } = readBack<CalculatedPay>(pay);
  return {
    periodFrom: parseDate(periodFrom),
    periodTo: parseDate(periodTo),
    paidOn: parseDate(paidOn),
    grossCents: gross.minor,
    ...(paid !== null && { taxedOrdinaryCents: ordinaryOf(readBack<Figures>(paid)) }),
    extraCents: extraCentsOf(readBack<CalculatedPay>(pay)),
    recordIds: [...hoursIds, ...leaveIds],
    leaveDays: lines.flatMap((line) => (line.kind === 'leave' && line.takenOn && line.amount.minor > 0n ? [line.takenOn] : [])),
  };
}

export async function runFacts(client: PoolClient, tenant: string, from: CalendarDate, to: CalendarDate, on?: CalendarDate): Promise<RunFacts> {
  const rows = async <T>(text: string, values: unknown[] = [tenant]) => (await client.query(text, values)).rows as T[];
  const [employer] = await rows<{ today: string; switches: string | null }>(
    `SELECT (now() AT TIME ZONE e.time_zone)::date::text AS today, s.switches_on::text AS switches
     FROM employers e LEFT JOIN switches s ON s.tenant_id = e.tenant_id WHERE e.tenant_id = $1`,
  );
  const employments = await rows<{ id: string; person: string; employee: string; role: string; starts: string; ends: string | null; born: string; continues: boolean }>(
    `SELECT m.id, e.id AS person, e.code AS employee, m.role, m.starts::text AS starts, m.ends::text AS ends, e.born::text AS born,
       m.continues_id IS NOT NULL AS continues
     FROM employments m JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE m.tenant_id = $1 ORDER BY e.code, m.starts, m.role`,
  );
  const terms = await rows<{ employmentId: string; dated: string; rate: string; overtimeRate: string | null; ratePer: string; payCycle: Terms['payCycle']; workPattern: string; holidayRegion: Terms['holidayRegion']; weekDays: number | null; daySeconds: number | null; agreedBy: string | null; agreedOn: string | null }>(
    `SELECT employment_id AS "employmentId", dated::text AS dated, rate_cents::text AS rate, rate_per AS "ratePer",
       overtime_rate_cents::text AS "overtimeRate", pay_cycle AS "payCycle", work_pattern AS "workPattern", holiday_region AS "holidayRegion", week_day_hundredths AS "weekDays",
       day_seconds AS "daySeconds", agreed_by AS "agreedBy", agreed_on::text AS "agreedOn" FROM current_terms WHERE tenant_id = $1`,
  );
  const answers = await rows<{ employmentId: string; date: string; working: boolean; seconds: number | null; average: boolean; overtime: number | null; partDay: PartDay | null }>(
    `SELECT d.employment_id AS "employmentId", d.day::text AS date, d.working, d.pay_seconds AS seconds,
       d.average_pay AS average, d.overtime_seconds AS overtime, d.part_day AS "partDay"
     FROM working_day_answers d
     WHERE d.tenant_id = $1 AND d.day BETWEEN $2::date - $4::int AND $3
       AND NOT EXISTS (SELECT FROM working_day_answers n WHERE n.tenant_id = d.tenant_id AND n.replaces = d.id)`,
    [tenant, from, to, longestHolidayDays + longestPeriodDays],
  );
  const declarations = await rows<Dated<Declared, 'received'> & { person: string; esct: string | null }>(
    `SELECT employee_id AS person, received::text AS received, tax_code AS "taxCode", kiwisaver, kiwisaver_rate AS rate,
       esct_cents::text AS esct FROM declarations WHERE tenant_id = $1`,
  );
  const current = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', columns: string) =>
    `SELECT r.id, r.employment_id AS "employmentId", r.${day}::text AS date, ${columns},
       EXISTS (SELECT FROM ${records}_approvals a WHERE a.tenant_id = r.tenant_id AND a.${records}_id = r.id) AS approved
     FROM ${records} r
     WHERE r.tenant_id = $1 AND r.${day} BETWEEN $2 AND $3
       AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)
     ORDER BY r.${day}`;
  const hours = await rows<{ id: string; employmentId: string; date: string; ordinary: number; overtime: number; approved: boolean }>(
    current('hours', 'worked_on', 'r.ordinary_seconds AS ordinary, r.overtime_seconds AS overtime'),
    [tenant, from, to],
  );
  const leave = await rows<Dated<Away, 'date'> & { employmentId: string; length: number }>(current('leave', 'taken_on', 'r.kind, r.taken_seconds AS length'), [tenant, from, to]);

  const averaging = answers.filter(({ average }) => average).map(({ employmentId }) => employmentId);
  const holidaying = leave.filter(({ kind, length }) => kind === 'annual' && length > 0).map(({ employmentId }) => employmentId);
  const leaving = employments.filter(({ ends }) => ends !== null && ends >= from && ends <= to).map(({ id }) => id);
  const staying = [...new Set([...averaging, ...holidaying])].filter((id) => !leaving.includes(id));
  const stayingPast = await pastOf(rows, tenant, from, current, staying, holidaying.length ? longestHolidayDays : 0);
  const leavingPast = await pastOf(rows, tenant, from, current, leaving, longestEntitlementDays);
  const past = (id: string) => (leaving.includes(id) ? leavingPast(id) : stayingPast(id));
  const agreements = await rows<{ employmentId: string; agreedOn: string | null }>(
    `SELECT a.employment_id AS "employmentId", a.agreed_on::text AS "agreedOn" FROM holiday_pay_agreements a
     WHERE a.tenant_id = $1
       AND NOT EXISTS (SELECT FROM holiday_pay_agreements n WHERE n.tenant_id = a.tenant_id AND n.replaces = a.id)`,
  );
  const unpaid = await rows<{ employmentId: string }>(
    `SELECT DISTINCT r.employment_id AS "employmentId" FROM leave r
     WHERE r.tenant_id = $1 AND r.employment_id = ANY($2) AND r.kind = 'unpaid' AND r.taken_seconds > 0
       AND NOT EXISTS (SELECT FROM leave n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)
     UNION SELECT employment_id FROM opening_leave
     WHERE tenant_id = $1 AND employment_id = ANY($2) AND unpaid_weeks_agreed + unpaid_weeks_other > 0`,
    [tenant, [...holidaying, ...leaving]],
  );

  const openingLeave = await rows<{
    employmentId: string;
    sickSince: string | null;
    sickHundredths: number | null;
    alternativeHundredths: number;
    annualSince: string | null;
    annualHundredths: number | null;
    advanceHundredths: number;
  }>(
    `SELECT employment_id AS "employmentId", sick_since::text AS "sickSince", sick_hundredths AS "sickHundredths",
       alternative_hundredths AS "alternativeHundredths", annual_since::text AS "annualSince",
       annual_hundredths AS "annualHundredths", advance_hundredths AS "advanceHundredths"
     FROM opening_leave WHERE tenant_id = $1`,
  );
  const taking = [...leave.filter(({ kind }) => isPaidByTheDay(kind) || kind === 'annual').map(({ employmentId }) => employmentId), ...leaving];
  const taken = taking.length ? await takenElsewhere(rows, tenant, from, to, taking) : [];

  const unpaidHere = await rows<{
    employmentId: string;
    from: string;
    to: string;
    holidays: ('annual' | 'alternative')[];
    entered: { date: CalendarDate; kind: LeaveKind }[];
    record: string | null;
    waiting: boolean;
  }>(
    `SELECT l.employment_id AS "employmentId", r.period_from::text AS "from", r.period_to::text AS "to",
       ARRAY(SELECT DISTINCT v.kind FROM leave v
         WHERE v.tenant_id = l.tenant_id AND v.employment_id = l.employment_id AND v.kind IN ('annual', 'alternative')
           AND v.taken_on BETWEEN r.period_from AND r.period_to AND v.taken_seconds > 0
           AND NOT EXISTS (SELECT FROM leave n WHERE n.tenant_id = v.tenant_id AND n.replaces = v.id)) AS holidays,
       COALESCE((SELECT json_agg(json_build_object('date', v.taken_on, 'kind', v.kind)) FROM leave v
         WHERE v.tenant_id = l.tenant_id AND v.employment_id = l.employment_id AND v.kind NOT IN ('annual', 'unpaid')
           AND v.taken_on BETWEEN r.period_from AND r.period_to AND v.taken_seconds > 0
           AND EXISTS (SELECT FROM leave_approvals g WHERE g.tenant_id = v.tenant_id AND g.leave_id = v.id)
           AND NOT EXISTS (SELECT FROM leave n WHERE n.tenant_id = v.tenant_id AND n.replaces = v.id)), '[]') AS entered,
       EXISTS (SELECT FROM leave v
         WHERE v.tenant_id = l.tenant_id AND v.employment_id = l.employment_id AND v.kind = 'alternative'
           AND v.taken_on BETWEEN r.period_from AND r.period_to AND v.taken_seconds > 0
           AND NOT EXISTS (SELECT FROM leave_approvals g WHERE g.tenant_id = v.tenant_id AND g.leave_id = v.id)
           AND NOT EXISTS (SELECT FROM leave n WHERE n.tenant_id = v.tenant_id AND n.replaces = v.id)) AS waiting,
       (SELECT e.record::text FROM pay_elsewhere e
         WHERE e.tenant_id = l.tenant_id AND e.employment_id = l.employment_id
           AND e.period_from = r.period_from AND e.period_to = r.period_to
           AND NOT EXISTS (SELECT FROM pay_elsewhere n WHERE n.tenant_id = e.tenant_id AND n.replaces = e.id)) AS record
     FROM pay_run_left_out l
     JOIN pay_runs r ON r.tenant_id = l.tenant_id AND r.id = l.run_id
     JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
     WHERE l.tenant_id = $1 AND (r.period_to < $2 OR (r.period_from = $2 AND r.period_to = $3)) AND NOT ${replacedRun('r')}
       AND NOT EXISTS (SELECT FROM pay_run_pays p
         JOIN pay_runs o ON o.tenant_id = p.tenant_id AND o.id = p.run_id
         JOIN pay_run_approvals b ON b.tenant_id = o.tenant_id AND b.run_id = o.id
         WHERE p.tenant_id = l.tenant_id AND p.employment_id = l.employment_id
           AND o.period_from <= r.period_to AND o.period_to >= r.period_from AND NOT ${replacedRun('o')})
     ORDER BY r.period_from`,
    [tenant, from, to],
  );
  const across = await rows<{ employmentId: string; from: string; to: string }>(
    `SELECT e.employment_id AS "employmentId", e.period_from::text AS "from", e.period_to::text AS "to" FROM pay_elsewhere e
     WHERE e.tenant_id = $1 AND e.record IS NOT NULL AND e.period_from <= $3 AND e.period_to >= $2
       AND NOT (e.period_from = $2 AND e.period_to = $3)
       AND NOT EXISTS (SELECT FROM pay_elsewhere n WHERE n.tenant_id = e.tenant_id AND n.replaces = e.id)`,
    [tenant, from, to],
  );
  const gaps = unpaidHere.map(({ record, ...gap }) => ({ ...gap, elsewhere: record === null ? undefined : readBack<PaidElsewhere>(record) }));
  return {
    today: on ?? parseDate(employer!.today),
    switchesOn: employer!.switches ? parseDate(employer!.switches) : undefined,
    employments: employments.map(({ id, person, employee, role, starts, ends, born, continues }): Employed => ({
      id,
      employee,
      role,
      starts: parseDate(starts),
      ends: ends ? parseDate(ends) : null,
      bornOn: parseDate(born),
      continues,
      openingLeave: openingLeave
        .filter((one) => one.employmentId === id)
        .map(({ sickSince, sickHundredths, alternativeHundredths, annualSince, annualHundredths, advanceHundredths }) => ({
          annualSince: annualSince === null ? null : parseDate(annualSince),
          annualHundredths: annualHundredths === null ? null : BigInt(annualHundredths),
          advanceHundredths: BigInt(advanceHundredths),
          sickSince: sickSince === null ? null : parseDate(sickSince),
          sickHundredths: sickHundredths === null ? null : BigInt(sickHundredths),
          alternativeHundredths: BigInt(alternativeHundredths),
        }))[0],
      holidayPayAgreedOn: agreements
        .filter((one) => one.employmentId === id)
        .map(({ agreedOn }) => (agreedOn === null ? null : parseDate(agreedOn)))[0],
      hasUnpaidLeave: unpaid.some((one) => one.employmentId === id),
      taken: [...taken.flatMap((one) => (one.employmentId === id ? one.taken : [])), ...recordedTaken(gaps, id)],
      earned: [...taken.flatMap((one) => (one.employmentId === id ? one.earned : [])), ...recordedEarned(gaps, id)],
      terms: terms
        .filter((one) => one.employmentId === id)
        .map(({ dated, rate, overtimeRate, ratePer, payCycle, workPattern, holidayRegion, weekDays, daySeconds, agreedBy, agreedOn }) => ({
          dated: parseDate(dated),
          rateCents: BigInt(rate),
          ...(overtimeRate !== null && { overtimeRateCents: BigInt(overtimeRate) }),
          ratePer,
          payCycle,
          workPattern,
          holidayRegion,
          ...(weekDays !== null && {
            agreedWeek: {
              daysInHundredths: BigInt(weekDays),
              daySeconds: daySeconds === null ? null : BigInt(daySeconds),
              agreedBy: agreedBy!,
              agreedOn: parseDate(agreedOn!),
            },
          }),
        })),
      declarations: declarations
        .filter((one) => one.person === person)
        .map(({ received, taxCode, kiwisaver, rate, esct }) => ({
          received: parseDate(received),
          taxCode,
          kiwisaver,
          rate,
          esctCents: esct === null ? null : BigInt(esct),
        })),
      hours: hours
        .filter((one) => one.employmentId === id)
        .map(({ id: record, date, ordinary, overtime, approved }): Worked => ({
          id: record,
          date: parseDate(date),
          ordinarySeconds: BigInt(ordinary),
          overtimeSeconds: BigInt(overtime),
          approved,
        })),
      leave: leave
        .filter((one) => one.employmentId === id)
        .map(({ id: record, date, kind, approved, length }) => ({ id: record, date: parseDate(date), kind, approved, seconds: BigInt(length) })),
      answers: new Map(
        answers
          .filter((one) => one.employmentId === id)
          .map(({ date, working, seconds, average, overtime, partDay }) => [
            parseDate(date),
            {
              working,
              average,
              ...(seconds !== null && { seconds: BigInt(seconds) }),
              ...(overtime !== null && { overtimeSeconds: BigInt(overtime) }),
              ...(partDay !== null && { partDay }),
            },
          ]),
      ),
      paidAcross: across
        .filter((one) => one.employmentId === id)
        .map((one) => ({ from: parseDate(one.from), to: parseDate(one.to) }))[0],
      paidElsewhere: gaps.some((one) => one.employmentId === id && one.from === from && one.to === to && one.elsewhere),
      past: {
        ...past(id),
        leftOut: gaps
          .filter((one) => one.employmentId === id && one.to < from)
          .map(({ from: first, to: last, holidays, elsewhere, waiting }) => ({
            from: parseDate(first),
            to: parseDate(last),
            holidays: elsewhere ? uncounted(holidays, elsewhere, waiting) : holidays,
            ...(elsewhere && { elsewhere }),
          })),
      },
    })),
  };
}

type Rows = <T>(text: string, values?: unknown[]) => Promise<T[]>;

async function takenElsewhere(rows: Rows, tenant: string, from: CalendarDate, to: CalendarDate, employmentIds: string[]) {
  const runs = await rows<{ employmentId: string; periodFrom: string; periodTo: string; pay: string; earned: string[] }>(
    `SELECT DISTINCT ON (p.employment_id, r.period_from, r.period_to)
       p.employment_id AS "employmentId", r.period_from::text AS "periodFrom", r.period_to::text AS "periodTo",
       p.pay::text AS pay, p.alternative_dates::text[] AS earned
     FROM pay_run_pays p
     JOIN pay_runs r ON r.tenant_id = p.tenant_id AND r.id = p.run_id
     JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
     WHERE p.tenant_id = $1 AND (r.period_to < $2 OR r.period_from > $3) AND p.employment_id = ANY($4)
     ORDER BY p.employment_id, r.period_from, r.period_to, a.approved_at DESC`,
    [tenant, from, to, employmentIds],
  );
  return runs.map(({ employmentId, periodFrom, periodTo, pay, earned }) => ({
    employmentId,
    earned: earned.map(parseDate),
    taken: readBack<CalculatedPay>(pay).lines.flatMap((line) => takenBy(line, parseDate(periodFrom), parseDate(periodTo))),
  }));
}
type Current = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', columns: string) => string;

const longestPeriodDays = 31;
const longestHolidayDays = 92;
const longestEntitlementDays = 366;

async function pastOf(
  rows: Rows,
  tenant: string,
  from: CalendarDate,
  current: Current,
  employmentIds: string[],
  extraDays: number,
): Promise<(employmentId: string) => Omit<Past, 'leftOut'>> {
  if (!employmentIds.length) return () => ({ opening: [], openingDays: [], runs: [], records: [] });
  const { dailyPayWindowDays } = leaveRulesFor({ employedSince: from, leavePayPeriodStartsOn: from });
  const since = addDays(from, -dailyPayWindowDays - extraDays);
  const range = [tenant, since, addDays(from, -1), employmentIds];
  const withWholePeriods = [tenant, addDays(since, -longestPeriodDays), addDays(from, -1), employmentIds];
  const opening = await rows<{
    employmentId: string;
    periodStart: string;
    periodEnd: string;
    earnedOn: string;
    kind: PaymentKind;
    amount: string;
    contractual: boolean;
    regular: boolean;
  }>(
    `SELECT employment_id AS "employmentId", period_start::text AS "periodStart", period_end::text AS "periodEnd",
       earned_on::text AS "earnedOn", kind, amount_cents::text AS amount, contractual, regular
     FROM opening_pay WHERE tenant_id = $1 AND period_end BETWEEN $2 AND $3 AND employment_id = ANY($4)`,
    range,
  );
  const openingDays = await rows<{ employmentId: string; date: string }>(
    `SELECT employment_id AS "employmentId", worked_on::text AS date FROM opening_days
     WHERE tenant_id = $1 AND worked_on BETWEEN $2 AND $3 AND employment_id = ANY($4)`,
    withWholePeriods,
  );
  const runs = await rows<PaidRun & { employmentId: string }>(
    `SELECT p.employment_id AS "employmentId", r.period_from::text AS "periodFrom", r.period_to::text AS "periodTo",
       r.pay_date::text AS "paidOn", p.pay::text AS pay, o.paid::text AS paid,
       p.hours_ids::text[] AS "hoursIds", p.leave_ids::text[] AS "leaveIds"
     FROM pay_run_pays p
     JOIN pay_runs r ON r.tenant_id = p.tenant_id AND r.id = p.run_id
     JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
     LEFT JOIN pay_run_overpayments o ON o.tenant_id = p.tenant_id AND o.run_id = p.run_id AND o.employment_id = p.employment_id
     WHERE p.tenant_id = $1 AND r.period_to BETWEEN $2 AND $3 AND p.employment_id = ANY($4)
       AND NOT ${replacedRun('r')}`,
    range,
  );
  const records = await rows<{ employmentId: string; id: string; date: string; overtime: boolean }>(
    `SELECT id, "employmentId", date, overtime FROM (
       SELECT id, "employmentId", date, overtime > 0 AS overtime
         FROM (${current('hours', 'worked_on', 'r.ordinary_seconds + r.overtime_seconds AS length, r.overtime_seconds AS overtime')}) h
         WHERE length > 0
       UNION ALL SELECT id, "employmentId", date, false FROM (${current('leave', 'taken_on', "r.taken_seconds AS length, r.kind")}) l
         WHERE length > 0 AND kind <> 'unpaid'
     ) worked WHERE "employmentId" = ANY($4)`,
    withWholePeriods,
  );
  const byEmployment = <T extends { employmentId: string }>(all: T[]) => Map.groupBy(all, (one) => one.employmentId);
  const [openingOf, daysOf, runsOf, recordsOf] = [
    byEmployment(opening),
    byEmployment(openingDays),
    byEmployment(runs),
    byEmployment(records),
  ] as const;
  return (id) => {
    return {
      opening: (openingOf.get(id) ?? []).map(({ periodStart, periodEnd, earnedOn, kind, amount, contractual, regular }) => ({
        periodStart: parseDate(periodStart),
        periodEnd: parseDate(periodEnd),
        earnedOn: parseDate(earnedOn),
        kind,
        amountCents: BigInt(amount),
        contractual,
        regular,
      })),
      openingDays: (daysOf.get(id) ?? []).map(({ date }) => parseDate(date)),
      runs: (runsOf.get(id) ?? []).map(pastRunOf),
      records: (recordsOf.get(id) ?? []).map(({ id: record, date, overtime }) => ({ id: record, date: parseDate(date), overtime })),
    };
  };
}
