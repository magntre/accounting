import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { readFacts } from '../../../../libs/database/src/check.ts';
import { Database } from '../../../../libs/database/src/database.ts';
import { addDays, parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { roles } from '../../src/access/permissions.ts';
import { run } from '../../src/commands.ts';
import { parseCsv } from '../../src/csv.ts';
import { zipper } from '../../../../libs/database/src/export/zip.ts';
import { readCsv } from '../../src/export/load.ts';
import { plainFiles } from '../../src/export/plain.ts';
import { plainParts } from '../../../../libs/database/src/export/plain.ts';
import { judge } from '../../src/database/check.ts';
import { approveHours, enterHours, listHours } from '../../src/hours/store.ts';
import { leaveKinds } from '../../src/leave-days/rules.ts';
import { approveLeave, enterLeave, listLeave } from '../../src/leave-days/store.ts';
import { loadMigrations } from '../../src/database/migrations.ts';
import { exportedTables, leftOutTables } from '../../src/export/export.ts';
import { termsColumns } from '../../src/terms/file.ts';
import { importTerms } from '../../src/terms/store.ts';
import { bornSinceFor, touchedRuns } from '../../src/records/born.ts';
import { readBetween } from '../../src/records/rests.ts';
import { importEmployees, listEmployees } from '../../src/employees/store.ts';
import { importEmployments, listEmployments, paidAfter } from '../../src/employments/store.ts';
import { journalId } from '../../src/journal/id.ts';
import { sendAgain, sendJournals } from '../../src/journal/send.ts';
import { keepMissingJournals, recordLost } from '../../src/journal/store.ts';
import type { Answer, Posting } from '../../src/journal/posting.ts';
import { entries } from './export-zip.ts';
import { changedRuns, listRuns, readRun } from '../../src/runs/read.ts';
import { markRun } from '../../src/runs/marks.ts';
import { readElsewhere, recordElsewhere } from '../../src/runs/elsewhere.ts';
import { takenBackReason } from '../../src/runs/standing.ts';
import { approveRun, calculateRun, throwAwayCorrection } from '../../src/runs/store.ts';
import { runFacts } from '../../src/runs/facts.ts';
import { averageOf } from '../../src/runs/past.ts';
import { holidayPayAgreement, recordHolidayPayAgreement } from '../../src/holiday-pay-agreements/store.ts';
import { answerWorkingDay, workingDay } from '../../src/working-days/store.ts';
import { exportCommand } from '../../src/export/command.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => `postgres://${user}@postgres:5432/${database}`;
const insecure = { PAYROLL_NZ_INSECURE_DATABASE_CONNECTION: '1' };
const [mine, theirs, paying] = [randomUUID(), randomUUID(), randomUUID()];

let server: Database;
let owner: Database;

async function admin(text: string) {
  const client = new pg.Client(at('postgres', 'postgres'));
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

async function ran(argv: string[], role: 'server' | 'migrator' = 'server', database = name) {
  const lines: string[] = [];
  const setting = role === 'server' ? 'PAYROLL_NZ_DATABASE' : 'PAYROLL_NZ_MIGRATOR_DATABASE';
  const env = { ...insecure, [setting]: at(`payroll_nz_${role}`, database) };
  const status = await run(argv, env, { read: async () => '', say: (line) => lines.push(line), warn: (line) => lines.push(line) });
  return { status, last: lines.at(-1) };
}

const setup = (tenant: string, zone: string) => ran(['setup', '--tenant', tenant, '--time-zone', zone]);
const all = (database: Database, tenant: string, text: string, values: unknown[] = []) =>
  database.withTenant(tenant, async (client) => (await client.query(text, values)).rows);

before(async () => {
  await admin(`CREATE DATABASE ${name} OWNER payroll_nz_migrator`);
  const migrated = await ran(['migrate'], 'migrator');
  assert.equal(migrated.status, 0, migrated.last);
  server = new Database(new pg.Pool({ connectionString: at('payroll_nz_server') }));
  owner = new Database(new pg.Pool({ connectionString: at('payroll_nz_migrator') }));
});

after(async () => {
  await server?.close();
  await owner?.close();
  await admin(`DROP DATABASE ${name}`);
});

async function approveAsRead(...[database, actor, run, answered, leftOut, notElsewhere]: Parameters<typeof approveRun>) {
  const shown = await readRun(database, actor, run);
  assert.ok('run' in shown);
  return approveRun(database, actor, run, answered, leftOut, notElsewhere, shown.unworked.map(({ employmentId }) => employmentId));
}

test('the migrated database passes the check as the server, and not as its owner', async () => {
  assert.deepEqual(await ran(['check']), { status: 0, last: 'check passed' });
  assert.match(judge(await owner.read(readFacts), loadMigrations()).join('\n'), /the role owns employers/);
});

test('a command does nothing on a database that fails the check', async () => {
  const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_migrator') };
  const argv = ['setup', '--tenant', theirs, '--time-zone', 'UTC'];
  assert.equal(await run(argv, env, { read: async () => '', say: () => {}, warn: () => {} }), 3);
  assert.deepEqual(await all(server, theirs, 'SELECT * FROM employers'), []);
});

test('an employer is set up once, and only the same setup may be repeated', async () => {
  assert.deepEqual(await setup(mine, 'pacific/auckland'), { status: 0, last: 'the employer is set up' });
  assert.deepEqual(await setup(mine, 'Pacific/Auckland'), { status: 0, last: 'the employer was already set up like this' });
  assert.deepEqual(await setup(mine, 'Pacific/Chatham'), {
    status: 2,
    last: 'the employer is already set up with the time zone Pacific/Auckland',
  });
  assert.equal((await setup(theirs, 'Nowhere/Else')).status, 2);
  assert.equal((await setup('not-a-tenant', 'Pacific/Auckland')).status, 2);
});

test('row-level security alone hides another tenant and takes nothing in its name', async () => {
  for (const database of [server, owner]) {
    assert.deepEqual(await all(database, theirs, 'SELECT * FROM employers'), []);
  }
  assert.equal((await all(server, mine, 'SELECT * FROM employers')).length, 1);
  const insert = "INSERT INTO employers (tenant_id, time_zone) VALUES ($1, 'UTC')";
  await assert.rejects(all(server, mine, insert, [theirs]), /row-level security/);
});

test('an employer is never changed or removed, even by the owner', async () => {
  for (const statement of ["UPDATE employers SET time_zone = 'UTC'", 'DELETE FROM employers']) {
    await assert.rejects(all(server, mine, statement), /permission denied/, statement);
    await assert.rejects(all(owner, mine, statement), /is not allowed/, statement);
  }
  await assert.rejects(all(owner, mine, 'TRUNCATE employers CASCADE'), /TRUNCATE on employers is not allowed/);
});

const header = 'employee,name,born,ird_number,ird_last_digits,ird_reference,bank_account,bank_last_digits,bank_reference';
const aroha = 'E1,"Example, Aroha",1990-05-05,given-and-valid,123,ird:abc,not-given,none,none';
const wiremu = 'E2,Wiremu Example,1985-01-20,not-given,none,none,given-and-valid,4567,pay:def';

async function imported(tenant: string, ...rows: string[]) {
  return importedBy('operator', tenant, rows);
}

async function importedBy(by: string, tenant: string, rows: string[]) {
  const lines: string[] = [];
  const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
  const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
  const read = async () => [header, ...rows].join('\n');
  const status = await run(['employees', 'import', '--tenant', tenant, '--by', by], env, { ...output, read });
  return { status, last: lines.at(-1) };
}

const listed = (tenant: string) => ran(['employees', 'list', '--tenant', tenant]);
const count = async (tenant: string, table: string) =>
  (await all(server, tenant, `SELECT count(*)::int AS n FROM ${table}`))[0].n;

test('employees are imported all or none, and repeating the file changes nothing', async () => {
  assert.deepEqual(await imported(theirs, aroha), { status: 2, last: 'set up the employer first' });
  assert.equal((await imported(mine, aroha, wiremu.replace('4567', '45678'))).status, 2);
  for (const by of ['', 'x'.repeat(101)]) {
    assert.equal((await importedBy(by, mine, [aroha])).status, 2, by);
  }
  assert.equal(await count(mine, 'employees'), 0);
  assert.deepEqual(await imported(mine, aroha, wiremu), { status: 0, last: 'added 2, changed 0, unchanged 0' });
  assert.deepEqual(await imported(mine, aroha, wiremu), { status: 0, last: 'added 0, changed 0, unchanged 2' });
  assert.equal(await count(mine, 'imports'), 1);
  assert.equal((await listed(mine)).last, wiremu);
});

test('a changed name or number is recorded by column, and a date of birth never changes', async () => {
  assert.equal((await imported(mine, aroha.replace('1990', '1991'))).status, 2);
  assert.deepEqual(await all(server, mine, "SELECT born::text FROM employees WHERE code = 'E1'"), [{ born: '1990-05-05' }]);
  assert.deepEqual(await imported(mine, aroha.replace('123', '321')), { status: 0, last: 'added 0, changed 1, unchanged 0' });
  const changes = "SELECT changed FROM employee_events WHERE kind = 'employee-changed' ORDER BY cardinality(changed)";
  assert.deepEqual(await all(server, mine, changes), [{ changed: ['ird_last_digits'] }]);
  const renamed = wiremu.replace('Wiremu', 'Wiri').replace('4567,pay:def', '7654,pay:ghi');
  assert.equal((await imported(mine, renamed)).status, 0);
  assert.deepEqual((await all(server, mine, changes))[1], { changed: ['name', 'bank_last_digits', 'bank_reference'] });
});

test('another tenant sees no employees, and the records cannot be removed or rewritten', async () => {
  assert.equal(await count(theirs, 'replaced_values'), 0);
  for (const table of ['employees', 'imports', 'employee_events']) {
    assert.equal(await count(theirs, table), 0, table);
    await assert.rejects(all(server, mine, `DELETE FROM ${table}`), /permission denied/, table);
    await assert.rejects(all(owner, mine, `DELETE FROM ${table}`), /is not allowed/, table);
  }
  for (const set of ["code = 'E9'", 'id = gen_random_uuid()']) {
    await assert.rejects(all(owner, mine, `UPDATE employees SET ${set}`), /is not allowed/, set);
  }
  await assert.rejects(all(server, mine, "UPDATE employees SET born = '2000-01-01'"), /only where the old one is kept/);
  await assert.rejects(all(owner, mine, "UPDATE imports SET imported_by = 'someone'"), /is not allowed/);
  await assert.rejects(all(owner, mine, "UPDATE employee_events SET changed = '{}'"), /is not allowed/);
  for (const table of ['employees', 'imports', 'employee_events', 'replaced_values']) {
    await assert.rejects(all(owner, mine, `TRUNCATE ${table} CASCADE`), new RegExp(`TRUNCATE on ${table} is not allowed`));
  }
  await assert.rejects(all(server, mine, "UPDATE employee_events SET kind = 'employee-added'"), /permission denied/);
});

test('the same employee code in another tenant is another employee', async () => {
  assert.equal((await ran(['setup', '--tenant', theirs, '--time-zone', 'Pacific/Auckland'])).status, 0);
  const rows = () => all(server, mine, 'SELECT * FROM employees ORDER BY code');
  const before = await rows();
  assert.deepEqual(await imported(theirs, aroha.replace('123', '999')), { status: 0, last: 'added 1, changed 0, unchanged 0' });
  assert.deepEqual(await rows(), before);
});

const employments = async (...rows: string[]) => {
  const lines: string[] = [];
  const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
  const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
  const read = async () => ['employee,role,start,end,end_reason,continues_role,continues_start', ...rows].join('\n');
  const status = await run(['employments', 'import', '--tenant', mine, '--by', 'operator'], env, { ...output, read });
  return { status, last: lines.at(-1) };
};

test('employments are imported, ended once, and kept', async () => {
  const running = 'E1,Cook,2024-01-08,none,none,none,none';
  const ended = 'E1,Cook,2024-01-08,2025-03-31,resigned,none,none';
  const next = 'E1,Chef,2025-04-01,none,none,Cook,2024-01-08';
  assert.deepEqual(await employments(running), { status: 0, last: 'added 1, ended 0, unchanged 0' });
  assert.deepEqual(await employments(ended, next), { status: 0, last: 'added 1, ended 1, unchanged 0' });
  assert.deepEqual(await employments(ended, next), { status: 0, last: 'added 0, ended 0, unchanged 2' });
  assert.equal((await employments(running)).status, 2);
  assert.equal((await ran(['employments', 'list', '--tenant', mine])).status, 0);
  assert.equal(await count(mine, 'employments'), 2);
  assert.equal(await count(theirs, 'employments'), 0);
  const events = await all(
    server,
    mine,
    `SELECT v.kind, m.role FROM employee_events v JOIN employments m ON m.id = v.employment_id ORDER BY v.kind, m.role`,
  );
  assert.deepEqual(events, [
    { kind: 'employment-added', role: 'Chef' },
    { kind: 'employment-added', role: 'Cook' },
    { kind: 'employment-ended', role: 'Cook' },
  ]);
  await assert.rejects(all(server, mine, 'UPDATE employments SET ends = NULL, end_reason = NULL'), /only where the old one is kept/);
  await assert.rejects(all(server, mine, 'DELETE FROM employments'), /permission denied/);
  await assert.rejects(all(server, mine, "UPDATE employments SET role = 'x'"), /permission denied/);
  for (const column of ['tenant_id', 'id', 'employee_id', 'role', 'starts', 'continues_id']) {
    const rewritten = `UPDATE employments SET ${column} = ${column} WHERE role = 'Chef'`;
    await assert.rejects(all(owner, mine, rewritten), /is not allowed/, column);
  }
  const repeated = `INSERT INTO employee_events (tenant_id, import_id, employee_id, employment_id, kind, changed)
    SELECT tenant_id, import_id, employee_id, employment_id, kind, changed FROM employee_events`;
  await assert.rejects(all(server, mine, repeated), /duplicate key/);
  await assert.rejects(all(owner, mine, 'DELETE FROM employments'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE employments CASCADE'), /TRUNCATE on employments is not allowed/);
  const born = importEmployees(server, mine, 'operator', `${header}\n${aroha.replace('1990-05-05', '2025-01-01')}`, { correct: true });
  assert.match(JSON.stringify(await born), /is after the start of an employment on record/);
});

test('declarations are imported once and kept', async () => {
  const header = 'employee,dated,received,tax_code,kiwisaver,kiwisaver_rate,esct_amount';
  const file = [header, 'E1,2026-05-01,2026-05-04,M,member,3.5,54000.05'].join('\n');
  const declarations = async () => {
    const lines: string[] = [];
    const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
    const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
    const argv = ['declarations', 'import', '--tenant', mine, '--by', 'operator'];
    const status = await run(argv, env, { ...output, read: async () => file });
    return { status, last: lines.at(-1) };
  };
  assert.deepEqual(await declarations(), { status: 0, last: 'added 1, unchanged 0' });
  assert.deepEqual(await declarations(), { status: 0, last: 'added 0, unchanged 1' });
  assert.equal((await ran(['declarations', 'list', '--tenant', mine])).last, 'E1,2026-05-01,2026-05-04,M,member,3.5,54000.05');
  assert.equal(await count(theirs, 'declarations'), 0);
  await assert.rejects(all(server, mine, 'UPDATE declarations SET tax_code = tax_code'), /permission denied/);
  await assert.rejects(all(server, mine, 'DELETE FROM declarations'), /permission denied/);
  await assert.rejects(all(owner, mine, 'UPDATE declarations SET tax_code = tax_code'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE declarations'), /is not allowed/);
});

test('terms are imported once and kept', async () => {
  const header =
    'employee,role,start,dated,pay_fixed_by,rate,rate_per,overtime_rate,pay_cycle,work_pattern,week_days,day_hours,agreed_by,agreed_on,holiday_region';
  const stored = 'E1,Chef,2025-04-01,2025-04-01,week,1000.00,week,none,weekly,mon=8 tue=8,2,8,both,2025-03-20,otago';
  const terms = async (...rows: string[]) => termsAs(['--not-hourly', 'include'], ...rows);
  const termsAs = async (flags: string[], ...rows: string[]) => {
    const lines: string[] = [];
    const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
    const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
    const argv = ['terms', 'import', '--tenant', mine, '--by', 'operator', ...flags];
    const status = await run(argv, env, { ...output, read: async () => [header, ...rows].join('\n') });
    return { status, last: lines.at(-1) };
  };
  assert.equal((await terms(stored, stored.replace('Chef', 'Baker'))).status, 2);
  assert.equal(await count(mine, 'terms'), 0);
  assert.deepEqual(await termsAs([], stored), { status: 0, last: 'added 0, unchanged 0, not imported 1' });
  assert.equal((await termsAs(['--not-hourly', 'all'], stored)).status, 2);
  assert.equal(await count(mine, 'terms'), 0);
  assert.deepEqual(await terms(stored), { status: 0, last: 'added 1, unchanged 0' });
  assert.deepEqual(await terms(stored), { status: 0, last: 'added 0, unchanged 1' });
  assert.equal((await ran(['terms', 'list', '--tenant', mine])).last, stored);
  const hourly = 'E1,Chef,2025-04-01,2025-05-01,hour-or-piece,30.00,hour,45.00,weekly,mon=8 tue=8,2,8,both,2025-03-20,otago';
  assert.deepEqual(await terms(hourly), { status: 0, last: 'added 1, unchanged 0' });
  assert.deepEqual(await terms(hourly), { status: 0, last: 'added 0, unchanged 1' });
  assert.equal((await ran(['terms', 'list', '--tenant', mine])).last, hourly);
  const right = hourly.replace('30.00', '31.00').replace(',2,8,', ',2,7:20,');
  assert.equal((await terms(right)).status, 2);
  assert.deepEqual(await termsAs(['--corrections', 'include'], right), { status: 0, last: 'added 0, corrected 1, unchanged 0' });
  assert.equal((await ran(['terms', 'list', '--tenant', mine])).last, right);
  assert.equal(await count(mine, 'terms'), 3);
  assert.equal(await count(mine, 'current_terms'), 2);
  assert.equal(await count(theirs, 'current_terms'), 0);
  assert.equal(await count(theirs, 'terms'), 0);
  await assert.rejects(all(server, mine, 'UPDATE terms SET rate_cents = rate_cents'), /permission denied/);
  await assert.rejects(all(server, mine, 'DELETE FROM terms'), /permission denied/);
  await assert.rejects(all(owner, mine, 'UPDATE terms SET rate_cents = rate_cents'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE terms'), /is not allowed/);
});

test('opening pay is imported with its switch date and kept', async () => {
  const header = 'employee,role,start,period_start,period_end,earned_on,kind,amount,contractual,regular';
  const stored = 'E1,Chef,2025-04-01,2025-04-01,2025-05-31,2025-05-31,time-worked,8000.00,yes,yes';
  const pay = async (switchDate: string, ...rows: string[]) => {
    const lines: string[] = [];
    const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
    const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
    const argv = ['opening-pay', 'import', '--tenant', mine, '--by', 'operator', '--switch-date', switchDate];
    const status = await run(argv, env, { ...output, read: async () => [header, ...rows].join('\n') });
    return { status, last: lines.at(-1) };
  };
  assert.equal((await pay('2025-07-01', stored)).status, 2);
  assert.equal(await count(mine, 'switches'), 0);
  assert.deepEqual(await pay('2025-06-01', stored), { status: 0, last: 'added 1, unchanged 0' });
  assert.deepEqual(await pay('2025-06-01', stored), { status: 0, last: 'added 0, unchanged 1' });
  assert.equal((await pay('2025-06-02', stored)).status, 2);
  const earlier = 'E1,Cook,2024-01-08,2024-06-01,2025-03-31,2025-03-31,time-worked,30000.00,yes,yes';
  assert.deepEqual(await pay('2025-06-01', earlier), { status: 0, last: 'added 1, unchanged 0' });
  assert.equal(await count(mine, 'switches'), 1);
  assert.equal((await ran(['opening-pay', 'list', '--tenant', mine])).last, stored);
  for (const table of ['opening_pay', 'switches']) {
    assert.equal(await count(theirs, table), 0);
    await assert.rejects(all(server, mine, `DELETE FROM ${table}`), /permission denied/);
    await assert.rejects(all(owner, mine, `DELETE FROM ${table}`), /is not allowed/);
    await assert.rejects(all(owner, mine, `TRUNCATE ${table}`), /is not allowed/);
  }
});

test('days of work are imported inside the opening pay and kept', async () => {
  const header = 'employee,role,start,date,day,hours';
  const rows = ['E1,Chef,2025-04-01,2025-04-01,worked,7.5', 'E1,Chef,2025-04-01,2025-04-01,paid-leave,0.5'];
  const days = async (...of: string[]) => {
    const lines: string[] = [];
    const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
    const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
    const argv = ['opening-days', 'import', '--tenant', mine, '--by', 'operator'];
    const status = await run(argv, env, { ...output, read: async () => [header, ...of].join('\n') });
    return { status, last: lines.at(-1) };
  };
  assert.equal((await days('E1,Chef,2025-04-01,2025-06-01,worked,8')).status, 2);
  assert.deepEqual(await days(...rows), { status: 0, last: 'added 2, unchanged 0' });
  assert.deepEqual(await days(...rows), { status: 0, last: 'added 0, unchanged 2' });
  assert.equal((await ran(['opening-days', 'list', '--tenant', mine])).last, rows[1]);
  assert.equal(await count(theirs, 'opening_days'), 0);
  await assert.rejects(all(server, mine, 'DELETE FROM opening_days'), /permission denied/);
  await assert.rejects(all(owner, mine, 'DELETE FROM opening_days'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE opening_days'), /is not allowed/);
});

test('where leave stands is imported after the opening pay and kept', async () => {
  const header =
    'employee,role,start,annual_since,annual_moved,annual_days,advance_days,cashed_up_days,sick_since,sick_moved,sick_days,alternative_days,unpaid_weeks_agreed,unpaid_weeks_other';
  const stored = 'E1,Cook,2024-01-08,2025-01-08,none,12.5,none,5,2024-07-08,none,all-taken,1,none,2';
  const leave = async (row: string, tenant = mine) => {
    const lines: string[] = [];
    const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
    const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
    const argv = ['opening-leave', 'import', '--tenant', tenant, '--by', 'operator'];
    const status = await run(argv, env, { ...output, read: async () => `${header}\n${row}` });
    return { status, last: lines.at(-1) };
  };
  assert.match((await leave(stored, theirs)).last!, /import the opening pay first/);
  assert.deepEqual(await leave(stored), { status: 0, last: 'added 1, unchanged 0' });
  assert.deepEqual(await leave(stored), { status: 0, last: 'added 0, unchanged 1' });
  assert.equal((await ran(['opening-leave', 'list', '--tenant', mine])).last, stored);
  const shown: string[] = [];
  const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
  const output = { say: (line: string) => void shown.push(line), warn: () => {}, read: async () => '' };
  assert.equal(await run(['history', 'show', '--tenant', mine, '--employee', 'E1'], env, output), 0);
  assert.equal(shown[0], 'switch date: 2025-06-01');
  assert.ok(shown.some((line) => line.startsWith('gross earnings in the 12 months to 2025-')));
  assert.ok(shown.includes(stored));
  assert.equal((await ran(['history', 'show', '--tenant', theirs, '--employee', 'E1'])).status, 2);
  assert.equal(await count(theirs, 'opening_leave'), 0);
  await assert.rejects(
    all(server, mine, `INSERT INTO opening_leave SELECT '${theirs}', employment_id, import_id, annual_since, annual_moved,
      annual_hundredths, advance_hundredths, cashed_up_hundredths, sick_since, sick_moved, sick_hundredths,
      alternative_hundredths, unpaid_weeks_agreed, unpaid_weeks_other FROM opening_leave`),
    /row-level security/,
  );
  await assert.rejects(all(server, mine, 'DELETE FROM opening_leave'), /permission denied/);
  await assert.rejects(all(owner, mine, 'DELETE FROM opening_leave'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE opening_leave'), /is not allowed/);
});

test('users are added in every role to a set-up employer, and another tenant sees none of them', async () => {
  const add = (tenant: string, role: string) =>
    ran(['users', 'add', '--tenant', tenant, '--by', 'Aroha', '--provider', 'google', '--name', 'Wiremu', '--role', role]);
  assert.deepEqual(await add(randomUUID(), 'owner'), { status: 2, last: 'set up the employer first' });
  for (const role of roles) assert.equal((await add(mine, role)).status, 0, role);
  assert.match((await ran(['users', 'list', '--tenant', mine])).last!, / unlinked clerk google - Wiremu$/);
  assert.deepEqual(await ran(['users', 'list', '--tenant', theirs]), { status: 0, last: 'there are no users' });
  for (const table of ['users', 'identities', 'link_codes', 'sessions', 'events']) {
    assert.deepEqual(await all(server, theirs, `SELECT * FROM ${table}`), [], table);
  }
  await assert.rejects(all(server, mine, "UPDATE users SET role = 'owner'"), /permission denied/);
  await assert.rejects(all(owner, mine, "UPDATE events SET action = 'disabled'"), /is not allowed/);
});

test('a user gets a new code, and once disabled gets none', async () => {
  const [{ id }] = await all(server, mine, "SELECT id FROM users WHERE role = 'clerk'");
  const change = (verb: string, tenant = mine) => ran(['users', verb, '--tenant', tenant, '--by', 'Aroha', '--user', id]);
  assert.deepEqual(await change('disable', theirs), { status: 2, last: 'there is no such user' });
  assert.equal((await change('code')).status, 0);
  const sessions = () => all(server, mine, 'SELECT user_id FROM sessions');
  const session = 'INSERT INTO sessions (tenant_id, token_sha256, user_id, created_at, seen_at, expires_at)';
  await all(server, mine, `${session} VALUES ($1, sha256('s'), $2, now(), now(), now())`, [mine, id]);
  assert.equal((await sessions()).length, 1);
  assert.deepEqual(await change('unlink'), { status: 2, last: 'the user is not linked' });
  assert.deepEqual(await change('disable'), { status: 0, last: 'the user is disabled and signed out' });
  assert.deepEqual(await sessions(), []);
  assert.deepEqual(await change('code'), { status: 2, last: 'the user is disabled' });
});

test('hours are entered, corrected and approved as records that are kept', async () => {
  const user = async (role: string, linked: boolean) => {
    const id = randomUUID();
    await all(server, mine, 'INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, $3, $4)', [mine, id, 'Hana', role]);
    if (linked) {
      await all(server, mine, `INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
        VALUES ($1, $2, $2, 'google', 'issuer', $3)`, [mine, id, randomUUID()]);
    }
    return { tenant: mine, user: id };
  };
  const [clerk, first, second] = [await user('clerk', true), await user('owner', true), await user('owner', false)];
  const [{ id: employmentId }] = await all(server, mine, "SELECT id FROM employments WHERE role = 'Chef'");
  const entry = { employmentId, date: parseDate('2025-06-02'), ordinarySeconds: 27000n, overtimeSeconds: 0n };
  const refusal = (result: object | undefined) => (result && 'refused' in result ? (result.refused as { code: string }[])[0]!.code : undefined);
  const entered = async (actor: typeof clerk, change: object = {}) => {
    const result = await enterHours(server, actor, { ...entry, ...change });
    assert.ok('id' in result, JSON.stringify(result));
    return result.id;
  };
  const wrong = await entered(clerk);
  assert.equal(refusal(await enterHours(server, clerk, entry)), 'already_entered');
  assert.equal(refusal(await enterHours(server, { ...clerk, tenant: theirs }, entry)), 'not_allowed');
  const right = await entered(clerk, { ordinarySeconds: 28800n, replaces: wrong });
  assert.equal(refusal(await approveHours(server, clerk, [right])), 'not_allowed');
  assert.equal(refusal(await approveHours(server, first, [wrong])), 'not_waiting');
  const [disabled, unlinked] = [await user('owner', true), await user('owner', true)];
  await all(server, mine, 'UPDATE users SET disabled_at = now() WHERE id = $1', [disabled.user]);
  await all(server, mine, 'UPDATE identities SET unlinked_at = now() WHERE user_id = $1', [unlinked.user]);
  const own = await entered(first, { date: parseDate('2025-06-03') });
  assert.equal(await approveHours(server, first, [own]), undefined, 'no other linked user may approve');
  const mineToo = await entered(second, { date: parseDate('2025-06-04') });
  assert.equal(refusal(await approveHours(server, second, [right, mineToo])), 'own_entry');
  assert.equal(refusal(await approveHours(server, second, [right, wrong])), 'not_waiting');
  assert.equal(await approveHours(server, second, [right]), undefined, 'the refused lists approved nothing');
  assert.equal(refusal(await approveHours(server, second, [right])), 'not_waiting');
  assert.equal(refusal(await approveHours(server, second, [mineToo])), 'own_entry');
  const stranger = { tenant: theirs, user: (await all(server, theirs, `INSERT INTO users (tenant_id, id, name, role)
    VALUES ($1, gen_random_uuid(), 'Tama', 'owner') RETURNING id`, [theirs]))[0].id };
  assert.equal(refusal(await enterHours(server, stranger, entry)), 'unknown_employment');
  assert.equal(refusal(await approveHours(server, stranger, [mineToo])), 'not_waiting');
  assert.deepEqual(await listHours(server, stranger, { from: entry.date, to: parseDate('2025-06-08') }), []);
  const again = await entered(clerk, { ordinarySeconds: 25200n, replaces: right });
  const copy = (replaces: string | null, hundredths: number) =>
    all(server, mine, `INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds,
      overtime_seconds, entered_by) VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, 0, $6)`,
      [mine, employmentId, entry.date, replaces, hundredths, clerk.user]);
  await assert.rejects(copy(null, 3600), /hours_first_of_day/);
  await assert.rejects(copy(right, 3600), /duplicate key/);
  await assert.rejects(copy(again, 86436), /check constraint/);
  const week = await listHours(server, clerk, { from: parseDate('2025-06-02'), to: parseDate('2025-06-08') });
  assert.ok(Array.isArray(week));
  assert.deepEqual(
    week.map(({ date, ordinarySeconds, corrects, approvedBy }) => [date, ordinarySeconds, corrects, approvedBy]),
    [
      ['2025-06-02', 25200n, true, null],
      ['2025-06-03', 27000n, false, first.user],
      ['2025-06-04', 27000n, false, null],
    ],
  );
  assert.deepEqual(
    await all(server, mine, 'SELECT own_entry FROM hours_approvals ORDER BY own_entry'),
    [{ own_entry: false }, { own_entry: true }],
  );
  for (const table of ['hours', 'hours_approvals']) {
    assert.equal(await count(theirs, table), 0);
    await assert.rejects(all(server, mine, `DELETE FROM ${table}`), /permission denied/);
    await assert.rejects(all(server, mine, `UPDATE ${table} SET tenant_id = tenant_id`), /permission denied/);
    await assert.rejects(all(owner, mine, `UPDATE ${table} SET tenant_id = tenant_id`), /is not allowed/);
    await assert.rejects(all(owner, mine, `DELETE FROM ${table}`), /is not allowed/);
    await assert.rejects(all(owner, mine, `TRUNCATE ${table} CASCADE`), /is not allowed/);
  }
});

test('family violence leave is an owner’s alone, and is kept like every other leave', async () => {
  const user = async (role: string) => {
    const id = randomUUID();
    await all(server, mine, 'INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, $3, $4)', [mine, id, 'Hana', role]);
    return { tenant: mine, user: id };
  };
  const [clerk, first, second] = [await user('clerk'), await user('owner'), await user('owner')];
  const [{ id: employmentId }] = await all(server, mine, "SELECT id FROM employments WHERE role = 'Chef'");
  const day = { employmentId, date: parseDate('2025-07-01'), takenSeconds: 28800n };
  const refusal = (result: object | undefined) => (result && 'refused' in result ? (result.refused as { code: string }[])[0]!.code : undefined);
  const entered = async (actor: typeof clerk, change: Partial<Parameters<typeof enterLeave>[2]>) => {
    const result = await enterLeave(server, actor, { ...day, kind: 'annual', ...change });
    assert.ok('id' in result, JSON.stringify(result));
    return result.id;
  };
  assert.equal(refusal(await enterLeave(server, clerk, { ...day, kind: 'family-violence' })), 'for_owner');
  const hidden = await entered(first, { kind: 'family-violence' });
  assert.equal(refusal(await enterLeave(server, clerk, { ...day, kind: 'sick', replaces: hidden })), 'for_owner');
  const asked = await entered(clerk, { date: parseDate('2025-07-02') });
  assert.equal(refusal(await enterLeave(server, clerk, { ...day, date: parseDate('2025-07-02'), kind: 'family-violence', replaces: asked })), 'for_owner');
  assert.equal(refusal(await approveLeave(server, clerk, [asked])), 'not_allowed');
  assert.equal(await approveLeave(server, second, [asked, hidden]), undefined);
  const sick = await entered(clerk, { date: parseDate('2025-07-02'), kind: 'sick', replaces: asked });
  assert.equal(refusal(await enterLeave(server, clerk, { ...day, date: parseDate('2025-07-02'), kind: 'annual' })), 'already_entered');
  const own = await entered(first, { date: parseDate('2025-07-03') });
  assert.equal(refusal(await approveLeave(server, first, [own])), 'own_entry');
  const stranger = { tenant: theirs, user: (await all(server, theirs, `INSERT INTO users (tenant_id, id, name, role)
    VALUES ($1, gen_random_uuid(), 'Tama', 'owner') RETURNING id`, [theirs]))[0].id };
  assert.equal(refusal(await enterLeave(server, stranger, { ...day, kind: 'annual' })), 'unknown_employment');
  assert.equal(refusal(await approveLeave(server, stranger, [sick])), 'not_waiting');
  const copy = (replaces: string | null, hours: number, date = day.date) =>
    all(server, mine, `INSERT INTO leave (tenant_id, id, employment_id, taken_on, replaces, kind, taken_seconds, entered_by)
      VALUES ($1, gen_random_uuid(), $2, $3, $4, 'annual', $5, $6)`, [mine, employmentId, date, replaces, hours, clerk.user]);
  await assert.rejects(copy(null, 3600), /leave_first_of_day/);
  await assert.rejects(copy(asked, 3600), /duplicate key/);
  await assert.rejects(copy(hidden, 86436), /check constraint/);
  await assert.rejects(copy(hidden, -36), /check constraint/);
  await assert.rejects(copy(null, 0, parseDate('2025-07-05')), /check constraint/);
  await assert.rejects(copy(sick, 3600, parseDate('2025-07-05')), /foreign key/);
  for (const [index, kind] of leaveKinds.entries()) await entered(first, { date: parseDate(`2025-07-1${index}`), kind });
  const shown = async (actor: typeof clerk) => {
    const list = await listLeave(server, actor, { from: day.date, to: parseDate('2025-07-07') });
    assert.ok(Array.isArray(list));
    return list.map((record) => (record.kind === 'for-owner' ? [record.kind] : [record.kind, record.takenSeconds, record.approvedBy]));
  };
  assert.deepEqual(await shown(clerk), [['for-owner'], ['sick', 28800n, null], ['annual', 28800n, null]]);
  assert.deepEqual(await shown(second), [['family-violence', 28800n, second.user], ['sick', 28800n, null], ['annual', 28800n, null]]);
  const inExport = await readable(mine, '6-leave');
  assert.deepEqual(inExport.map((row) => [row[4], row[5], row[6]]), [
    ['family-violence', '8', 'yes'],
    ['sick', '8', 'no'],
    ['annual', '8', 'no'],
    ...leaveKinds.map((kind) => [kind, '8', 'no']),
  ]);
  for (const table of ['leave', 'leave_approvals']) {
    assert.equal(await count(theirs, table), 0);
    await assert.rejects(all(server, mine, `DELETE FROM ${table}`), /permission denied/);
    await assert.rejects(all(owner, mine, `UPDATE ${table} SET tenant_id = tenant_id`), /is not allowed/);
    await assert.rejects(all(owner, mine, `DELETE FROM ${table}`), /is not allowed/);
    await assert.rejects(all(owner, mine, `TRUNCATE ${table} CASCADE`), /is not allowed/);
  }
});

test('a confirmed working day is kept, changed only by another answer, and no other employer’s', async () => {
  const id = randomUUID();
  await all(server, mine, "INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Wiremu', 'owner')", [mine, id]);
  const actor = { tenant: mine, user: id };
  const [{ id: employmentId }] = await all(server, mine, "SELECT id FROM employments WHERE role = 'Chef'");
  const monday = { employmentId, date: parseDate('2025-06-02') };
  const read = async () => {
    const day = await workingDay(server, actor, monday);
    assert.ok(!('refused' in day), JSON.stringify(day));
    return day;
  };
  assert.deepEqual(await read(), { proposal: { from: 'terms', working: true }, answer: null, working: true, partWorked: null });
  await all(server, mine, `INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
      work_pattern, holiday_region)
    SELECT tenant_id, employment_id, '2025-06-03', import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle, 'tue=8', holiday_region
    FROM terms WHERE employment_id = $1 AND dated = '2025-04-01'`, [employmentId]);
  const later = await workingDay(server, actor, { employmentId, date: parseDate('2025-06-09') });
  assert.deepEqual('refused' in later ? later : [later.working, (await read()).working], [false, true]);

  const first = await answerWorkingDay(server, actor, { ...monday, working: false, reason: ' swapped days ' });
  assert.ok('id' in first, JSON.stringify(first));
  const worked = { ...monday, working: true, reason: 'not swapped', replaces: first.id };
  for (const [change, code] of [[{ working: false, averagePay: true }, 'not_working'], [{ paySeconds: 86580n }, 'bad_hours']] as const) {
    const refusedAnswer = await answerWorkingDay(server, actor, { ...worked, ...change });
    assert.equal('refused' in refusedAnswer && refusedAnswer.refused[0]!.code, code);
  }
  const changed = await answerWorkingDay(server, actor, { ...worked, paySeconds: 27000n, averagePay: true });
  assert.ok('id' in changed, JSON.stringify(changed));
  const { answer, working } = await read();
  assert.deepEqual([answer?.reason, answer?.confirmedBy, working], ['not swapped', 'Wiremu', true]);
  assert.deepEqual([answer?.paySeconds, answer?.averagePay], ['27000', true]);
  assert.deepEqual((await readable(mine, '7-working-days')).map((row) => row.slice(3)), [
    ['2025-06-02', 'yes', 'not swapped', 'Wiremu', '7.5', 'yes', '', ''],
  ]);
  const over = await answerWorkingDay(server, actor, { ...worked, replaces: changed.id, paySeconds: 27000n, overtimeSeconds: 7200n });
  assert.ok('id' in over, JSON.stringify(over));
  assert.equal((await read()).answer?.overtimeSeconds, '7200');
  assert.deepEqual((await readable(mine, '7-working-days')).map((row) => row.slice(7)), [['7.5', 'no', '2', '']]);

  const partly = { employmentId, date: parseDate('2025-06-23') };
  for (const [table, day, columns, values] of [
    ['hours', 'worked_on', 'ordinary_seconds, overtime_seconds', '10800, 0'],
    ['leave', 'taken_on', 'kind, taken_seconds', "'sick', 18000"],
  ]) {
    await all(server, mine, `INSERT INTO ${table} (tenant_id, id, employment_id, ${day}, ${columns}, entered_by)
      VALUES ($1, gen_random_uuid(), $2, '2025-06-23', ${values}, $3)`, [mine, employmentId, id]);
  }
  const part = await workingDay(server, actor, partly);
  assert.ok(!('refused' in part), JSON.stringify(part));
  assert.deepEqual(part.partWorked, { sickDay: false });
  const asSick = await answerWorkingDay(server, actor, { ...partly, working: true, partDay: 'sick-day', reason: 'went home ill' });
  assert.equal('refused' in asSick && asSick.refused[0]!.code, 'no_sick_day');
  const paidAs = await answerWorkingDay(server, actor, { ...partly, working: true, partDay: 'paid', reason: 'went home ill' });
  assert.ok('id' in paidAs, JSON.stringify(paidAs));
  const told = await workingDay(server, actor, partly);
  assert.equal('refused' in told ? told : told.answer?.partDay, 'paid');
  assert.equal((await readable(mine, '7-working-days')).find((row) => row[3] === '2025-06-23')?.at(-1), 'paid');
  const inLeave = async (who: typeof actor) => {
    const list = await listLeave(server, who, { from: partly.date, to: partly.date });
    assert.ok(Array.isArray(list));
    return list.map((record) => record.kind !== 'for-owner' && record.partDay);
  };
  assert.deepEqual(await inLeave(actor), ['paid']);
  const [{ id: bookkeeper }] = await all(server, mine, "INSERT INTO users (tenant_id, id, name, role) VALUES ($1, gen_random_uuid(), 'Kiri', 'clerk') RETURNING id", [mine]);
  assert.deepEqual(await inLeave({ tenant: mine, user: bookkeeper }), [undefined]);
  await all(server, mine, `INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds, entered_by)
    SELECT tenant_id, gen_random_uuid(), employment_id, worked_on, id, 0, 0, entered_by FROM hours WHERE employment_id = $1 AND worked_on = '2025-06-23'`, [employmentId]);
  assert.deepEqual(await inLeave(actor), [undefined]);
  await all(server, mine, `INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds, entered_by)
    SELECT h.tenant_id, gen_random_uuid(), h.employment_id, h.worked_on, h.id, 0, 3600, h.entered_by FROM hours h WHERE h.employment_id = $1 AND h.worked_on = '2025-06-23'
      AND NOT EXISTS (SELECT FROM hours n WHERE n.replaces = h.id)`, [employmentId]);
  assert.deepEqual(await inLeave(actor), ['paid']);

  const [{ id: stranger }] = await all(server, theirs, "SELECT id FROM users WHERE role = 'owner' LIMIT 1");
  const elsewhere = await workingDay(server, { tenant: theirs, user: stranger }, monday);
  assert.equal('refused' in elsewhere && elsewhere.refused[0]!.code, 'unknown_employment');
  const written = await answerWorkingDay(server, { tenant: theirs, user: stranger }, { ...monday, working: true, reason: 'x' });
  assert.equal('refused' in written && written.refused[0]!.code, 'unknown_employment');
  assert.equal(await count(theirs, 'working_day_answers'), 0);
  const copy = (replaces: string | null, reason = 'x', date = monday.date) =>
    all(server, mine, `INSERT INTO working_day_answers (tenant_id, id, employment_id, day, replaces, working, reason, confirmed_by)
      VALUES ($1, gen_random_uuid(), $2, $3, $4, true, $5, $6)`, [mine, employmentId, date, replaces, reason, id]);
  for (const reason of ['', 'a\nb', 'a'.repeat(201)]) await assert.rejects(copy(null, reason, parseDate('2025-06-16')), /check constraint/);
  for (const [worked, hundredths, average] of [[true, 0, false], [true, 86436, false], [false, 28800, false], [false, null, true]]) {
    await assert.rejects(
      all(server, mine, `INSERT INTO working_day_answers (tenant_id, id, employment_id, day, working, reason, confirmed_by,
          pay_seconds, average_pay) VALUES ($1, gen_random_uuid(), $2, '2025-06-16', $3, 'x', $4, $5, $6)`,
        [mine, employmentId, worked, id, hundredths, average]),
      /check constraint/,
    );
  }
  for (const [worked, average, overtime] of [[false, false, 3600], [true, true, 3600], [true, false, 86436]]) {
    await assert.rejects(
      all(server, mine, `INSERT INTO working_day_answers (tenant_id, id, employment_id, day, working, reason, confirmed_by,
          average_pay, overtime_seconds) VALUES ($1, gen_random_uuid(), $2, '2025-06-16', $3, 'x', $4, $5, $6)`,
        [mine, employmentId, worked, id, average, overtime]),
      /check constraint/,
    );
  }
  await assert.rejects(all(owner, mine, 'DELETE FROM working_day_answers'), /is not allowed/);
  await assert.rejects(copy(null), /working_day_answers_first/);
  await assert.rejects(copy(first.id), /duplicate key/);
  await assert.rejects(all(server, mine, 'DELETE FROM working_day_answers'), /permission denied/);
  await assert.rejects(all(owner, mine, 'UPDATE working_day_answers SET tenant_id = tenant_id'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE working_day_answers'), /is not allowed/);
});

test('the agreement on holiday pay is recorded by an owner, changed only by another record, and no other employer’s', async () => {
  const [{ id }] = await all(server, mine, "SELECT id FROM users WHERE name = 'Wiremu'");
  const actor = { tenant: mine, user: id };
  const [{ id: employmentId }] = await all(server, mine, "SELECT id FROM employments WHERE role = 'Chef'");
  const code = (result: object) => ('refused' in result ? (result as { refused: { code: string }[] }).refused[0]!.code : result);
  const change = { employmentId, agreedOn: parseDate('2025-03-01') };
  assert.deepEqual(await holidayPayAgreement(server, actor, employmentId), { agreement: null });
  assert.equal(code(await recordHolidayPayAgreement(server, actor, { ...change, agreedOn: null })), 'no_agreement');
  assert.equal(code(await recordHolidayPayAgreement(server, actor, { ...change, agreedOn: parseDate('2999-01-01') })), 'not_yet');
  const first = await recordHolidayPayAgreement(server, actor, change);
  assert.ok('id' in first, JSON.stringify(first));
  assert.equal(code(await recordHolidayPayAgreement(server, actor, change)), 'already_recorded');
  const withdrawn = await recordHolidayPayAgreement(server, actor, { ...change, agreedOn: null, replaces: first.id });
  assert.ok('id' in withdrawn, JSON.stringify(withdrawn));
  assert.equal(code(await recordHolidayPayAgreement(server, actor, { ...change, replaces: first.id })), 'not_current');
  const read = async () => {
    const held = await holidayPayAgreement(server, actor, employmentId);
    assert.ok('agreement' in held);
    return [held.agreement?.agreedOn, held.agreement?.recordedBy];
  };
  const exported = async () => (await readable(mine, '8-holiday-pay-agreements')).map((row) => row.slice(3));
  assert.deepEqual(await read(), [null, 'Wiremu']);
  assert.deepEqual(await exported(), [['', 'Wiremu']]);
  const twice = { employmentId, agreedOn: null, replaces: withdrawn.id };
  assert.equal(code(await recordHolidayPayAgreement(server, actor, twice)), 'no_agreement');
  const clerk = { tenant: mine, user: randomUUID() };
  await all(server, mine, "INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Aroha', 'clerk')", [mine, clerk.user]);
  assert.equal(code(await holidayPayAgreement(server, clerk, employmentId)), 'not_allowed');
  assert.equal(code(await recordHolidayPayAgreement(server, clerk, { ...change, replaces: withdrawn.id })), 'not_allowed');
  const later = { employmentId, agreedOn: parseDate('2999-01-01'), replaces: withdrawn.id };
  assert.equal(code(await recordHolidayPayAgreement(server, actor, later)), 'not_yet');
  const [{ id: other }] = await all(server, mine, 'SELECT id FROM employments WHERE id <> $1 LIMIT 1', [employmentId]);
  await assert.rejects(
    all(server, mine, `INSERT INTO holiday_pay_agreements (tenant_id, id, employment_id, replaces, agreed_on, recorded_by)
      VALUES ($1, gen_random_uuid(), $2, $3, '2025-03-01', $4)`, [mine, other, withdrawn.id, id]),
    /foreign key/,
  );
  const [{ today }] = await all(server, mine, 'SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM employers WHERE tenant_id = $1', [mine]);
  const again = await recordHolidayPayAgreement(server, actor, { employmentId, agreedOn: parseDate(today), replaces: withdrawn.id });
  assert.ok('id' in again, JSON.stringify(again));
  assert.deepEqual(await read(), [today, 'Wiremu']);
  assert.deepEqual(await exported(), [[today, 'Wiremu']]);
  const insert = (agreedOn: string | null, replaces: string | null) =>
    all(server, mine, `INSERT INTO holiday_pay_agreements (tenant_id, id, employment_id, replaces, agreed_on, recorded_by)
      VALUES ($1, gen_random_uuid(), $2, $3, $4, $5)`, [mine, employmentId, replaces, agreedOn, id]);
  await assert.rejects(insert('2025-03-01', null), /holiday_pay_agreements_first/);
  await assert.rejects(insert('2025-03-01', first.id), /duplicate key/);
  await assert.rejects(insert(null, null), /check constraint/);

  const [{ id: stranger }] = await all(server, theirs, "SELECT id FROM users WHERE role = 'owner' LIMIT 1");
  const elsewhere = { tenant: theirs, user: stranger };
  assert.equal(code(await holidayPayAgreement(server, elsewhere, employmentId)), 'unknown_employment');
  assert.equal(code(await recordHolidayPayAgreement(server, elsewhere, change)), 'unknown_employment');
  assert.equal(await count(theirs, 'holiday_pay_agreements'), 0);
  await assert.rejects(all(server, mine, 'DELETE FROM holiday_pay_agreements'), /permission denied/);
  await assert.rejects(all(owner, mine, 'UPDATE holiday_pay_agreements SET tenant_id = tenant_id'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'DELETE FROM holiday_pay_agreements'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE holiday_pay_agreements'), /is not allowed/);
});

test('one correction takes a person who had left to nothing and gives another their missing final pay', async () => {
  const tenant = randomUUID();
  await setup(tenant, 'Pacific/Auckland');
  const [importId, clerk, owner] = [randomUUID(), randomUUID(), randomUUID()];
  const put = (text: string, ...values: unknown[]) => all(server, tenant, text, [tenant, ...values]);
  await put(`INSERT INTO imports (tenant_id, id, kind, sha256, imported_by) VALUES ($1, $2, 'terms', repeat('0', 64), 'x')`, importId);
  for (const [user, role] of [[clerk, 'clerk'], [owner, 'owner']]) {
    await put('INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, $3, $4)', user, 'Hana', role);
    await put(`INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
      VALUES ($1, $2, $2, 'google', 'issuer', $3)`, user, randomUUID());
  }
  const asOwner = { tenant, user: owner };
  const person = async (code: string, starts: string, date: string) => {
    const [employee, employment, hours] = [randomUUID(), randomUUID(), randomUUID()];
    await put(`INSERT INTO employees (tenant_id, id, code, name, born, ird_state, bank_state)
      VALUES ($1, $2, $3, 'Hana', '1990-01-01', 'not-given', 'not-given')`, employee, code);
    await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, 'Cook', $4)`, employment, employee, starts);
    await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
      work_pattern, holiday_region) VALUES ($1, $2, $3, $4, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland')`,
      employment, starts, importId);
    await put(`INSERT INTO declarations (tenant_id, employee_id, dated, received, import_id, tax_code, kiwisaver)
      VALUES ($1, $2, $3, $3, $4, 'M', 'not-a-member')`, employee, starts, importId);
    await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
      VALUES ($1, $2, $3, $4, 28800, 0, $5)`, hours, employment, date, clerk);
    assert.equal(await approveHours(server, asOwner, [hours]), undefined);
    return { employment, hours };
  };
  const left = await person('E1', '2027-01-04', '2027-03-01');
  const leaving = await person('E2', '2027-03-01', '2027-03-01');
  const request = {
    frequency: 'weekly', from: parseDate('2027-03-01'), to: parseDate('2027-03-07'), payDate: parseDate('2027-03-10'),
  } as const;
  const today = parseDate('2027-03-15');
  const calculated = async (change: object = {}) => {
    const result = await calculateRun(server, asOwner, { ...request, ...change }, today);
    assert.ok('id' in result, JSON.stringify(result));
    return result.id;
  };
  const run = await calculated();
  assert.equal(await approveAsRead(server, asOwner, run), undefined);
  const [header, ...rows] = await listEmployments(server, tenant);
  const ended = [['E1', '2027-02-26'], ['E2', '2027-03-03']].map(([code, ends]) =>
    rows.find((row) => row.startsWith(`${code},`))!.replace(/,none,none,/, `,${ends},moved,`));
  assert.deepEqual(await importEmployments(server, tenant, 'operator', [header, ...ended].join('\n'), { correct: true }), { added: 0, ended: 2, unchanged: 0 });
  const entered = await calculateRun(server, asOwner, { ...request, replaces: run }, today);
  assert.match(JSON.stringify(entered), /E1 as Cook: has hours or leave on 2027-03-01, after their last day, 2027-02-26/);
  const removed = randomUUID();
  await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-01', $4, 0, 0, $5)`, removed, left.employment, left.hours, clerk);
  assert.equal(await approveHours(server, asOwner, [removed]), undefined);
  const corrected = await calculated({ replaces: run });
  assert.equal(await approveAsRead(server, asOwner, corrected, [left, leaving].flatMap(({ employment }) =>
    employment === left.employment ? [{ employmentId: employment, answer: 'paid-back' as const }] : [])), undefined);
  const shown = await readRun(server, asOwner, corrected);
  assert.ok('run' in shown);
  const paid = new Map(shown.pays.map(({ employmentId, pay }) => [employmentId, pay]));
  assert.equal(paid.get(left.employment)!.gross.minor, 0n);
  assert.equal(paid.get(leaving.employment)!.gross.minor, 25_920n, '240.00 worked and 8% holiday pay owed');
  assert.deepEqual(shown.afterLastDay, []);
});

test('a pay run is worked out from approved hours, approved as it stands, replaced by name and kept', async () => {
  const tenant = paying;
  await setup(tenant, 'Pacific/Auckland');
  const id = () => randomUUID();
  const [importId, person, employmentId, clerk, first, second] = [id(), id(), id(), id(), id(), id()];
  const put = (text: string, ...values: unknown[]) => all(server, tenant, text, [tenant, ...values]);
  await put(`INSERT INTO imports (tenant_id, id, kind, sha256, imported_by) VALUES ($1, $2, 'terms', repeat('0', 64), 'x')`, importId);
  await put(`INSERT INTO employees (tenant_id, id, code, name, born, ird_state, bank_state)
    VALUES ($1, $2, 'E1', 'Hana', '1990-01-01', 'not-given', 'not-given')`, person);
  await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, 'Cook', '2027-01-04')`,
    employmentId, person);
  await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
    work_pattern, holiday_region, overtime_rate_cents)
    VALUES ($1, $2, '2027-01-04', $3, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland', 4500)`,
    employmentId, importId);
  await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
    work_pattern, holiday_region, overtime_rate_cents)
    VALUES ($1, $2, '2027-01-05', $3, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland', 4500)`,
    employmentId, importId);
  await put(`INSERT INTO declarations (tenant_id, employee_id, dated, received, import_id, tax_code, kiwisaver)
    VALUES ($1, $2, '2027-01-04', '2027-01-04', $3, 'M', 'not-a-member')`, person, importId);
  for (const [user, role] of [[clerk, 'clerk'], [first, 'owner'], [second, 'owner']]) {
    await put('INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, $3, $4)', user, 'Hana', role);
    await put(`INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
      VALUES ($1, $2, $2, 'google', 'issuer', $3)`, user, id());
  }
  const [asClerk, one, two] = [clerk, first, second].map((user) => ({ tenant, user }));
  const worked = async (date: string, replaces?: string, hundredths = 28800) => {
    const record = id();
    await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds,
      entered_by) VALUES ($1, $2, $3, $4, $5, $6, 0, $7)`, record, employmentId, date, replaces ?? null, hundredths, clerk);
    return record;
  };
  const approved = async (date: string, replaces?: string, hundredths?: number) => {
    const record = await worked(date, replaces, hundredths);
    assert.equal(await approveHours(server, one!, [record]), undefined);
    return record;
  };
  const today = parseDate('2027-03-15');
  const idle = id();
  await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, 'Baker', '2027-01-04')`,
    idle, person);
  await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
    work_pattern, holiday_region) VALUES ($1, $2, '2027-01-04', $3, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland')`,
    idle, importId);
  await assert.rejects(put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per,
    overtime_rate_cents, pay_cycle, work_pattern, holiday_region)
    VALUES ($1, $2, '2027-01-05', $3, 'week', 100000, 'week', 4500, 'weekly', 'mon=8', 'auckland')`, idle, importId), /check/);
  const monday = await worked('2027-03-01');
  const request = {
    frequency: 'weekly', from: parseDate('2027-03-01'), to: parseDate('2027-03-07'),
    payDate: parseDate('2027-03-10'),
  } as const;
  const refusal = (result: object | undefined) =>
    result && 'refused' in result ? (result.refused as { code: string }[])[0]!.code : undefined;
  const calculated = async (change: object = {}) => {
    const result = await calculateRun(server, one!, { ...request, ...change }, today);
    assert.ok('id' in result, JSON.stringify(result));
    return result.id;
  };
  assert.equal(refusal(await calculateRun(server, asClerk!, request, today)), 'not_allowed');
  assert.equal(refusal(await calculateRun(server, one!, request, today)), 'not_worked_out', 'the hours are not approved');
  assert.equal(await approveHours(server, one!, [monday]), undefined);
  const initial = await calculateRun(server, one!, request, today);
  assert.ok('id' in initial, JSON.stringify(initial));
  assert.deepEqual(initial.withoutHours, [idle]);
  const run = initial.id;
  await assert.rejects(put('DELETE FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2', run), /is not allowed/);
  const stranger = { tenant: theirs, user: id() };
  await all(server, theirs, `INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Tama', 'owner')`, [theirs, stranger.user]);
  assert.equal(refusal(await approveRun(server, stranger, run)), 'not_waiting');
  assert.equal(refusal(await calculateRun(server, two!, request, today)), 'already_paid');
  assert.equal(refusal(await approveRun(server, asClerk!, run)), 'not_allowed');
  assert.equal(refusal(await approveRun(server, one!, run)), 'own_entry');
  await approved('2027-03-02');
  assert.equal(refusal(await approveRun(server, two!, run)), 'changed');
  const again = await calculated({ replaces: run });
  assert.equal(refusal(await approveRun(server, two!, run)), 'not_waiting');
  const asked = await readRun(server, one!, again);
  assert.ok('run' in asked && asked.unworked.length);
  assert.equal(refusal(await approveRun(server, two!, again)), 'unconfirmed_hours');
  const unticked = asked.unworked.map(({ employmentId }) => employmentId);
  assert.equal(refusal(await approveRun(server, two!, again, [], [], [], [...unticked, randomUUID()])), 'unconfirmed_hours');
  assert.equal(await approveRun(server, two!, again, [], [], [], unticked), undefined);
  assert.equal(refusal(await approveRun(server, two!, again)), 'not_waiting');
  const after = async () => [...(await paidAfter(server, tenant, 'E1')).values()].flat();
  const changed = async (of: string) => {
    const shown = await readRun(server, one!, of);
    assert.ok('run' in shown);
    return shown.run.changed.map(({ hours, leave, rate, added }) => ({ hours, leave, rate, ...(added && { added }) }));
  };
  assert.deepEqual(await changed(again), []);
  const correcting = async (list: typeof listEmployees, load: typeof importEmployees | typeof importEmployments, was: string | RegExp, now: string) => {
    const [header, ...rows] = await list(server, tenant);
    const row = rows.find((line) => line.startsWith('E1,') && line.match(was))!;
    return load(server, tenant, 'operator', `${header}\n${row.replace(was, now)}`, { correct: true });
  };
  const born = /\d{4}-\d{2}-\d{2}/;
  const was = born.exec((await listEmployees(server, tenant))[1]!)![0];
  assert.match(JSON.stringify(await correcting(listEmployees, importEmployees, born, '2011-06-01')), /gives a different age for a check on approved pay/);
  assert.deepEqual(await correcting(listEmployees, importEmployees, born, '1970-01-02'), { added: 0, changed: 1, unchanged: 0 });
  await correcting(listEmployees, importEmployees, born, was);
  const running = 'Cook,2027-01-04,none,none';
  const wrongEnd = 'Cook,2027-01-04,2027-03-03,moved';
  assert.deepEqual(await after(), []);
  await correcting(listEmployments, importEmployments, running, wrongEnd);
  assert.deepEqual(await after(), [{ from: '2027-03-01', to: '2027-03-07', run: again, correction: null }]);
  const lastDays = async (of: string) => {
    const shown = await readRun(server, one!, of);
    assert.ok('run' in shown);
    return shown.afterLastDay;
  };
  assert.deepEqual([await lastDays(again), await lastDays(run)], [[{ employmentId, lastDay: '2027-03-03' }], []]);
  assert.deepEqual(await correcting(listEmployments, importEmployments, wrongEnd, running), { added: 0, ended: 1, unchanged: 0 }, 'approved before the end was recorded');
  await correcting(listEmployments, importEmployments, running, wrongEnd);
  await all(server, tenant, "UPDATE employments SET ends_recorded_at = '2020-01-01' WHERE ends IS NOT NULL");
  assert.deepEqual([await after(), await lastDays(again)], [[], []], 'worked out after the end was recorded');
  assert.match(JSON.stringify(await correcting(listEmployments, importEmployments, wrongEnd, running)), /cannot be corrected: the approved pay run for 2027-03-01/);
  await all(server, tenant, 'UPDATE employments SET ends_recorded_at = clock_timestamp() WHERE ends IS NOT NULL');
  await correcting(listEmployments, importEmployments, wrongEnd, running);
  assert.deepEqual(
    await all(server, tenant, 'SELECT born::text, ends::text, end_reason AS reason FROM replaced_values ORDER BY born NULLS LAST'),
    [
      ...[was, '1970-01-02'].toSorted().map((value) => ({ born: value, ends: null, reason: null })),
      { born: null, ends: '2027-03-03', reason: 'moved' },
      { born: null, ends: '2027-03-03', reason: 'moved' },
    ],
  );
  await assert.rejects(all(owner, tenant, 'DELETE FROM replaced_values'), /is not allowed/);
  const imported = (role: string, dated: string, region: string, overtime = '45.00', rate = '30.00') =>
    importTerms(server, tenant, 'operator', `${termsColumns.join()}\nE1,${role},2027-01-04,${dated},hour-or-piece,${rate},hour,${overtime},weekly,mon=8,none,none,none,none,${region}`, { correct: true });
  const workedOutOn = /approved run was worked out on, so they cannot be corrected/;
  assert.match(JSON.stringify(await imported('Cook', '2027-01-05', 'nelson')), workedOutOn);
  assert.deepEqual(await imported('Cook', '2027-01-04', 'nelson'), { added: 0, corrected: 1, unchanged: 0, held: 0 }, 'other terms applied before the period');
  assert.deepEqual(await imported('Baker', '2027-01-04', 'nelson', 'none'), { added: 0, corrected: 1, unchanged: 0, held: 0 });
  assert.deepEqual(await imported('Cook', '2027-02-01', 'nelson'), { added: 1, corrected: 0, unchanged: 0, held: 0 });
  assert.deepEqual(await imported('Cook', '2027-02-01', 'auckland'), { added: 0, corrected: 1, unchanged: 0, held: 0 }, 'recorded after the approval, so not paid on');
  assert.match(JSON.stringify(await imported('Cook', '2027-01-05', 'nelson')), workedOutOn, 'the run was approved before the later terms were on record');
  await imported('Cook', '2027-02-01', 'auckland', '45.00', '31.00');
  assert.deepEqual(await changed(again), [{ hours: false, leave: false, rate: true }]);
  await imported('Cook', '2027-02-01', 'auckland');
  assert.deepEqual(await changed(again), [], 'the newest revision of a date is the one compared');
  const longer = await approved('2027-03-01', monday, 25200);
  assert.deepEqual(await changed(again), [{ hours: true, leave: false, rate: false }]);
  const restored = await approved('2027-03-01', longer, 28800);
  assert.deepEqual(await changed(again), [], 'the hours are as the run used them');
  await approved('2027-03-01', restored, 25200);
  const corrected = await calculated({ replaces: again });
  assert.equal(refusal(await approveRun(server, two!, corrected)), 'unanswered');
  assert.equal(await approveAsRead(server, two!, corrected, [{ employmentId, answer: 'neither' }]), undefined);
  const unpaid = await readRun(server, one!, corrected);
  assert.ok('run' in unpaid);
  assert.deepEqual(
    [unpaid.pays[0]!.pay.gross.minor, unpaid.run.grossCents, unpaid.overpayments.map(({ answer, overCents }) => [answer, overCents > 0n])],
    [48_000n, '48000', [['neither', true]]],
  );
  const [bookedNow, bookedBefore] = await Promise.all(
    [corrected, again].map((of) => all(server, tenant, `SELECT lines FROM pay_run_journals WHERE run_id = '${of}'`)),
  );
  assert.deepEqual(bookedNow, bookedBefore, 'what was paid is what is booked');
  for (const [answer, over, paid] of [['agreed', 1, '{}'], ['neither', 1, null], ['agreed', 0, null]]) {
    await assert.rejects(
      all(server, tenant, 'INSERT INTO pay_run_overpayments VALUES ($1, $2, $3, $4, $5, $6)', [tenant, corrected, employmentId, answer, over, paid]),
      { code: '23514' },
    );
  }
  await assert.rejects(put('DELETE FROM pay_run_overpayments WHERE tenant_id = $1 AND run_id = $2', corrected), /permission denied|is not allowed/);
  await assert.rejects(put('DELETE FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2', corrected), /is not allowed/);
  assert.deepEqual([await changed(again), await changed(corrected)], [[], []], 'a replaced run is not watched');
  const stands = async (of: string) => {
    const shown = await readRun(server, one!, of);
    return 'run' in shown ? [shown.run.replaced, shown.run.corrects, shown.run.correction] : shown.refused[0]!.code;
  };
  const draft = await calculated({ replaces: corrected });
  assert.deepEqual([await stands(corrected), await stands(draft)], [[false, again, draft], [false, corrected, null]]);
  assert.equal(refusal(await calculateRun(server, two!, request, today)), 'already_paid');
  assert.equal(refusal(await calculateRun(server, one!, { ...request, replaces: corrected }, today)), 'not_current');
  assert.equal(refusal(await throwAwayCorrection(server, stranger, draft)), 'not_a_draft');
  const redrafted = await calculated({ replaces: draft });
  assert.deepEqual([await stands(draft), await stands(redrafted), await stands(corrected)], ['unknown_run', [false, corrected, null], [false, again, redrafted]]);
  const mark = async (runId: string, kind: 'paid' | 'filed', on: string | null, actor = one!) => {
    const answer = await markRun(server, actor, { runId, kind, on: on === null ? null : parseDate(on) });
    return answer === undefined ? 'recorded' : refusal(answer);
  };
  const marked = async () => {
    const shown = await readRun(server, one!, redrafted);
    assert.ok('run' in shown);
    return [shown.marks.paidOn, shown.earlier.paid, shown.earlier.filed];
  };
  assert.deepEqual(
    [await mark(redrafted, 'paid', '2026-12-01'), await mark(again, 'paid', '2026-12-01', asClerk!), await mark(again, 'paid', '2999-01-01'), await mark(again, 'paid', '2026-12-01', stranger)],
    ['not_approved', 'not_allowed', 'future_date', 'not_approved'],
  );
  assert.deepEqual(
    [await mark(again, 'paid', '2026-12-01'), await mark(again, 'paid', '2026-12-01'), await mark(corrected, 'filed', '2026-12-02')],
    ['recorded', 'recorded', 'recorded'],
  );
  assert.deepEqual(await marked(), [null, { on: '2026-12-01', direct: false }, { on: '2026-12-02', direct: true }]);
  const exportedMarks = (await readable(tenant, '4-pays')).map((row) => `${row[8]} ${row[9]}`);
  assert.deepEqual([...new Set(exportedMarks)].sort(), [' ', ' 2026-12-02', '2026-12-01 ']);
  assert.equal(await mark(again, 'paid', null), 'recorded');
  assert.deepEqual(await marked(), [null, null, { on: '2026-12-02', direct: true }]);
  assert.deepEqual(
    (await all(server, tenant, `SELECT number, on_date::text AS "on" FROM pay_run_marks WHERE run_id = '${again}' ORDER BY number`)),
    [{ number: 1, on: '2026-12-01' }, { number: 2, on: null }],
  );
  await assert.rejects(put('DELETE FROM pay_run_marks WHERE tenant_id = $1 AND run_id = $2', again), /permission denied|is not allowed/);
  const [employerDay] = await all(server, tenant, `SELECT (now() AT TIME ZONE time_zone)::date::text AS today,
    ((now() AT TIME ZONE time_zone)::date + 1)::text AS tomorrow FROM employers`);
  assert.deepEqual(
    [await mark(again, 'filed', employerDay!['tomorrow'] as string), await mark(again, 'filed', employerDay!['today'] as string)],
    ['future_date', 'recorded'],
  );
  assert.equal(refusal(await throwAwayCorrection(server, one!, corrected)), 'not_a_draft');
  assert.equal(refusal(await throwAwayCorrection(server, asClerk!, redrafted)), 'not_allowed');
  assert.equal(await throwAwayCorrection(server, one!, redrafted), undefined);
  assert.deepEqual([await stands(redrafted), await stands(corrected)], ['unknown_run', [false, again, null]]);
  const leave = async (hundredths: number, replaces?: string) => {
    const record = id();
    await put(`INSERT INTO leave (tenant_id, id, employment_id, taken_on, replaces, kind, taken_seconds, entered_by)
      VALUES ($1, $2, $3, '2027-03-04', $4, 'annual', $5, $6)`, record, employmentId, replaces ?? null, hundredths, clerk);
    return record;
  };
  const takenOff = await leave(28800);
  assert.deepEqual(await changed(corrected), [{ hours: false, leave: true, rate: false }]);
  assert.equal(await approveLeave(server, one!, [await leave(0, takenOff)]), undefined);
  assert.deepEqual(await changed(corrected), []);
  const raise = id();
  await put(`INSERT INTO imports (tenant_id, id, kind, sha256, imported_by) VALUES ($1, $2, 'terms', repeat('a', 64), 'test')`, raise);
  const paidFrom = (dated: string, cents: number) =>
    put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
      work_pattern, holiday_region) VALUES ($1, $2, $3, $4, 'hour-or-piece', $5, 'hour', 'weekly', 'mon=8', 'auckland')`,
      idle, dated, raise, cents);
  await paidFrom('2027-02-25', 3100);
  await paidFrom('2027-03-01', 3000);
  await paidFrom('2027-03-02', 3000);
  assert.deepEqual(await changed(corrected), [], 'the same rate imported again');
  await paidFrom('2027-03-08', 3200);
  assert.deepEqual(await changed(corrected), [], 'a rate from after the period');
  await paidFrom('2027-03-03', 3100);
  assert.deepEqual(await changed(corrected), [{ hours: false, leave: false, rate: true }]);
  const rated = [{ hours: false, leave: false, rate: true }];
  const taken = async (role: string, cycle: 'weekly' | 'monthly') => {
    const late = id();
    await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, $4, '2027-01-04')`, late, person, role);
    await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
      work_pattern, holiday_region) VALUES ($1, $2, '2027-01-04', $3, 'hour-or-piece', 3000, 'hour', $4, 'mon=8', 'auckland')`,
      late, raise, cycle);
    return late;
  };
  const workedBy = async (employment: string, hundredths = 28800, replaces?: string) => {
    const record = id();
    await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds,
      entered_by) VALUES ($1, $2, $3, '2027-03-05', $4, $5, 0, $6)`, record, employment, replaces ?? null, hundredths, clerk);
    return record;
  };
  const porter = await taken('Porter', 'weekly');
  const cleaner = await taken('Cleaner', 'monthly');
  const other = await workedBy(cleaner);
  assert.deepEqual(await changed(corrected), rated, 'no hours or leave yet, or another pay cycle');
  const shift = await workedBy(porter);
  assert.deepEqual(await changed(corrected), [...rated, { hours: false, leave: false, rate: false, added: true }]);
  const cancelled = [await workedBy(porter, 0, shift), await workedBy(cleaner, 0, other)];
  assert.equal(await approveHours(server, one!, cancelled), undefined);
  assert.deepEqual(await changed(corrected), rated, 'cancelled hours add nobody');
  const onlyLeave = id();
  await put(`INSERT INTO leave (tenant_id, id, employment_id, taken_on, kind, taken_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-05', 'annual', 28800, $4)`, onlyLeave, porter, clerk);
  assert.deepEqual(await changed(corrected), [...rated, { hours: false, leave: false, rate: false, added: true }]);
  const back = id();
  await put(`INSERT INTO leave (tenant_id, id, employment_id, taken_on, replaces, kind, taken_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-05', $4, 'annual', 0, $5)`, back, porter, onlyLeave, clerk);
  assert.equal(await approveLeave(server, one!, [back]), undefined);
  const idled = await workedBy(idle);
  assert.deepEqual(await changed(corrected), [{ hours: true, leave: false, rate: true }], 'left without hours, not added');
  assert.equal(await approveHours(server, one!, [await workedBy(idle, 0, idled)]), undefined);
  const overWeek = async (actor: typeof asClerk, from: string, to: string) =>
    (await changedRuns(server, actor!, { from, to })).map((one) => one.id);
  assert.deepEqual(await overWeek(one, '2027-03-07', '2027-03-13'), [corrected]);
  assert.deepEqual(await overWeek(one, '2027-03-08', '2027-03-14'), []);
  assert.deepEqual([await overWeek(asClerk, '2027-03-01', '2027-03-07'), await overWeek(stranger, '2027-03-01', '2027-03-07')], [[], []]);
  const noted = async () =>
    (await changedRuns(server, one!, { from: '2027-03-01', to: '2027-03-07' })).map((of) => [of.id, of.correction, of.inCorrection]);
  assert.deepEqual(await noted(), [[corrected, null, false]]);
  const waiting = await calculated({ replaces: corrected });
  assert.deepEqual(await noted(), [[corrected, waiting, true]]);
  const opened = await readRun(server, one!, corrected);
  assert.ok('run' in opened && opened.run.inCorrection, 'its page says so too');
  const afterChange = await listRuns(server, one!);
  assert.ok(typeof afterChange !== 'string' && 'runs' in afterChange && afterChange.runs.find((run) => run.id === corrected)?.inCorrection, 'and the list');
  const late = await workedBy(porter, 21600, cancelled[0]);
  assert.deepEqual(await noted(), [[corrected, waiting, false]], 'the correction is not told of beside its run');
  assert.equal(await throwAwayCorrection(server, one!, waiting), undefined);
  assert.equal(await approveHours(server, one!, [await workedBy(porter, 0, late)]), undefined);
  assert.deepEqual(
    await all(server, tenant, `SELECT r.replaces, p.pay->'gross'->'minor'->>'$bigint' AS gross, a.own_entry AS own
      FROM pay_runs r JOIN pay_run_pays p ON p.run_id = r.id LEFT JOIN pay_run_approvals a ON a.run_id = r.id
      ORDER BY r.calculated_at`),
    [
      { replaces: null, gross: '24000', own: null },
      { replaces: run, gross: '48000', own: false },
      { replaces: again, gross: '45000', own: false },
    ],
  );
  const posted: Posting[] = [];
  const answering = (state: Answer['state']) => async (posting: Posting) => {
    posted.push(posting);
    return { state, reason: '', ...(state === 'BOOKED' && { bookedDate: posting.pay_date }) };
  };
  const sender = new Database(new pg.Pool({ connectionString: at('payroll_nz_sender') }));
  assert.deepEqual(judge(await sender.read(readFacts), loadMigrations()), []);
  await assert.rejects(sendJournals(sender, tenant, () => Promise.reject(new Error('no answer'))), /no answer/);
  for (const state of ['SAVED', 'SAVED', 'BOOKED'] as const) {
    assert.deepEqual((await sendJournals(sender, tenant, answering(state))).map(({ run }) => run), [again, corrected]);
  }
  const periods = await all(server, tenant, 'SELECT period_from::text AS period_from, period_to::text AS period_to FROM pay_runs WHERE id = $1', [again]);
  const sentFor = ({ period_from, period_to }: Posting) => ({ period_from, period_to });
  assert.deepEqual(sentFor(posted[0]!), periods[0]);
  for (const hidden of ['pay_run_pays', 'pay_runs', 'pay_run_approvals', 'employees', 'employments', 'terms', 'hours', 'leave', 'users']) {
    await assert.rejects(all(sender, tenant, `SELECT * FROM ${hidden}`), /permission denied/, hidden);
  }
  const answers = () => all(sender, tenant, 'SELECT number FROM pay_run_posting_answers ORDER BY number');
  const answersBefore = await answers();
  const booked = posted.at(-1)!;
  assert.deepEqual((await sendAgain(sender, tenant, '2000-01-01', answering('BOOKED'))).map(({ run }) => run), [again, corrected]);
  assert.deepEqual(posted.at(-1), booked);
  assert.deepEqual(await sendAgain(sender, tenant, '2100-01-01', answering('BOOKED')), []);
  assert.deepEqual(await sendAgain(sender, randomUUID(), '2000-01-01', answering('BOOKED')), []);
  assert.deepEqual(await answers(), answersBefore);
  await assert.rejects(sendAgain(sender, tenant, '2000-01-01', () => Promise.reject(new Error('no answer'))), /no answer/);
  await sender.close();
  const told: string[] = [];
  assert.deepEqual(await sendJournals(server, tenant, answering('BOOKED'), ({ run }) => told.push(run)), []);
  assert.equal(told.length, 0);
  assert.deepEqual(posted[2], posted[0]);
  const numbered = (number: number) => journalId(tenant, { ...request, frequency: 'weekly' }, number);
  const wages = ({ lines }: Posting) => lines.find(({ role }) => role === 'ROLE_WAGES')!.amount;
  assert.deepEqual(posted.slice(0, 2).map((one) => [one.id, wages(one), one.replaces]), [
    [numbered(1), '48000', undefined],
    [numbered(2), '48000', numbered(1)],
  ], 'a draft that was never approved has no number, and a run corrected before it was sent goes first');
  assert.equal(refusal(await listRuns(server, asClerk!)), 'not_allowed');
  assert.equal(refusal(await readRun(server, asClerk!, corrected)), 'not_allowed');
  assert.equal(refusal(await readRun(server, stranger, corrected)), 'unknown_run');
  assert.deepEqual(await listRuns(server, stranger), { runs: [], next: null });
  const listed = async (before?: string, size?: number) => {
    const list = await listRuns(server, one!, before, size);
    assert.ok('runs' in list);
    return list;
  };
  const newest = await listed(undefined, 2);
  assert.deepEqual([newest.runs.map(({ id }) => id), newest.next], [[corrected, again], again]);
  const oldest = await listed(again, 2);
  assert.deepEqual([oldest.runs.map(({ id }) => id), oldest.next], [[run], null]);
  assert.deepEqual(
    (await listed()).runs.map(({ id, replaced, paid, grossCents, approvedBy }) => [id, replaced, paid, grossCents, approvedBy !== null]),
    [
      [corrected, false, 1, '48000', true],
      [again, true, 1, '48000', true],
      [run, true, 1, '24000', false],
    ],
  );
  const read = await readRun(server, one!, corrected);
  assert.ok('run' in read);
  const named = (name: string) => ran(['setup', '--tenant', tenant, '--time-zone', 'Pacific/Auckland', '--name', name]);
  const employerOf = async (of: string) => {
    const found = await readRun(server, one!, of);
    assert.ok('employerName' in found);
    return found.employerName;
  };
  assert.equal(read.employerName, null);
  assert.equal((await named('x'.repeat(100))).last, 'the employer’s name is changed');
  assert.equal((await named('Example Bakery Ltd')).last, 'the employer’s name is changed');
  assert.equal((await named('Example Bakery Ltd')).last, 'the employer was already set up like this');
  assert.equal(await employerOf(corrected), null, 'calculated before there was a name');
  assert.equal((await named('Example Breads Ltd')).last, 'the employer’s name is changed');
  const later = await calculated({ replaces: corrected });
  assert.equal(await employerOf(later), 'Example Breads Ltd');
  await named('Example Loaves Ltd');
  assert.equal(await employerOf(later), 'Example Breads Ltd', 'renamed after the run');
  assert.deepEqual(await all(server, theirs, 'SELECT * FROM employer_names'), []);
  await assert.rejects(all(server, tenant, "UPDATE employer_names SET name = 'Other'"), /permission denied/);
  await assert.rejects(all(owner, tenant, "UPDATE employer_names SET name = 'Other'"), /is not allowed/);
  await assert.rejects(all(owner, tenant, 'DELETE FROM employer_names'), /is not allowed/);
  await assert.rejects(all(owner, tenant, 'TRUNCATE employer_names'), /is not allowed/);
  await assert.rejects(all(server, tenant, "INSERT INTO employer_names (tenant_id, name) VALUES ($1, 'Other')", [theirs]), /row-level security/);
  assert.equal((await ran(['setup', '--tenant', tenant, '--time-zone', 'UTC', '--name', 'Refused Ltd'])).status, 2);
  assert.deepEqual(await all(server, tenant, "SELECT FROM employer_names WHERE name = 'Refused Ltd'"), []);
  assert.deepEqual([await stands(corrected), await stands(later)], [[false, again, later], [false, corrected, null]]);
  assert.equal(await approveAsRead(server, two!, later, [{ employmentId, answer: 'paid-back' }]), undefined);
  assert.deepEqual([await stands(corrected), await stands(later)], [[true, again, null], [false, corrected, null]]);
  const answered = await sendJournals(server, tenant, answering('HELD'), ({ run }) => told.push(run));
  assert.deepEqual([answered.map(({ run }) => run), told], [[later], [later]]);
  assert.deepEqual([posted.at(-1)!.id, posted.at(-1)!.replaces], [numbered(3), numbered(2)]);
  assert.deepEqual(
    await all(server, tenant, `SELECT run_id, state FROM pay_run_posting_answers ORDER BY number`),
    [
      ...(['SAVED', 'BOOKED'] as const).flatMap((state) => [again, corrected].map((run_id) => ({ run_id, state }))),
      { run_id: later, state: 'HELD' },
    ],
  );
  for (let again = 0; again < 2; again++) {
    const refused = await sendJournals(server, tenant, answering('REFUSED'));
    assert.deepEqual(refused.map(({ run, answer }) => [run, answer.state]), [[later, 'REFUSED']]);
  }
  const copy = (replaces: string, to = '2027-03-07') =>
    put(`INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date, replaces, without_hours,
      calculated_on, calculated_by) VALUES ($1, gen_random_uuid(), 'weekly', '2027-03-01', $3, '2027-03-10', $2, '{}',
      '2027-03-15', $4)`, replaces, to, first);
  await assert.rejects(copy(run), /duplicate key/);
  await assert.rejects(copy(later, '2027-03-08'), /foreign key/);
  await put(`INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids)
    SELECT $1, run_id, $3, pay, '{}', '{}' FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2`, later, idle);
  const [summed] = (await listed()).runs;
  assert.deepEqual([summed!.id, summed!.paid, summed!.grossCents], [later, 2, '90000']);
  await worked('2027-03-03', await worked('2027-03-03'), 0);
  await worked('2027-03-04');
  assert.deepEqual(
    (await readable(tenant, '4-pays')).map((row) => [row[0], row[3], row[5], row[6], row[7], row[10]]),
    [
      ['2027-03-10', 'E1', 'Cook', 'no', 'yes', '240.00'],
      ['2027-03-10', 'E1', 'Cook', 'yes', 'yes', '480.00'],
      ['2027-03-10', 'E1', 'Cook', 'yes', 'yes', '480.00'],
      ['2027-03-10', 'E1', 'Baker', 'yes', 'no', '450.00'],
      ['2027-03-10', 'E1', 'Cook', 'yes', 'no', '450.00'],
    ],
  );
  assert.deepEqual(
    (await readable(tenant, '5-hours')).map((row) => [row[3], row[4], row[6]]),
    [['2027-03-01', '7', 'yes'], ['2027-03-02', '8', 'yes'], ['2027-03-04', '8', 'no']],
  );
  const goodFriday = parseDate('2027-03-26');
  await approved(goodFriday);
  const answer = { employmentId, date: goodFriday, working: false, reason: 'the usual roster' };
  const mistaken = await answerWorkingDay(server, one!, answer);
  assert.ok('id' in mistaken);
  assert.ok('id' in (await answerWorkingDay(server, one!, { ...answer, working: true, replaces: mistaken.id })));
  const easter = { ...request, from: parseDate('2027-03-22'), to: parseDate('2027-03-28'), payDate: parseDate('2027-03-31') };
  const holiday = await calculateRun(server, one!, easter, parseDate('2027-03-29'));
  assert.ok('id' in holiday, JSON.stringify(holiday));
  assert.equal(await approveAsRead(server, two!, holiday.id), undefined);
  const earned = await readRun(server, one!, holiday.id);
  assert.ok('pays' in earned);
  assert.deepEqual(earned.pays.map(({ alternativeDates, pay }) => [alternativeDates, pay.gross.minor]), [[[goodFriday], 36_000n]]);
  const easterMonday = { ...answer, date: parseDate('2027-03-29'), working: true, averagePay: true };
  const confirmed = await answerWorkingDay(server, one!, easterMonday);
  assert.ok('id' in confirmed);
  const { employments } = await server.withTenant(tenant, (client) =>
    runFacts(client, tenant, parseDate('2027-03-29'), parseDate('2027-04-04')),
  );
  assert.equal(employments[0]!.terms[0]!.holidayRegion, 'nelson');
  await put(`WITH run AS (INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date, without_hours,
      calculated_on, calculated_by) VALUES ($1, gen_random_uuid(), 'weekly', '2027-05-03', '2027-05-09', '2027-05-12', '{}',
      '2027-05-10', $2) RETURNING id),
    paid AS (INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids)
      SELECT $1, run.id, p.employment_id, p.pay, '{}', '{}' FROM run, pay_run_pays p WHERE p.tenant_id = $1 AND p.run_id = $3)
    INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry) SELECT $1, id, $2, true FROM run`, first, holiday.id);
  await assert.rejects(sendJournals(server, tenant, answering('BOOKED')), /has no journal kept/);
  assert.equal(await keepMissingJournals(server, tenant), 1, 'approved before journals were kept');
  assert.equal(await keepMissingJournals(server, tenant), 0);
  const twin = () => put(`WITH run AS (INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date,
      without_hours, calculated_on, calculated_by) VALUES ($1, gen_random_uuid(), 'weekly', '2027-06-07', '2027-06-13',
      '2027-06-16', '{}', '2027-06-14', $2) RETURNING id),
    paid AS (INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids)
      SELECT $1, run.id, p.employment_id, p.pay, '{}', '{}' FROM run, pay_run_pays p WHERE p.tenant_id = $1 AND p.run_id = $3)
    INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry) SELECT $1, id, $2, true FROM run`, first, holiday.id);
  await twin();
  await twin();
  const atOnce = await Promise.all([keepMissingJournals(server, tenant), keepMissingJournals(server, tenant)]);
  assert.equal(atOnce[0]! + atOnce[1]!, 2);
  assert.deepEqual(
    await all(server, tenant, `SELECT i.number FROM pay_run_journal_ids i JOIN pay_runs r ON r.id = i.run_id
      WHERE r.period_from = '2027-06-07' ORDER BY i.number`),
    [{ number: 1 }, { number: 2 }],
  );
  const lost = (await all(server, tenant, `SELECT i.run_id, i.journal_id FROM pay_run_journal_ids i
    JOIN pay_runs r ON r.id = i.run_id WHERE r.period_from = '2027-06-07' AND i.number = 1`))[0]!;
  assert.equal(await recordLost(server, tenant, lost.run_id as string), false, 'accounting has said nothing of it');
  await put(`INSERT INTO pay_run_postings (tenant_id, run_id, posting)
    VALUES ($1, $2, json_build_object('id', $3::text, 'pay_date', '2027-06-16', 'lines', '[]'::json))`, lost.run_id, lost.journal_id);
  const said = async () => {
    const shown = await readRun(server, one!, lost.run_id as string);
    return 'refused' in shown ? shown : [shown.idInUse, shown.notYetBooked];
  };
  const hasAnswered = (state: string, reason: string) =>
    put(`INSERT INTO pay_run_posting_answers (tenant_id, run_id, journal_id, state, reason)
      VALUES ($1, $2, $3, '${state}', '${reason}')`, lost.run_id, lost.journal_id);
  for (const state of ['SAVED', 'HELD']) {
    await hasAnswered(state, '');
    assert.deepEqual(await said(), [false, true], state);
  }
  await hasAnswered('NOT_SAVED', 'ID_IN_USE');
  assert.deepEqual(await said(), [true, false]);
  assert.equal(await recordLost(server, tenant, lost.run_id as string), true);
  assert.equal(await recordLost(server, tenant, lost.run_id as string), false, 'recorded once');
  assert.deepEqual(await said(), [false, false]);
  assert.deepEqual(
    await all(server, tenant, `SELECT number FROM pay_run_journal_ids WHERE run_id = '${lost.run_id as string}' ORDER BY number`),
    [{ number: 1 }, { number: 3 }],
  );
  await put(`WITH run AS (INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date,
      without_hours, calculated_on, calculated_by) VALUES ($1, gen_random_uuid(), 'weekly', '2027-06-14', '2027-06-20',
      '2027-06-23', '{}', '2027-06-21', $2) RETURNING id),
    paid AS (INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids)
      SELECT $1, run.id, p.employment_id, p.pay, '{}', '{}' FROM run, pay_run_pays p WHERE p.tenant_id = $1 AND p.run_id = $3),
    approval AS (INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry) SELECT $1, id, $2, true FROM run)
    INSERT INTO pay_run_postings (tenant_id, run_id, posting)
    SELECT $1, id, json_build_object('id', id, 'pay_date', '2027-06-23', 'lines', '[]'::json) FROM run`, first, holiday.id);
  assert.equal(await keepMissingJournals(server, tenant), 1);
  assert.deepEqual(
    await all(server, tenant, `SELECT i.number FROM pay_run_journal_ids i JOIN pay_runs r ON r.id = i.run_id
      WHERE r.period_from = '2027-06-14'`),
    [],
    'a run sent under its own id keeps it',
  );
  const [kept, source] = await Promise.all(
    [`pay_date = '2027-05-12'`, `id = '${holiday.id}'`].map((which) =>
      all(server, tenant, `SELECT lines FROM pay_run_journals JOIN pay_runs r ON r.id = run_id WHERE r.${which}`),
    ),
  );
  assert.equal(source!.length, 1);
  assert.deepEqual(kept, source);
  const { past } = employments.find(({ id }) => id === employmentId)!;
  assert.deepEqual(
    past.runs.map(({ periodTo }) => periodTo).sort(),
    ['2027-03-07', '2027-03-28'],
    'runs replaced or not approved are not past pay',
  );
  const paid = past.runs.find(({ periodTo }) => periodTo === '2027-03-28')!;
  assert.deepEqual([paid.grossCents, paid.leaveDays, paid.recordIds.length], [36_000n, [goodFriday], 1]);
  const { starts } = employments.find(({ id }) => id === employmentId)!;
  const of = { starts, switchesOn: undefined, from: parseDate('2027-03-29') };
  assert.match(String(averageOf(past, of)), /2027-03-04 are in no approved pay run/);
  const average = averageOf({ ...past, records: past.records.filter(({ date }) => date !== '2027-03-04') }, of);
  assert.equal(typeof average === 'string' ? average : average.minor, 27_000n);
  assert.ok(past.records.some(({ id }) => paid.recordIds.includes(id)), 'the hours paid are among the records');
  const away = async (date: string, kind: 'alternative') => {
    const result = await enterLeave(server, one!, { employmentId, date: parseDate(date), takenSeconds: 28800n, kind });
    assert.ok('id' in result, JSON.stringify(result));
    assert.equal(await approveLeave(server, two!, [result.id]), undefined);
    assert.ok('id' in (await answerWorkingDay(server, one!, { ...answer, date: parseDate(date), working: true, paySeconds: 28800n })));
    return result.id;
  };
  const stayed = await answerWorkingDay(server, one!, { ...easterMonday, working: false, averagePay: false, replaces: confirmed.id });
  assert.ok('id' in stayed);
  const dayOff = await away('2027-03-30', 'alternative');
  const week = { ...request, from: parseDate('2027-03-29'), to: parseDate('2027-04-04'), payDate: parseDate('2027-04-07') };
  const rested = await calculateRun(server, one!, week, parseDate('2027-04-05'));
  assert.ok('id' in rested, JSON.stringify(rested));
  assert.equal(await approveAsRead(server, two!, rested.id), undefined);
  const removed = await enterLeave(server, one!, { employmentId, date: parseDate('2027-03-30'), takenSeconds: 0n, kind: 'alternative', replaces: dayOff });
  assert.ok('id' in removed, JSON.stringify(removed));
  assert.equal(await approveLeave(server, two!, [removed.id]), undefined);
  await away('2027-03-31', 'alternative');
  const redone = await calculateRun(server, one!, { ...week, replaces: rested.id }, parseDate('2027-04-05'));
  assert.ok('id' in redone, JSON.stringify(redone));
  assert.equal(await approveAsRead(server, two!, redone.id), undefined);
  await away('2027-04-13', 'alternative');
  const next = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-04-12'), parseDate('2027-04-18'), parseDate('2027-04-05')));
  const balance = next.employments.find(({ id }) => id === employmentId)!;
  assert.deepEqual([balance.taken, balance.earned], [[{ kind: 'alternative', date: '2027-03-31' }], [goodFriday]]);
  assert.deepEqual(balance.leave.map(({ kind, seconds }) => [kind, seconds]), [['alternative', 28800n]]);
  const muchLater = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-07-05'), parseDate('2027-07-11'), parseDate('2027-07-12')));
  assert.ok(muchLater.employments.find(({ id }) => id === employmentId)!.answers.has(goodFriday), 'answers reach back to a holiday begun in an earlier run');
  await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
    work_pattern, holiday_region, week_day_hundredths, day_seconds, agreed_by, agreed_on)
    VALUES ($1, $2, '2027-04-12', $3, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland', 500, 28800, 'both', '2027-04-12')`,
    employmentId, importId);
  const mistyped = await recordHolidayPayAgreement(server, one!, { employmentId, agreedOn: parseDate('2026-11-01') });
  assert.ok('id' in mistyped);
  const agreedAgain = { employmentId, agreedOn: parseDate('2026-12-01'), replaces: mistyped.id };
  assert.ok('id' in (await recordHolidayPayAgreement(server, one!, agreedAgain)));
  await put(`INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date, without_hours, calculated_on,
    calculated_by) VALUES ($1, $2, 'weekly', '2027-04-05', '2027-04-11', '2027-04-14', '{}', '2027-04-12', $3)`, importId, first);
  await put(`INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids)
    SELECT $1, $3, employment_id, replace(pay::text, '"alternative"', '"annual"')::jsonb, '{}', '{}' FROM pay_run_pays
    WHERE tenant_id = $1 AND run_id = $2`, redone.id, importId);
  await put('INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry) VALUES ($1, $2, $3, false)', importId, second);
  const holidaying = async () => {
    for (const [date, kind] of [['2027-04-14', 'annual'], ['2027-04-15', 'unpaid']] as const) {
      await enterLeave(server, one!, { employmentId, date: parseDate(date), takenSeconds: 28800n, kind });
    }
    const facts = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-04-12'), parseDate('2027-04-18'), parseDate('2027-04-19')));
    return facts.employments.find(({ id }) => id === employmentId)!;
  };
  const holidayed = await holidaying();
  assert.deepEqual([holidayed.holidayPayAgreedOn, holidayed.hasUnpaidLeave], ['2026-12-01', true]);
  assert.deepEqual(holidayed.terms.find(({ dated }) => dated === '2027-04-12')!.agreedWeek,
    { daysInHundredths: 500n, daySeconds: 28800n, agreedBy: 'both', agreedOn: '2027-04-12' });
  assert.deepEqual(holidayed.taken!.filter(({ kind }) => kind === 'annual'), [{ kind: 'annual', date: '2027-03-31', cents: 24000n, periodFrom: '2027-04-05', periodTo: '2027-04-11' }]);
  assert.ok(holidayed.past.runs.length, 'annual holidays need the past pay');
  await put(`INSERT INTO opening_leave (tenant_id, employment_id, import_id, advance_hundredths, cashed_up_hundredths,
    alternative_hundredths, unpaid_weeks_agreed, unpaid_weeks_other, annual_since, annual_hundredths)
    VALUES ($1, $2, $3, 100, 0, 0, 0, 2, '2027-01-04', 1500)`, idle, importId);
  await enterLeave(server, one!, { employmentId: idle, date: parseDate('2027-04-14'), takenSeconds: 28800n, kind: 'annual' });
  const brought = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-04-12'), parseDate('2027-04-18'), parseDate('2027-04-19')));
  const { hasUnpaidLeave, openingLeave: opening } = brought.employments.find(({ id }) => id === idle)!;
  assert.deepEqual([hasUnpaidLeave, opening!.annualSince, opening!.annualHundredths, opening!.advanceHundredths], [true, '2027-01-04', 1500n, 100n]);
  await put(`UPDATE employments SET ends = '2027-04-14', end_reason = 'resigned' WHERE tenant_id = $1 AND id = $2`, employmentId);
  const leaving = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-04-12'), parseDate('2027-04-18')));
  const [earliest] = leaving.employments.find(({ id }) => id === employmentId)!.past.runs.toSorted((a, b) => a.periodTo.localeCompare(b.periodTo));
  assert.deepEqual([earliest!.paidOn, earliest!.extraCents], ['2027-03-10', 0n]);
  for (const table of ['pay_runs', 'pay_run_pays', 'pay_run_approvals', 'pay_run_postings', 'pay_run_posting_answers']) {
    assert.equal(await count(theirs, table), 0);
    const refusedDelete = table === 'pay_runs' || table === 'pay_run_pays' ? /is not allowed/ : /permission denied/;
    await assert.rejects(all(server, tenant, `DELETE FROM ${table}`), refusedDelete);
    await assert.rejects(all(owner, tenant, `UPDATE ${table} SET tenant_id = tenant_id`), /is not allowed/);
    await assert.rejects(all(owner, tenant, `DELETE FROM ${table}`), /is not allowed/);
    await assert.rejects(all(owner, tenant, `TRUNCATE ${table} CASCADE`), /is not allowed/);
  }
  const extra = id();
  await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-08', 28800, 3600, $4)`, extra, employmentId, clerk);
  assert.equal(await approveHours(server, one!, [extra]), undefined);
  const busy = await calculated({ from: parseDate('2027-03-08'), to: parseDate('2027-03-14'), payDate: parseDate('2027-03-15') });
  const [{ gross }] = await all(server, tenant, `SELECT pay->'gross'->'minor'->>'$bigint' AS gross FROM pay_run_pays WHERE run_id = $1`, [busy]);
  assert.equal(gross, '28500');
  await all(
    server,
    tenant,
    `INSERT INTO pay_run_posting_answers (tenant_id, run_id, state, reason, answered_at)
     VALUES ('${tenant}', '${corrected}', 'BOOKED', '', '2050-01-09 11:30:00+00')`,
  );
  assert.equal((await sendAgain(server, tenant, '2050-01-10', answering('BOOKED'))).length, 1, 'already the 10th in New Zealand');
  assert.deepEqual(await sendAgain(server, tenant, '2050-01-11', answering('BOOKED')), []);
  await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per,
    overtime_rate_cents, pay_cycle, work_pattern, holiday_region)
    VALUES ($1, $2, '2027-06-09', $3, 'hour-or-piece', 3000, 'hour', 4500, 'weekly', 'mon=8', 'auckland')`, idle, importId);
  for (const [date, ordinary, overtime] of [['2027-06-07', 0, 3600], ['2027-06-08', 28800, 0], ['2027-06-09', 0, 3600]]) {
    await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
      VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, $6)`, idle, date, ordinary, overtime, clerk);
  }
  const june = await listHours(server, one!, { from: parseDate('2027-06-07'), to: parseDate('2027-06-13') });
  assert.ok(Array.isArray(june));
  assert.deepEqual(june.map((record) => record.noOvertimeRate), [true, false, false], 'only overtime on a day whose terms give no rate');
  const earlierMonday = await approved('2027-02-15');
  const earlierWeek = { from: parseDate('2027-02-15'), to: parseDate('2027-02-21'), payDate: parseDate('2027-02-24') };
  const paidEarlier = await calculated(earlierWeek);
  assert.equal(await approveAsRead(server, two!, paidEarlier), undefined);
  await approved('2027-02-15', earlierMonday, 0);
  const emptied = await calculated({ ...earlierWeek, replaces: paidEarlier });
  const paidMark = (on: string | null) =>
    markRun(server, two!, { runId: paidEarlier, kind: 'paid', on: on === null ? null : parseDate(on) });
  assert.equal(await paidMark('2026-12-01'), undefined);
  assert.equal(refusal(await approveAsRead(server, two!, emptied, [{ employmentId, answer: 'not-paid' }])), 'marked_paid');
  assert.equal(await paidMark(null), undefined);
  assert.equal(await approveAsRead(server, two!, emptied, [{ employmentId, answer: 'not-paid' }]), undefined);
  assert.deepEqual(await all(server, tenant, `SELECT lines FROM pay_run_journals WHERE run_id = '${emptied}'`), [{ lines: [] }]);
  await keepMissingJournals(server, tenant);
  const toBook = (await sendJournals(server, tenant, answering('REFUSED'))).map(({ run }) => run);
  assert.deepEqual([toBook.includes(paidEarlier), toBook.includes(emptied)], [true, false]);
  const driver = id();
  await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, 'Driver', '2027-01-04')`,
    driver, person);
  const paidAs = (dated: string, fixedBy: string, rate: number, per: string) =>
    put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
      work_pattern, holiday_region) VALUES ($1, $2, $3, $4, $5, $6, $7, 'weekly', 'mon=8', 'auckland')`,
      driver, dated, importId, fixedBy, rate, per);
  await paidAs('2027-01-04', 'other', 6_000_000, 'year');
  await approved('2027-02-22');
  const nextWeek = { ...request, from: parseDate('2027-02-22'), to: parseDate('2027-02-28'), payDate: parseDate('2027-03-03') };
  assert.equal(refusal(await calculateRun(server, one!, nextWeek, today)), 'cannot_pay');
  const leaveOut = [{ employmentId: driver, note: 'away' }];
  const without = await calculated({ ...nextWeek, leaveOut });
  assert.equal(refusal(await approveRun(server, two!, without)), 'unconfirmed');
  assert.equal(refusal(await approveRun(server, two!, without, [], [driver, id()])), 'unconfirmed');
  assert.equal(await approveAsRead(server, two!, without, [], [driver]), undefined);
  assert.equal(await throwAwayCorrection(server, one!, await calculated({ ...nextWeek, replaces: without, leaveOut })), undefined);
  assert.deepEqual(await changed(without), [], 'a person left out is not someone added since');
  assert.deepEqual((await readable(tenant, '9-left-out')).map((row) => [row[5], row[9]]), [['Driver', 'away']]);
  await assert.rejects(all(owner, tenant, 'DELETE FROM pay_run_left_out'), /is not allowed/);
  await paidAs('2027-02-22', 'hour-or-piece', 3000, 'hour');
  const [hers] = [id()];
  await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-02-22', 28800, 0, $4)`, hers, driver, clerk);
  assert.equal(await approveHours(server, one!, [hers]), undefined);
  const takingIn = await readRun(server, one!, await calculated({ ...nextWeek, replaces: without, leaveOut }));
  assert.ok('run' in takingIn);
  assert.deepEqual([takingIn.run.takenIn, takingIn.run.leftOut], [[driver], []]);
  assert.equal(refusal(await approveRun(server, two!, takingIn.run.id)), 'unasked');
  assert.equal(refusal(await approveRun(server, two!, takingIn.run.id, [], [], [driver, id()])), 'unasked');
  const paidElsewhere = [{ employmentId: driver, note: null, paidElsewhere: true }];
  assert.equal(refusal(await calculateRun(server, one!, { ...nextWeek, leaveOut: paidElsewhere }, today)), 'not_left_out');
  const others = await calculated({ ...nextWeek, replaces: takingIn.run.id, leaveOut: paidElsewhere });
  assert.equal(await approveAsRead(server, two!, others, [], [driver]), undefined, 'the correction for everyone else is approved');
  const [sickDay] = [id()];
  await put(`INSERT INTO leave (tenant_id, id, employment_id, taken_on, kind, taken_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-01', 'sick', 28800, $4)`, sickDay, driver, clerk);
  assert.equal(await approveLeave(server, one!, [sickDay]), undefined);
  const marchRun = await calculateRun(server, one!, { ...request, from: parseDate('2027-03-01'), to: parseDate('2027-03-07'), payDate: parseDate('2027-03-10') }, today);
  assert.ok('refused' in marchRun);
  const overMarch = marchRun.refused.map(({ message }) => message).join();
  assert.match(overMarch, /Driver: has paid leave on 2027-03-01 before it is earned/);
  assert.doesNotMatch(overMarch, /left out/, 'a sick day does not look back over the period left out');
  const rolledBack = new Error('rolled back');
  await assert.rejects(server.withTenant(tenant, async (client) => {
    const enter = (entry: string, on: string, kind: string, seconds: number, replaces: string | null = null) =>
      client.query(`INSERT INTO leave (tenant_id, id, employment_id, taken_on, kind, taken_seconds, entered_by, replaces)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [tenant, entry, driver, on, kind, seconds, clerk, replaces]);
    const withdrawn = id();
    await enter(id(), '2027-02-23', 'annual', 28800);
    await enter(id(), '2027-02-24', 'sick', 28800);
    await enter(withdrawn, '2027-02-25', 'alternative', 28800);
    await enter(id(), '2027-02-25', 'alternative', 0, withdrawn);
    const kinds = async () => (await runFacts(client, tenant, parseDate('2027-03-01'), parseDate('2027-03-07')))
      .employments.find((one) => one.id === driver)!.past.leftOut.flatMap(({ holidays }) => holidays).sort();
    assert.deepEqual(await kinds(), ['annual']);
    await enter(id(), '2027-02-26', 'alternative', 28800);
    assert.deepEqual(await kinds(), ['alternative', 'annual']);
    throw rolledBack;
  }), rolledBack);
  const leftFor = async (run: string) => {
    const read = await readRun(server, one!, run);
    assert.ok('run' in read);
    return read.run.leftOut.filter((person) => person.employmentId === driver).map(({ reason }) => reason);
  };
  const febRecord = {
    runId: others,
    employmentId: driver,
    replaces: null,
    record: {
      paidOn: today,
      lines: [{ kind: 'time-worked' as const, amountCents: 24_000n, contractual: true, regular: true }],
      days: [{ date: parseDate('2027-02-22'), day: 'worked' as const, hoursHundredths: 800 }],
      leave: [],
      publicHolidays: [],
      anniversaryDay: null,
    },
  };
  const febRecorded = await recordElsewhere(server, one!, febRecord, today);
  assert.ok('id' in febRecorded, JSON.stringify(febRecorded));
  const febDraft = await calculated({ ...nextWeek, replaces: others });
  assert.deepEqual(await leftFor(febDraft), ['was paid for this period another way']);
  const febTakeBack = { ...febRecord, replaces: febRecorded.id, record: null };
  assert.equal(refusal(await recordElsewhere(server, one!, { ...febTakeBack, replaces: null }, today)), 'invalid_record');
  const febTaken = await recordElsewhere(server, one!, febTakeBack, today);
  assert.ok('id' in febTaken);
  assert.deepEqual(await recordElsewhere(server, one!, febTakeBack, today), febTaken);
  const gone = await readElsewhere(server, one!, others, driver);
  assert.ok('current' in gone);
  assert.deepEqual(gone.current, { id: febTaken.id, record: null });
  const forgotten = await readRun(server, one!, others);
  assert.ok('run' in forgotten);
  assert.deepEqual(forgotten.run.leftOut.map((one) => one.recorded), [false]);
  assert.deepEqual(await leftFor(febDraft), [takenBackReason]);
  assert.deepEqual(await leftFor(others), [takenBackReason], 'the earlier yes is no longer said');
  assert.equal(refusal(await approveRun(server, two!, febDraft, [], [driver])), 'changed');
  const paidHere = await calculated({ ...nextWeek, replaces: febDraft });
  const takenInAgain = await readRun(server, one!, paidHere);
  assert.ok('run' in takenInAgain);
  assert.deepEqual([takenInAgain.run.takenIn, takenInAgain.run.leftOut], [[driver], []]);
  assert.equal(await approveAsRead(server, two!, paidHere, [], [], [driver]), undefined);
  const march = { ...request, from: parseDate('2027-03-15'), to: parseDate('2027-03-21'), payDate: parseDate('2027-03-24') };
  const [ill] = [id()];
  await put(`INSERT INTO leave (tenant_id, id, employment_id, taken_on, kind, taken_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-18', 'sick', 28800, $4)`, ill, driver, clerk);
  assert.equal(await approveLeave(server, one!, [ill]), undefined);
  const afterwards = async (asked: Parameters<typeof calculateRun>[2]) => {
    const made = await calculateRun(server, one!, asked, parseDate('2027-03-29'));
    assert.ok('id' in made, JSON.stringify(made));
    return made.id;
  };
  await approved('2027-03-15');
  const [marchShift] = [id()];
  await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
    VALUES ($1, $2, $3, '2027-03-15', 28800, 0, $4)`, marchShift, driver, clerk);
  assert.equal(await approveHours(server, one!, [marchShift]), undefined);
  await paidAs('2027-03-15', 'other', 6_000_000, 'year');
  const skipped = await afterwards({ ...march, leaveOut });
  assert.equal(await approveAsRead(server, two!, skipped, [], [driver]), undefined);
  const paidOn = parseDate('2027-03-24');
  const record = {
    paidOn,
    lines: [{ kind: 'time-worked' as const, amountCents: 24_000n, contractual: true, regular: true }],
    days: [{ date: parseDate('2027-03-16'), day: 'worked' as const, hoursHundredths: 800 }],
    leave: [{ date: parseDate('2027-03-17'), kind: 'bereavement' as const }],
    publicHolidays: [],
    anniversaryDay: null,
  };
  const recording = { runId: skipped, employmentId: driver, replaces: null, record };
  assert.equal(refusal(await recordElsewhere(server, asClerk!, recording, paidOn)), 'not_allowed');
  assert.equal(refusal(await recordElsewhere(server, one!, { ...recording, employmentId }, paidOn)), 'not_left_out');
  const notTheirDay = { ...record, anniversaryDay: { date: parseDate('2027-03-16'), worked: true, alternativeOwed: true } };
  assert.equal(refusal(await recordElsewhere(server, one!, { ...recording, record: notTheirDay }, paidOn)), 'invalid_record');
  const recorded = await recordElsewhere(server, one!, recording, paidOn);
  assert.ok('id' in recorded);
  assert.equal(refusal(await recordElsewhere(server, one!, { ...recording, record: { ...record, leave: [] } }, paidOn)), 'not_current');
  assert.deepEqual(await recordElsewhere(server, one!, recording, paidOn), recorded);
  const amended = await recordElsewhere(server, one!, { ...recording, replaces: recorded.id }, paidOn);
  assert.ok('id' in amended);
  assert.equal(refusal(await readElsewhere(server, asClerk!, skipped, driver)), 'not_allowed');
  const shown = await readElsewhere(server, one!, skipped, driver);
  assert.ok('current' in shown);
  assert.deepEqual([shown.holidays, shown.onRecord], [[], [
    { date: '2027-03-15', kind: 'hours', leave: null, hoursHundredths: 800 },
    { date: '2027-03-18', kind: 'leave', leave: 'sick', hoursHundredths: 800 },
  ]]);
  assert.equal(shown.current?.id, amended.id);
  assert.equal(refusal(await readElsewhere(server, one!, skipped, employmentId)), 'not_left_out');
  const onRecord = await readRun(server, one!, skipped);
  assert.ok('run' in onRecord);
  assert.deepEqual(onRecord.run.leftOut.map((one) => [one.employmentId, one.recorded]), [[driver, true]]);
  await assert.rejects(all(owner, tenant, 'UPDATE pay_elsewhere SET record = record'), /is not allowed/);
  await assert.rejects(all(owner, tenant, 'DELETE FROM pay_elsewhere'), /is not allowed/);
  const ahead = { ...recording, record: { ...record, paidOn: parseDate('2999-01-01') } };
  assert.equal(refusal(await recordElsewhere(server, one!, ahead)), 'invalid_record', 'today is the employer\'s day');
  const afterMarch = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-03-22'), parseDate('2027-03-28')));
  const seen = afterMarch.employments.find((one) => one.id === driver)!;
  assert.deepEqual(seen.past.leftOut.at(-1)!.elsewhere, record);
  const across = await server.withTenant(tenant, (client) => runFacts(client, tenant, parseDate('2027-03-17'), parseDate('2027-03-23')));
  assert.ok(across.employments.find((one) => one.id === driver)!.paidAcross, 'an overlapping period finds the record');
  assert.equal(seen.paidAcross, undefined);
  assert.deepEqual(seen.taken!.map(({ kind, date }) => [date, kind]).filter(([date]) => date! >= '2027-03-15').sort(), [
    ['2027-03-17', 'bereavement'],
    ['2027-03-18', 'sick'],
  ]);
  const marchAgain = await readRun(server, one!, await afterwards({ ...march, replaces: skipped }));
  assert.ok('run' in marchAgain);
  assert.deepEqual(marchAgain.run.leftOut.filter((one) => one.employmentId === driver).map(({ reason }) => reason), ['was paid for this period another way']);
  await put(`WITH run AS (INSERT INTO pay_runs (tenant_id, id, pay_cycle, period_from, period_to, pay_date, without_hours,
      calculated_on, calculated_by) VALUES ($1, gen_random_uuid(), 'fortnightly', '2027-03-08', '2027-03-21', '2027-03-24', '{}',
      '2027-03-22', $2) RETURNING id),
    paid AS (INSERT INTO pay_run_pays (tenant_id, run_id, employment_id, pay, hours_ids, leave_ids)
      SELECT $1, run.id, $3, p.pay, '{}', '{}' FROM run, pay_run_pays p WHERE p.tenant_id = $1 AND p.employment_id = $3 LIMIT 1)
    INSERT INTO pay_run_approvals (tenant_id, run_id, approved_by, own_entry) SELECT $1, id, $2, true FROM run`, clerk, driver);
  assert.equal(refusal(await recordElsewhere(server, one!, recording, paidOn)), 'not_left_out', 'a run has paid them since');
  assert.equal(refusal(await readElsewhere(server, one!, skipped, driver)), 'not_left_out');
});

async function readable(tenant: string, name: string): Promise<string[][]> {
  const files = plainFiles.filter((file) => file.name === `plain/${name}.csv`);
  return server.withTenant(tenant, async (client) => {
    const rows: string[][] = [];
    for await (const { data } of plainParts(client, tenant, files)) rows.push(...parseCsv(String(data)).slice(1));
    return rows;
  });
}

test('a last day recorded after a run was approved is told until a correction pays what was owed', async () => {
  const tenant = randomUUID();
  await setup(tenant, 'Pacific/Auckland');
  const [importId, clerk, owning] = [randomUUID(), randomUUID(), randomUUID()];
  const put = (text: string, ...values: unknown[]) => all(server, tenant, text, [tenant, ...values]);
  await put(`INSERT INTO imports (tenant_id, id, kind, sha256, imported_by) VALUES ($1, $2, 'terms', repeat('0', 64), 'x')`, importId);
  for (const [user, role] of [[clerk, 'clerk'], [owning, 'owner']]) {
    await put('INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, $3, $4)', user, 'Hana', role);
    await put(`INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
      VALUES ($1, $2, $2, 'google', 'issuer', $3)`, user, randomUUID());
  }
  const owner = { tenant, user: owning };
  const employed = async (code: string, starts = '2027-03-01') => {
    const [person, employmentId] = [randomUUID(), randomUUID()];
    await put(`INSERT INTO employees (tenant_id, id, code, name, born, ird_state, bank_state)
      VALUES ($1, $2, $3, $3, '1990-01-01', 'not-given', 'not-given')`, person, code);
    await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, 'Cook', $4)`, employmentId, person, starts);
    await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
      work_pattern, holiday_region) VALUES ($1, $2, '2027-03-01', $3, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland')`,
      employmentId, importId);
    await put(`INSERT INTO declarations (tenant_id, employee_id, dated, received, import_id, tax_code, kiwisaver)
      VALUES ($1, $2, '2027-03-01', '2027-03-01', $3, 'M', 'not-a-member')`, person, importId);
    return employmentId;
  };
  const worked = async (employmentId: string, date: string) => {
    const record = randomUUID();
    await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
      VALUES ($1, $2, $3, $4, 28800, 0, $5)`, record, employmentId, date, clerk);
    assert.equal(await approveHours(server, owner, [record]), undefined);
  };
  const [inside, lastDay, idle] = [await employed('E1'), await employed('E2'), await employed('E3')];
  await worked(inside, '2027-03-01');
  await worked(lastDay, '2027-03-01');
  const calculated = async (from: string, change: object = {}) => {
    const request = { frequency: 'weekly', from: parseDate(from), to: addDays(parseDate(from), 6), payDate: addDays(parseDate(from), 9) } as const;
    const result = await calculateRun(server, owner, { ...request, ...change }, parseDate('2027-03-29'));
    assert.ok('id' in result, JSON.stringify(result));
    return result.id;
  };
  const approved = async (run: string) => {
    assert.equal(await approveAsRead(server, owner, run), undefined);
    return run;
  };
  const leaves = (employmentId: string, ends: string) =>
    put(`UPDATE employments SET ends = $3, end_reason = 'resigned', ends_recorded_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2`, employmentId, ends);
  const shown = async (run: string) => {
    const read = await readRun(server, owner, run);
    assert.ok('run' in read);
    return read;
  };
  const told = async (code: string) => [...(await paidAfter(server, tenant, code)).values()].flat();
  const first = await approved(await calculated('2027-03-01'));
  await leaves(inside, '2027-03-03');
  await leaves(lastDay, '2027-03-07');
  await leaves(idle, '2027-03-04');
  await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts)
    SELECT tenant_id, $2, employee_id, 'Driver', '2027-06-01' FROM employments WHERE tenant_id = $1 AND id = $3`, randomUUID(), inside);
  assert.deepEqual([...(await paidAfter(server, tenant, 'E1')).keys()], [inside], 'the job that ended, not the other one');
  const paid = { from: '2027-03-01', to: '2027-03-07', run: first, correction: null };
  assert.deepEqual([await told('E1'), await told('E2'), await told('E3')], [[paid], [paid], [paid]]);
  assert.deepEqual((await shown(first)).afterLastDay.map((one) => one.lastDay).toSorted(), ['2027-03-03', '2027-03-04', '2027-03-07']);
  const correction = await calculated('2027-03-01', { replaces: first });
  assert.deepEqual(await told('E2'), [{ ...paid, correction }]);
  const owed = await shown(correction);
  assert.deepEqual(owed.afterLastDay, []);
  const gross = new Map(owed.pays.map(({ employmentId, pay }) => [employmentId, pay.gross.minor]));
  assert.deepEqual([gross.get(inside), gross.get(lastDay)], [25920n, 25920n], '8 hours at $30 and 8% holiday pay on them');
  assert.equal(gross.get(idle), 0n, 'no hours, and still taken in as ended');
  await approved(correction);
  assert.deepEqual([await told('E1'), await told('E2'), await told('E3')], [[], [], []]);
  assert.deepEqual((await shown(first)).afterLastDay, [], 'replaced');
  const later = await employed('E4');
  await worked(later, '2027-03-08');
  const second = await approved(await calculated('2027-03-08'));
  await leaves(later, '2027-03-07');
  assert.deepEqual(await told('E4'), [{ from: '2027-03-08', to: '2027-03-14', run: second, correction: null }]);
  const again = await calculateRun(server, owner,
    { frequency: 'weekly', from: parseDate('2027-03-08'), to: parseDate('2027-03-14'), payDate: parseDate('2027-03-17'), replaces: second },
    parseDate('2027-03-29'));
  const code = (result: object) => ('refused' in result ? (result.refused as { code: string }[])[0]!.code : undefined);
  assert.match(JSON.stringify(again), /cannot_correct.*E4 .*after their last day, 2027-03-07/, 'hours are still entered');
  const [gone, stays] = [await employed('E5'), await employed('E6')];
  await worked(gone, '2027-03-15');
  await worked(stays, '2027-03-15');
  const third = await approved(await calculated('2027-03-15'));
  await leaves(gone, '2027-03-14');
  const without = await calculateRun(server, owner,
    { frequency: 'weekly', from: parseDate('2027-03-15'), to: parseDate('2027-03-21'), payDate: parseDate('2027-03-24'), replaces: third },
    parseDate('2027-03-29'));
  assert.match(JSON.stringify(without), /cannot_correct.*E5 .*after their last day, 2027-03-14/, 'days are still entered');
  await worked(stays, '2027-03-22');
  const draft = await calculated('2027-03-22');
  await leaves(stays, '2027-03-25');
  assert.deepEqual(await told('E6'), [], 'a last day after the period, and a run not approved');
  assert.deepEqual((await shown(draft)).afterLastDay.map((one) => one.lastDay), ['2027-03-25']);
  assert.equal(code((await approveAsRead(server, owner, draft))!), 'changed', 'so no run is approved after the day it lacks');
  const short = await employed('E7', '2027-03-22');
  await worked(short, '2027-03-22');
  await leaves(short, '2027-03-25');
  const final = await calculated('2027-03-22', { leaveOut: [{ employmentId: stays, note: 'no earlier pay' }] });
  await put('UPDATE employments SET ends_recorded_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', short);
  assert.equal(await approveAsRead(server, owner, final, [], [stays]), undefined);
  assert.deepEqual(await told('E7'), [], 'approval worked the final pay out again with this day');
  const kept = await employed('E8', '2027-03-22');
  await worked(kept, '2027-03-23');
  const paidRun = await calculated('2027-03-22', { replaces: final, leaveOut: [{ employmentId: stays, note: 'no earlier pay' }] });
  assert.equal(await approveAsRead(server, owner, paidRun, [], [stays]), undefined);
  await leaves(kept, '2027-03-22');
  const emptied = randomUUID();
  await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, replaces, ordinary_seconds, overtime_seconds, entered_by)
    SELECT tenant_id, $2, employment_id, worked_on, id, 0, 0, entered_by FROM hours WHERE tenant_id = $1 AND employment_id = $3`, emptied, kept);
  assert.equal(await approveHours(server, owner, [emptied]), undefined);
  const toNothing = await calculated('2027-03-22', { replaces: paidRun, leaveOut: [{ employmentId: stays, note: 'no earlier pay' }] });
  assert.equal(await approveAsRead(server, owner, toNothing, [{ employmentId: kept, answer: 'neither' }], [stays]), undefined);
  assert.deepEqual(await told('E8'), [{ from: '2027-03-22', to: '2027-03-28', run: toNothing, correction: null, kept: '24000' }]);
});

test('an export holds every table of one employer, is for its owner alone, and is recorded', async () => {
  const withTenant = await all(owner, mine, "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id' AND table_name NOT IN (SELECT table_name FROM information_schema.views WHERE table_schema = 'public')");
  assert.deepEqual(withTenant.map((row) => row.name).sort(), [...exportedTables, ...leftOutTables].sort());

  const folder = await mkdtemp(join(tmpdir(), 'export-'));
  const out = join(folder, 'payroll.zip');
  const command = ['export', '--tenant', mine, '--by', 'operator', '--out', out];
  try {
    const single = new Database(new pg.Pool({ connectionString: at('payroll_nz_server'), max: 1, connectionTimeoutMillis: 2000 }));
    const said: string[] = [];
    const output = { read: async () => '', say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
    assert.equal(await exportCommand.act(single, { tenant: mine, by: 'operator', out }, output, {}), 0, said.join('\n'));
    await single.close();
    assert.equal(said.at(-1), `written to ${out}: it holds everyone's pay and personal details, unencrypted`);
    assert.equal((await stat(out)).mode & 0o777, 0o600);
    const files = entries(await readFile(out));
    const manifest = JSON.parse(files.get('manifest.json')!);
    assert.deepEqual([manifest.format, manifest.application], [2, 'payroll-nz']);
    for (const { name, columns } of plainFiles) {
      assert.equal(files.get(name)!.split('\r\n')[0], columns.map(([column]) => column).join(','));
    }
    assert.equal(manifest.plain.length, plainFiles.length + 1);
    for (const { name, sha256, bytes } of manifest.plain) {
      const data = Buffer.from(files.get(name)!);
      assert.deepEqual([createHash('sha256').update(data).digest('hex'), data.length], [sha256, bytes], name);
    }
    assert.ok(files.get('plain/1-employees.csv')!.includes('E1,"Example, Aroha",1990-05-05,'));
    const kept = manifest.tables.find((table: { table: string }) => table.table === 'employees');
    const written = kept.files.flatMap((file: { name: string }) => parseCsv(files.get(file.name)!).slice(1));
    const employees = await all(server, mine, 'SELECT code, name FROM employees');
    assert.ok(employees.length > 0);
    assert.deepEqual(
      written.map((row: string[]) => [row[2], row[3]]).sort(),
      employees.map(({ code, name }) => [code, name]).sort(),
    );
    assert.deepEqual(manifest.tables.map((table: { table: string }) => table.table), exportedTables);
    for (const { table, rows } of manifest.tables) {
      const held = await all(server, mine, `SELECT count(*)::int AS count FROM ${table}`);
      assert.equal(rows, held[0]!.count, table);
    }
    assert.ok(![...files.values()].some((text) => text.includes(theirs)));
    const noted = await all(server, mine, "SELECT operator FROM events WHERE action = 'exported'");
    assert.deepEqual(noted, [{ operator: 'operator' }]);
    assert.deepEqual(await ran(command), { status: 2, last: `${out} already exists, and is not overwritten` });
    const unknown = ['export', '--tenant', randomUUID(), '--by', 'operator', '--out', join(folder, 'none.zip')];
    assert.deepEqual(await ran(unknown), { status: 2, last: 'there is no employer with this tenant id' });
  } finally {
    await rm(folder, { recursive: true });
  }
});

