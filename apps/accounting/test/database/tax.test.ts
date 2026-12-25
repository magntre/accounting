import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];

let server: Database;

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
  const set = (from: string, more = '--basis payments --filing-months 2 --cycle-end 3 --balance-month 3') =>
    command(`tax set --from ${from} ${more}`);

  assert.match((await command('tax show'))[1], /not registered/);
  assert.deepEqual(await set('2024-04-01'), [exit.done, 'the tax setting is stored']);
  assert.deepEqual(await set('2024-04-01'), [exit.done, 'the tax setting was already stored like this']);
  const monthly = '--basis payments --filing-months 1 --cycle-end 3 --balance-month 3';
  assert.match((await set('2024-04-01', monthly))[1], /starts after 2024-04-01/);
  assert.match((await set('2025-04-15', monthly))[1], /period/);
  assert.equal((await set('2025-04-01', monthly))[0], exit.done);
  const [, shown] = await command('tax show');
  assert.match(shown, /from 2024-04-01: payments basis, 2-monthly[^]*from 2025-04-01: payments basis, 1-monthly/);
  assert.match(shown, /current period: (\d{4}-\d\d)-01 to \1-[^]*tax codes: standard_sale/);
  assert.match((await command('tax show', theirs))[1], /not registered/);
  assert.deepEqual(await inTenant('SELECT FROM tax_settings', theirs), []);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_set'")).length, 2);

  await assert.rejects(inTenant('DELETE FROM tax_settings'), /permission denied/);
  await inTenant(`INSERT INTO tax_settings
    SELECT tenant_id, registration_id, '2025-05-01', 'hybrid', 1, 3, 3, 'per_line' FROM tax_settings LIMIT 1`);
  assert.match((await command('tax show'))[1], /The hybrid basis is not built yet/);
  await connected('postgres', async (client) => {
    for (const table of ['tax_registrations', 'tax_settings']) {
      await assert.rejects(client.query(`DELETE FROM ${table}`), /not allowed/);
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
  assert.deepEqual(await inTenant(held), [{ code: '600', role: 'receivable' }, { code: '820', role: 'tax' }]);
  assert.deepEqual(await inTenant(held, theirs), [{ code: '600', role: 'receivable' }]);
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
