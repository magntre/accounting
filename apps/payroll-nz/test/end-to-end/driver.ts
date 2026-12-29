import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { Database } from '../../../../libs/database/src/database.ts';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Actor } from '../../src/access/actor.ts';
import { approveHours, listHours } from '../../src/hours/store.ts';
import { overpaidBy } from '../../src/runs/overpaid.ts';
import { readRun } from '../../src/runs/read.ts';
import { approveRun, calculateRun } from '../../src/runs/store.ts';
import { serverSettings } from '../../src/settings.ts';

const [command, tenant = '', user = '', ...rest] = process.argv.slice(2);
const actor: Actor = { tenant, user };
const calculatedOn = parseDate('2027-04-05');
const database = new Database(new pg.Pool(serverSettings(process.env)));

function done<T extends object | undefined>(result: T): Exclude<T, { refused: unknown }> {
  if (result && 'refused' in result) assert.fail(JSON.stringify(result));
  return result as Exclude<T, { refused: unknown }>;
}

async function work(hundredths: bigint, dates: string[]) {
  for (const text of dates) {
    const date = parseDate(text);
    const [current] = done(await listHours(database, actor, { from: date, to: date }));
    const id = randomUUID();
    await database.withTenant(tenant, (client) =>
      client.query(
        `INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds, entered_by)
         SELECT $1, $2, id, $3, $4, $5, 0, $6 FROM employments WHERE tenant_id = $1`,
        [tenant, id, date, current?.id ?? null, (hundredths * 36n).toString(), user],
      ),
    );
    done(await approveHours(database, actor, [id]));
  }
}

async function pay(from: string, to: string, payDate: string, replaces?: string) {
  const request = { frequency: 'weekly', from: parseDate(from), to: parseDate(to), payDate: parseDate(payDate) } as const;
  const calculation = { ...request, anniversaryDayInPeriod: false, ...(replaces && { replaces }) };
  const { id } = done(await calculateRun(database, actor, calculation, calculatedOn));
  const { unworked, pays, corrected } = done(await readRun(database, actor, id));
  const answered = [...overpaidBy(pays, corrected).keys()].map((employmentId) => ({ employmentId, answer: 'not-paid' as const }));
  done(await approveRun(database, actor, id, answered, [], [], unworked.map(({ employmentId }) => employmentId)));
  console.log(id);
}

try {
  if (command === 'worked') {
    const [hundredths = '', ...dates] = rest;
    await work(BigInt(hundredths), dates);
  } else {
    assert.equal(command, 'pay');
    const [from = '', to = '', payDate = '', replaces] = rest;
    await pay(from, to, payDate, replaces);
  }
} finally {
  await database.close();
}