type Held = { table: string; rows: number; columns: { name: string }[]; files: { name: string }[] };

async function altered(archive: Buffer, change: (manifest: { migration: string; tables: Held[] }) => void): Promise<Buffer> {
  const files = entries(archive);
  const manifest = JSON.parse(files.get('manifest.json')!) as { migration: string; tables: Held[] };
  change(manifest);
  files.set('manifest.json', JSON.stringify(manifest));
  const zip = zipper(new Date());
  const parts: Buffer[] = [];
  for (const [file, data] of files) parts.push(await zip.entry(file, Buffer.from(data)));
  return Buffer.concat([...parts, zip.end()]);
}

function exported(archive: Buffer) {
  const files = entries(archive);
  const manifest = JSON.parse(files.get('manifest.json')!) as { tables: Held[] };
  return manifest.tables.map(({ table, columns, files: parts }) => {
    const numbered = { employee_events: 'seq', events: 'seq', employer_names: 'id', pay_run_posting_answers: 'number' }[table];
    const header = columns.map((column) => column.name);
    const read = parts.flatMap((part) => readCsv(files.get(part.name)!).slice(1));
    const at = header.indexOf(numbered ?? '');
    if (at >= 0) read.sort((a, b) => Number(a[at]) - Number(b[at]));
    const action = header.indexOf('action');
    const rows = read
      .filter((row) => table !== 'events' || !['exported', 'restored'].includes(row[action]!))
      .map((row) => row.filter((_, index) => index !== at).join('\u0000'));
    return { table, rows: numbered ? rows : rows.sort() };
  });
}

