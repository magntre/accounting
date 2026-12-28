import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import type { TaxRegistrationState } from '../../../../libs/api/src/routes.ts';
import type { Refused } from '../../src/refusal.ts';
import { declineTax, setTax, takeBackRegistration, taxAnswer } from '../../src/tax/settings.ts';
import { listAccounts } from '../../src/books/views.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];

let server: Database;

const reserved = async (tenant = mine) => (await listAccounts(server, tenant)).filter((account) => account.reserved).map(({ code }) => code);

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

async function command(line: string, tenant = mine): Promise<[number, string]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: () => Promise.reject(new Error('must not read')),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const code = await run([...line.split(' '), '--tenant', tenant], {}, output, host);
  return [code, lines.join('\n')];
}

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs]) {
    await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, tenant);
    await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`, tenant);
    for (const [code, type] of [['800', 'liability'], ['820', 'liability'], ['600', 'asset']]) {
      await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
        VALUES ('${tenant}', gen_random_uuid(), '${code}', 'x', '${type}')`, tenant);
    }
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('tax settings are dated, only added, and refused where they cannot be worked', async () => {
  const set = (from: string, more = '--basis payments --filing-months 2 --cycle-end 3') =>
    command(`tax set --from ${from} ${more}`);

  assert.match((await command('tax show'))[1], /not registered/);
  assert.deepEqual(await set('2024-04-01'), [exit.done, 'the tax setting is stored']);
  assert.deepEqual(await set('2024-04-01'), [exit.done, 'the tax setting was already stored like this']);
  const monthly = '--basis payments --filing-months 1 --cycle-end 3';
  assert.match((await set('2024-04-01', monthly))[1], /starts after 2024-04-01/);
  assert.match((await set('2025-04-15', monthly))[1], /period/);
  assert.equal((await set('2025-04-01', monthly))[0], exit.done);
  const [, shown] = await command('tax show');
  assert.match(shown, /from 2024-04-01: payments basis, 2-monthly[^]*from 2025-04-01: payments basis, 1-monthly/);
  assert.match(shown, /current period: (\d{4}-\d\d)-01 to \1-[^]*tax codes: standard_sale/);
  assert.match((await command('tax show', theirs))[1], /not registered/);
  assert.deepEqual(await inTenant('SELECT FROM tax_settings', theirs), []);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_set'")).length, 2);

  await assert.rejects(inTenant('UPDATE tax_settings SET filing_months = 1'), /permission denied/);
  await inTenant(`INSERT INTO tax_settings
    SELECT tenant_id, registration_id, '2025-05-01', 'hybrid', 1, 3, 'per_line' FROM tax_settings LIMIT 1`);
  assert.match((await command('tax show'))[1], /The hybrid basis is not built yet/);
  await connected('postgres', async (client) => {
    for (const table of ['tax_registrations', 'tax_settings']) {
      await assert.rejects(client.query(`UPDATE ${table} SET tenant_id = tenant_id`), /removed only while/);
      await assert.rejects(client.query(`TRUNCATE ${table} CASCADE`), /not allowed/);
    }
  });
});

test('a role names one fitting account and moves only while that account has no postings', async () => {
  const role = (code: string, wanted: string, tenant = mine) => command(`accounts role --code ${code} --role ${wanted}`, tenant);

  assert.equal((await role('800', 'tax'))[0], exit.done);
  assert.match((await role('800', 'tax'))[1], /already had/);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
    VALUES ('${mine}', gen_random_uuid(), '610', 'x', 'asset')`);
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    SELECT tenant_id, gen_random_uuid(), id, 'x', 'NZD', '2024-04-01', '{}' FROM accounts WHERE code = '610'`);
  assert.match((await role('610', 'receivable'))[1], /a bank account takes no role/);
  assert.equal((await role('600', 'receivable'))[0], exit.done);
  assert.equal((await role('600', 'receivable', theirs))[0], exit.done);
  assert.equal((await role('820', 'tax'))[0], exit.done);
  const held = 'SELECT code, role FROM accounts WHERE role IS NOT NULL ORDER BY code';
  const unpaid = { code: 'GSTUNPAID', role: 'tax_pending' };
  assert.deepEqual(await inTenant(held), [{ code: '600', role: 'receivable' }, { code: '820', role: 'tax' }, unpaid]);
  assert.deepEqual(await inTenant(held, theirs), [{ code: '600', role: 'receivable' }]);
  assert.deepEqual(await reserved(), ['600', '820', 'GSTUNPAID']);
  const events = "SELECT reason FROM events WHERE action = 'role_set' ORDER BY seq";
  assert.deepEqual((await inTenant(events)).map(({ reason }) => reason), ['tax', 'receivable', 'tax_removed', 'tax']);

  await connected('postgres', async (client) => {
    await client.query(`WITH posting AS (
      INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${mine}', gen_random_uuid(), 'opening', 'acc:opening/1', '2024-03-31') RETURNING id)
      INSERT INTO posting_lines SELECT '${mine}', posting.id, 1, a.id, 'debit', 1, 'NZD'
      FROM posting, accounts a WHERE a.tenant_id = '${mine}' AND a.code = '820'`);
    await assert.rejects(client.query("UPDATE accounts SET role = 'opening_balances' WHERE code = '600'"), /never changes/);
  });
  assert.match((await role('800', 'tax'))[1], /has postings/);
  await assert.rejects(inTenant("UPDATE accounts SET role = NULL WHERE code = '820'"), /never changes/);
});

