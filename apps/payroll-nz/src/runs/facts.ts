import type { PoolClient } from 'pg';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Away, Declared, Employed, RunFacts, Terms, Worked } from './assemble.ts';

type Dated<T, K extends keyof T> = Omit<T, K> & Record<K, string>;

export async function runFacts(client: PoolClient, tenant: string, from: CalendarDate, to: CalendarDate, on?: CalendarDate): Promise<RunFacts> {
  const rows = async <T>(text: string, values: unknown[] = [tenant]) => (await client.query(text, values)).rows as T[];
  const [employer] = await rows<{ today: string; switches: string | null }>(
    `SELECT (now() AT TIME ZONE e.time_zone)::date::text AS today, s.switches_on::text AS switches
     FROM employers e LEFT JOIN switches s ON s.tenant_id = e.tenant_id WHERE e.tenant_id = $1`,
  );
  const employments = await rows<{ id: string; person: string; employee: string; role: string; starts: string; ends: string | null; born: string }>(
    `SELECT m.id, e.id AS person, e.code AS employee, m.role, m.starts::text AS starts, m.ends::text AS ends, e.born::text AS born
     FROM employments m JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE m.tenant_id = $1 ORDER BY e.code, m.starts, m.role`,
  );
  const terms = await rows<{ employmentId: string; dated: string; rate: string; ratePer: string; payCycle: Terms['payCycle']; workPattern: string }>(
    `SELECT employment_id AS "employmentId", dated::text AS dated, rate_cents::text AS rate, rate_per AS "ratePer",
       pay_cycle AS "payCycle", work_pattern AS "workPattern" FROM terms WHERE tenant_id = $1`,
  );
  const answers = await rows<{ employmentId: string; date: string; working: boolean }>(
    `SELECT d.employment_id AS "employmentId", d.day::text AS date, d.working FROM working_day_answers d
     WHERE d.tenant_id = $1 AND d.day BETWEEN $2::date - 7 AND $3
       AND NOT EXISTS (SELECT FROM working_day_answers n WHERE n.tenant_id = d.tenant_id AND n.replaces = d.id)`,
    [tenant, from, to],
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
    current('hours', 'worked_on', 'r.ordinary_hundredths AS ordinary, r.overtime_hundredths AS overtime'),
    [tenant, from, to],
  );
  const leave = await rows<Dated<Away, 'date'> & { employmentId: string }>(current('leave', 'taken_on', 'r.kind'), [tenant, from, to]);

  return {
    today: on ?? parseDate(employer!.today),
    switchesOn: employer!.switches ? parseDate(employer!.switches) : undefined,
    employments: employments.map(({ id, person, employee, role, starts, ends, born }): Employed => ({
      id,
      employee,
      role,
      starts: parseDate(starts),
      ends: ends ? parseDate(ends) : null,
      bornOn: parseDate(born),
      terms: terms
        .filter((one) => one.employmentId === id)
        .map(({ dated, rate, ratePer, payCycle, workPattern }) => ({
          dated: parseDate(dated),
          rateCents: BigInt(rate),
          ratePer,
          payCycle,
          workPattern,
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
          ordinaryHundredths: BigInt(ordinary),
          overtimeHundredths: BigInt(overtime),
          approved,
        })),
      leave: leave
        .filter((one) => one.employmentId === id)
        .map(({ id: record, date, kind, approved }) => ({ id: record, date: parseDate(date), kind, approved })),
      answers: new Map(answers.filter((one) => one.employmentId === id).map((one) => [parseDate(one.date), one.working])),
    })),
  };
}