test('an export is restored into an empty installation, and exports the same again', async () => {
  const other = `${name}_restored`;
  await admin(`CREATE DATABASE ${other} OWNER payroll_nz_migrator`);
  const folder = await mkdtemp(join(tmpdir(), 'restore-'));
  const restoredThere = new Database(new pg.Pool({ connectionString: at('payroll_nz_server', other) }));
  const there = (argv: string[], role: 'server' | 'migrator' = 'server') => ran(argv, role, other);
  const exportOf = (tenant: string, out: string) => ['export', '--tenant', tenant, '--by', 'operator', '--out', out];
  const restoring = (tenant: string, from: string) => ['restore', '--tenant', tenant, '--by', 'operator', '--in', from];
  try {
    assert.equal((await there(['migrate'], 'migrator')).status, 0);
    assert.equal((await ran(['setup', '--tenant', mine, '--time-zone', 'Pacific/Auckland', '--name', 'Example Ltd'])).status, 0);
    const filled = new Set<string>();
    for (const tenant of [mine, paying]) {
      const moved = randomUUID();
      const [first, second] = [join(folder, `${tenant}.zip`), join(folder, `${moved}.zip`)];
      assert.equal((await ran(exportOf(tenant, first))).status, 0);
      const restored = await there(restoring(moved, first));
      assert.equal(restored.status, 0, restored.last);
      const noted = `SELECT operator FROM events WHERE action = 'restored'`;
      assert.deepEqual(await all(restoredThere, moved, noted), [{ operator: 'operator' }]);
      assert.equal((await there(exportOf(moved, second))).status, 0);
      const before = exported(await readFile(first)).map(({ table, rows }) => ({ table, rows: rows.map((row) => row.replaceAll(tenant, moved)) }));
      const after = exported(await readFile(second));
      assert.deepEqual(after.map(({ table, rows }) => ({ table, rows: rows.sort() })), before.map(({ table, rows }) => ({ table, rows: rows.sort() })));
      for (const { table, rows } of before) if (rows.length) filled.add(table);
      assert.deepEqual(await there(restoring(moved, first)), { status: 2, last: 'there is already an employer with this tenant id' });
    }
    assert.deepEqual(exportedTables.filter((table) => !filled.has(table)), []);

    const good = await readFile(join(folder, `${mine}.zip`));
    const copy = randomUUID();
    const refused = async (change: (manifest: { migration: string; tables: Held[] }) => void, why: RegExp) => {
      const from = join(folder, 'altered.zip');
      await writeFile(from, await altered(good, change));
      const answer = await there(restoring(copy, from));
      assert.equal(answer.status, 2, answer.last);
      assert.match(answer.last!, why);
      assert.deepEqual(await all(restoredThere, copy, 'SELECT FROM employers'), []);
    };
    await refused((manifest) => (manifest.migration = '0001'), /is of a database at 0001/);
    await refused((manifest) => (manifest.tables[0]!.rows += 1), /another number of rows/);
    await refused(() => {}, /already signs in to another employer/);
  } finally {
    await rm(folder, { recursive: true });
    await restoredThere.close();
    await admin(`DROP DATABASE ${other}`);
  }
});