test('several accounts clear gateways, and each gateway and currency names one of them', async () => {
  const role = (code: string) => command(`accounts role --code ${code} --role gateway_clearing`);
  const set = (currency: string, code: string) => command(`gateways set --gateway card --currency ${currency} --code ${code}`);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
    VALUES ('${mine}', gen_random_uuid(), '630', 'x', 'asset'), ('${mine}', gen_random_uuid(), '640', 'x', 'asset')`);

  assert.equal((await set('NZD', '630'))[0], exit.refusedInput);
  assert.equal((await role('630'))[0], exit.done);
  assert.equal((await role('640'))[0], exit.done);
  assert.deepEqual(await set('NZD', '630'), [exit.done, 'card NZD now clears into account 630']);
  assert.deepEqual(await set('NZD', '630'), [exit.done, 'card NZD already cleared into account 630']);
  assert.deepEqual(await set('USD', '630'), [exit.done, 'card USD now clears into account 630']);
  assert.deepEqual(await set('NZD', '640'), [exit.done, 'card NZD now clears into account 640']);
  assert.deepEqual(await command('gateways list'), [exit.done, 'card NZD 640\ncard USD 630']);
  assert.deepEqual(await command('gateways list', theirs), [exit.done, 'there are no gateways']);
  const events = "SELECT reason FROM events WHERE action = 'gateway_set' ORDER BY seq";
  assert.deepEqual((await inTenant(events)).map(({ reason }) => reason), ['nzd', 'usd', 'nzd']);
  const history = (await command('gateways list --history'))[1].replaceAll(/ set \S+ by /g, ' by ');
  assert.equal(history, 'card NZD 640 by operator\ncard NZD 630 by operator\ncard USD 630 by operator');
  await assert.rejects(inTenant('DELETE FROM gateways'), /permission denied/);
});

test('a payroll role is booked to an account that then takes no other role', async () => {
  const set = (role: string, code: string) => command(`payroll-accounts set --role ${role} --code ${code}`);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
    VALUES ('${mine}', gen_random_uuid(), '477', 'x', 'expense'), ('${mine}', gen_random_uuid(), '478', 'x', 'expense')`);

  assert.deepEqual(await set('wages', '477'), [exit.done, 'wages is now booked to account 477']);
  assert.deepEqual(await set('wages', '477'), [exit.done, 'wages was already booked to account 477']);
  assert.match((await command('accounts role --code 477 --role sales'))[1], /payroll role/);
  assert.match((await command('payroll-accounts list'))[1], /^wages 477\nemployer_retirement not set\n/);
  assert.match((await command('payroll-accounts list', theirs))[1], /^wages not set\n/);
  assert.match((await command('payroll-accounts set --role wages --code 477', theirs))[1], /no account/);
  assert.equal((await set('wages', '478'))[0], exit.done);
  assert.match((await command('payroll-accounts list'))[1], /^wages 478\n/);
  assert.deepEqual(await set('wages', '477'), [exit.done, 'wages is now booked to account 477']);
  assert.deepEqual((await reserved()).filter((code) => code.startsWith('47')), ['477', '478']);
  await assert.rejects(inTenant('DELETE FROM payroll_accounts'), /permission denied/);
});

test('a balance date is dated and only added, and a tax setting it leaves behind is named', async () => {
  const balance = (more = '') => command(`books balance-date${more}`);
  const set = 'tax set --from 2027-04-01 --basis payments --filing-months 2 --cycle-end 3';

  assert.deepEqual(await balance(), [exit.done, 'from the start: balance date in month 3']);
  const [code, said] = await balance(' --from 2026-04-01 --month 6');
  assert.equal(code, exit.done);
  assert.match(said, /is stored\nthe tax setting from 2025-05-01 no longer fits: [^]*refused from 2026-04-01/);
  assert.match((await balance(' --from 2026-04-01 --month 6'))[1], /already stored/);
  assert.match((await balance(' --from 2026-03-01 --month 9'))[1], /after 2026-04-01/);
  assert.match((await balance(' --from 2026-04-01 --month 9'))[1], /after 2026-04-01/);
  assert.match((await balance(' --from 2027-04-01'))[1], /1 to 12/);
  assert.match((await command(set))[1], /do not end on the balance date/);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'balance_date_set'")).length, 1);
  assert.equal((await inTenant('SELECT FROM balance_dates', theirs)).length, 1);
  await assert.rejects(inTenant('DELETE FROM balance_dates'), /permission denied/);
  await connected('postgres', async (client) => {
    await assert.rejects(client.query('DELETE FROM balance_dates'), /not allowed/);
    await assert.rejects(client.query('TRUNCATE balance_dates'), /not allowed/);
  });
});

