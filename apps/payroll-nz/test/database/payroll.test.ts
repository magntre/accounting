import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { readFacts } from '../../../../libs/database/src/check.ts';
import { Database } from '../../../../libs/database/src/database.ts';
import { roles } from '../../src/access/permissions.ts';
import { run } from '../../src/commands.ts';
import { judge } from '../../src/database/check.ts';
import { loadMigrations } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => `postgres://${user}@postgres:5432/${database}`;
const insecure = { PAYROLL_NZ_INSECURE_DATABASE_CONNECTION: '1' };
const [mine, theirs] = [randomUUID(), randomUUID()];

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

async function ran(argv: string[], role: 'server' | 'migrator' = 'server') {
  const lines: string[] = [];
  const setting = role === 'server' ? 'PAYROLL_NZ_DATABASE' : 'PAYROLL_NZ_MIGRATOR_DATABASE';
  const env = { ...insecure, [setting]: at(`payroll_nz_${role}`) };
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
  for (const table of ['employees', 'imports', 'employee_events']) {
    assert.equal(await count(theirs, table), 0, table);
    await assert.rejects(all(server, mine, `DELETE FROM ${table}`), /permission denied/, table);
    await assert.rejects(all(owner, mine, `DELETE FROM ${table}`), /is not allowed/, table);
  }
  await assert.rejects(all(server, mine, "UPDATE employees SET born = '2000-01-01'"), /permission denied/);
  for (const set of ["code = 'E9'", "born = '2000-01-01'", 'id = gen_random_uuid()']) {
    await assert.rejects(all(owner, mine, `UPDATE employees SET ${set}`), /is not allowed/, set);
  }
  await assert.rejects(all(owner, mine, "UPDATE imports SET imported_by = 'someone'"), /is not allowed/);
  await assert.rejects(all(owner, mine, "UPDATE employee_events SET changed = '{}'"), /is not allowed/);
  for (const table of ['employees', 'imports', 'employee_events']) {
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
  await assert.rejects(all(server, mine, 'DELETE FROM employments'), /permission denied/);
  await assert.rejects(all(server, mine, "UPDATE employments SET role = 'x'"), /permission denied/);
  await assert.rejects(all(server, mine, 'UPDATE employments SET ends = NULL, end_reason = NULL'), /set once/);
  for (const column of ['tenant_id', 'id', 'employee_id', 'role', 'starts', 'continues_id']) {
    const rewritten = `UPDATE employments SET ${column} = ${column} WHERE role = 'Chef'`;
    await assert.rejects(all(owner, mine, rewritten), /is not allowed/, column);
  }
  const repeated = `INSERT INTO employee_events (tenant_id, import_id, employee_id, employment_id, kind, changed)
    SELECT tenant_id, import_id, employee_id, employment_id, kind, changed FROM employee_events`;
  await assert.rejects(all(server, mine, repeated), /duplicate key/);
  await assert.rejects(all(owner, mine, 'DELETE FROM employments'), /is not allowed/);
  await assert.rejects(all(owner, mine, 'TRUNCATE employments CASCADE'), /TRUNCATE on employments is not allowed/);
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
    'employee,role,start,dated,pay_fixed_by,rate,rate_per,pay_cycle,work_pattern,week_days,day_hours,agreed_by,agreed_on,holiday_region';
  const stored = 'E1,Chef,2025-04-01,2025-04-01,week,1000.00,week,weekly,mon=8 tue=8,2,8,both,2025-03-20,otago';
  const terms = async (...rows: string[]) => {
    const lines: string[] = [];
    const env = { ...insecure, PAYROLL_NZ_DATABASE: at('payroll_nz_server') };
    const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
    const argv = ['terms', 'import', '--tenant', mine, '--by', 'operator'];
    const status = await run(argv, env, { ...output, read: async () => [header, ...rows].join('\n') });
    return { status, last: lines.at(-1) };
  };
  assert.equal((await terms(stored, stored.replace('Chef', 'Baker'))).status, 2);
  assert.equal(await count(mine, 'terms'), 0);
  assert.deepEqual(await terms(stored), { status: 0, last: 'added 1, unchanged 0' });
  assert.deepEqual(await terms(stored), { status: 0, last: 'added 0, unchanged 1' });
  assert.equal((await ran(['terms', 'list', '--tenant', mine])).last, stored);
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