test('a date of birth that changes an age check is saved once the runs are seen, and a correction clears it, money or none', async () => {
  const tenant = randomUUID();
  await setup(tenant, 'Pacific/Auckland');
  const [importId, person, employmentId, owner1, owner2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const put = (text: string, ...values: unknown[]) => all(server, tenant, text, [tenant, ...values]);
  await put(`INSERT INTO imports (tenant_id, id, kind, sha256, imported_by) VALUES ($1, $2, 'terms', repeat('0', 64), 'x')`, importId);
  await put(`INSERT INTO employees (tenant_id, id, code, name, born, ird_state, bank_state)
    VALUES ($1, $2, 'E1', 'Hana', '1990-01-01', 'not-given', 'not-given')`, person);
  await put(`INSERT INTO employments (tenant_id, id, employee_id, role, starts) VALUES ($1, $2, $3, 'Cook', '2027-01-04')`,
    employmentId, person);
  await put(`INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
    work_pattern, holiday_region) VALUES ($1, $2, '2027-01-04', $3, 'hour-or-piece', 3000, 'hour', 'weekly', 'mon=8', 'auckland')`,
    employmentId, importId);
  await put(`INSERT INTO declarations (tenant_id, employee_id, dated, received, import_id, tax_code, kiwisaver)
    VALUES ($1, $2, '2027-01-04', '2027-01-04', $3, 'M', 'not-a-member')`, person, importId);
  for (const user of [owner1, owner2]) {
    await put(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Robin', 'owner')`, user);
  }
  const [one, two] = [owner1, owner2].map((user) => ({ tenant, user }));
  const calculated = async (from: string, to: string, replaces?: string) => {
    const result = await calculateRun(server, one!, {
      frequency: 'weekly', from: parseDate(from), to: parseDate(to), payDate: parseDate(to), ...(replaces && { replaces }),
    }, parseDate('2027-03-22'));
    assert.ok('id' in result, JSON.stringify(result));
    return result.id;
  };
  for (const day of ['2027-03-01', '2027-03-08']) {
    const record = randomUUID();
    await put(`INSERT INTO hours (tenant_id, id, employment_id, worked_on, ordinary_seconds, overtime_seconds, entered_by)
      VALUES ($1, $2, $3, $4, 28800, 0, $5)`, record, employmentId, day, owner2);
    assert.equal(await approveHours(server, one!, [record]), undefined);
  }
  const run = await calculated('2027-03-01', '2027-03-07');
  assert.equal(await approveAsRead(server, two!, run), undefined);
  const waiting = await calculated('2027-03-08', '2027-03-14');
  const born = parseDate('2011-06-01');
  assert.deepEqual((await touchedRuns(server, tenant, 'E1', born)).map((one) => one.run), [run]);
  const [header, row] = await listEmployees(server, tenant);
  const change = (seen: string[]) =>
    importEmployees(server, tenant, 'operator', `${header}\n${row!.replace('1990-01-01', born)}`, { correct: true, seen });
  assert.match(JSON.stringify(await change([randomUUID()])), /shows those pay runs first/);
  assert.deepEqual(await change([run]), { added: 0, changed: 1, unchanged: 0 });
  const [, young] = await listEmployees(server, tenant);
  await importEmployees(server, tenant, 'operator', `${header}\n${row}`, { correct: true, seen: [run] });
  assert.deepEqual(await bornSinceFor(server, tenant, 'E1'), []);
  await importEmployees(server, tenant, 'operator', `${header}\n${young}`, { correct: true, seen: [run] });
  const touched = async () => (await bornSinceFor(server, tenant, 'E1')).map((one) => [one.run, one.correction]);
  const said = async (of: string) => {
    const shown = await readRun(server, one!, of);
    assert.ok('run' in shown);
    return shown.bornChanged;
  };
  assert.deepEqual([await touched(), await said(run), await said(waiting)], [[[run, null]], [employmentId], [employmentId]]);
  assert.equal(await approveAsRead(server, two!, waiting), undefined);
  assert.deepEqual(await touched(), [[run, null], [waiting, null]], 'approved after the correction, worked out before it');
  const later = await calculated('2027-03-08', '2027-03-14', waiting);
  assert.deepEqual(await said(later), [], 'worked out after the correction');
  assert.equal(await approveAsRead(server, two!, later), undefined);
  const correction = await calculated('2027-03-01', '2027-03-07', run);
  assert.deepEqual([await touched(), await said(correction)], [[[run, correction]], []]);
  assert.equal(await approveAsRead(server, two!, correction), undefined);
  assert.deepEqual([await touched(), await said(correction), await said(run)], [[], [], []]);
});

test('the days an age is read on in a pay reach the leave dated outside its period', async () => {
  const lines = JSON.stringify({ lines: [{ takenOn: '2027-02-20' }, {}, { takenOn: '2027-03-21' }] });
  const read = (pay: string) => all(server, mine, `SELECT ${readBetween('r', 'y')}
    FROM (SELECT '2027-03-01'::date AS period_from, '2027-03-07'::date AS period_to) r, (SELECT $1::jsonb AS pay) y`, [pay]);
  assert.deepEqual(await read(lines), [{ readFrom: '2027-02-20', readTo: '2027-03-21' }]);
  assert.deepEqual(await read('{"lines":[{}]}'), [{ readFrom: '2027-03-01', readTo: '2027-03-07' }]);
});