test('the balance months that tax settings held become the balance dates of the books', async () => {
  const old = `${name}_old`;
  const migrations = loadMigrations();
  const before = migrations.filter((migration) => migration.name < '0023');
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${old} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, before), old);
  await connected('postgres', async (client) => {
    await client.query(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'UTC')`);
    await client.query(`INSERT INTO tax_registrations (tenant_id, id, country) VALUES ('${mine}', '${mine}', 'NZ')`);
    await client.query(`INSERT INTO tax_settings VALUES ('${mine}', '${mine}', '2024-04-01', 'payments', 2, 3, 9, 'per_line')`);
  }, old);
  await connected('accounting_migrator', (client) => migrate(client, migrations), old);
  await connected('postgres', async (client) => {
    const { rows } = await client.query('SELECT starts_on::text, month FROM balance_dates');
    assert.deepEqual(rows, [{ starts_on: '2024-04-01', month: 9 }]);
  }, old);
  await connected('postgres', (client) => client.query(`DROP DATABASE ${old}`), 'postgres');
});

test('not being registered is recorded once, stays in its tenant, and a registration overrides it', async () => {
  const user = randomUUID();
  const tenant = theirs;
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Sam')`, tenant);
  const decline = () => declineTax(server, tenant, { user, now: new Date() });
  assert.equal(await decline(), true);
  assert.equal(await decline(), false);
  assert.equal(((await taxAnswer(server, tenant)) as TaxRegistrationState).declined, true);
  assert.equal(((await taxAnswer(server, mine)) as TaxRegistrationState).declined, false);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_declined'", tenant)).length, 1);
  await assert.rejects(inTenant('UPDATE tax_declined SET tenant_id = tenant_id', tenant), /permission denied/);
  await assert.rejects(inTenant('DELETE FROM tax_declined', tenant), /permission denied/);
  assert.equal((await command('tax set --from 2024-04-01 --basis payments --filing-months 2 --cycle-end 3', tenant))[0], exit.done);
  assert.equal(((await taxAnswer(server, tenant)) as TaxRegistrationState).declined, false);
  assert.equal(((await decline()) as Refused).refused[0]!.code, 'registered');
  const later = { from: '2030-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' };
  const again = await setTax(server, tenant, later, { by: { user }, now: new Date(), onlyFirst: true });
  assert.equal((again as Refused).refused[0]!.code, 'registered');

  const elsewhere = randomUUID();
  await inTenant(`INSERT INTO tax_registrations (tenant_id, id, country) VALUES ('${tenant}', '${elsewhere}', 'AU')`, tenant);
  await inTenant(`INSERT INTO tax_settings (tenant_id, registration_id, starts_on, basis, filing_months, cycle_end_month, rounding)
    VALUES ('${tenant}', '${elsewhere}', '2020-07-01', 'invoice', 1, 1, 'per_line')`, tenant);
  await inTenant(`INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state)
    VALUES ('${tenant}', '${randomUUID()}', '${elsewhere}', '2024-04-01', '2024-04-30', 'external')`, tenant);
  const changed = { from: '2025-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, changed, { by: { user }, now: new Date() }), true);
  const takeBack = () => takeBackRegistration(server, tenant, { user, now: new Date() });
  assert.equal(await takeBack(), true);
  assert.deepEqual(await inTenant('SELECT id FROM tax_registrations', tenant), [{ id: elsewhere }]);
  assert.equal((await inTenant('SELECT FROM tax_settings', tenant)).length, 1);
  const after = (await taxAnswer(server, tenant)) as TaxRegistrationState;
  assert.deepEqual([after.history, after.declined, after.takeBack], [[], true, false]);
  assert.equal(((await takeBack()) as Refused).refused[0]!.code, 'not_registered');
  assert.equal(await setTax(server, tenant, later, { by: { user }, now: new Date(), onlyFirst: true }), true);
  assert.equal(((await taxAnswer(server, tenant)) as TaxRegistrationState).takeBack, true);
  assert.deepEqual(await inTenant("SELECT reason FROM events WHERE action = 'tax_registration_taken_back' ORDER BY reason", tenant), [
    { reason: 'from_2024_04_01_payments_every_2_in_3' },
    { reason: 'from_2025_04_01_payments_every_6_in_3' },
  ]);
});
