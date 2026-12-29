import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { balanceDateChoice, chooseBalanceDate, planBalanceDate, takeBackBalanceDate } from '../../src/books/balance-date-choice.ts';
import { balanceDates } from '../../src/books/balance-dates.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, user] = [randomUUID(), randomUUID()];
const by = { by: { user }, now: new Date('2027-01-15T00:00:00Z') };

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

const inTenant = (text: string) => server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Sam')`);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('the first choice can be made again, each is kept with whether it was approved, and the latest counts', async () => {
  const other = randomUUID();
  await server.withTenant(other, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${other}', 'other', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${other}', '1900-01-01', 3)`);
  });
  for (const [month, approved] of [[6, false], [9, true], [9, true]] as const) {
    assert.deepEqual(await chooseBalanceDate(server, tenant, { month, approved }, by), { from: '1900-01-01', year: null });
  }
  assert.deepEqual(await server.withTenant(tenant, (client) => balanceDates(client, tenant)), [{ startsOn: '1900-01-01', balanceMonth: 9 }]);
  assert.deepEqual(await server.withTenant(other, (client) => balanceDates(client, other)), [{ startsOn: '1900-01-01', balanceMonth: 3 }]);
  assert.deepEqual(await inTenant('SELECT action FROM events ORDER BY action DESC'), [{ action: 'balance_date_unapproved' }, { action: 'balance_date_set' }]);
});

test('a change made after another date in the history is added and read back', async () => {
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '2000-10-01', 3)`);
  const found = await balanceDateChoice(server, tenant, by.now);
  assert.ok(!('refused' in found) && !found.first && found.lastEnd === '2026-03-31');
  const asked = { month: 6, lastEnd: '2026-03-31', approved: true };
  const [removed, withdrawn] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO year_end_lines (tenant_id, id, year_to, box, label, amount, currency, added_at)
    VALUES ('${tenant}', '${removed}', '2027-03-31', 'box', 'Example', 100, 'NZD', now())`);
  const typed = await planBalanceDate(server, tenant, asked, by.now);
  assert.equal('refused' in typed && typed.refused[0]!.code, 'year_lines');
  await inTenant(`INSERT INTO year_end_removals VALUES ('${tenant}', '${removed}')`);
  const imported = (id: string, gone: string) =>
    inTenant(`INSERT INTO history_imports (tenant_id, id, kind, starts_on, ends_on, mapping, rows_read, rows_kept, imported_by, withdrawn_at, withdrawn_reason)
      VALUES ('${tenant}', '${id}', 'tb', '2026-04-01', '2027-03-31', 'x', 1, 1, 'Sam', ${gone})`);
  await imported(withdrawn, "now(), 'Example'");
  assert.ok(!('refused' in (await planBalanceDate(server, tenant, asked, by.now))));
  await imported(randomUUID(), 'NULL, NULL');
  const blocked = await planBalanceDate(server, tenant, asked, by.now);
  assert.equal('refused' in blocked && blocked.refused[0]!.code, 'history_imported');
  await inTenant(`UPDATE history_imports SET withdrawn_at = now(), withdrawn_reason = 'Example' WHERE withdrawn_at IS NULL`);
  assert.deepEqual(await chooseBalanceDate(server, tenant, asked, by), { from: '2026-04-01', year: { from: '2026-04-01', to: '2026-06-30' } });
  assert.deepEqual((await server.withTenant(tenant, (client) => balanceDates(client, tenant))).at(-1), { startsOn: '2026-04-01', balanceMonth: 6 });
});

test('taking changes back, the later one first, leaves the years as before and a change can be made again', async () => {
  const dates = () => server.withTenant(tenant, (client) => balanceDates(client, tenant));
  const before = (await dates()).slice(0, -1);
  assert.deepEqual((await chooseBalanceDate(server, tenant, { month: 9, lastEnd: '2027-06-30', approved: true }, by)), { from: '2027-07-01', year: { from: '2027-07-01', to: '2027-09-30' } });
  for (const from of ['2027-07-01', '2026-04-01']) assert.equal(await takeBackBalanceDate(server, tenant, from, by), undefined);
  assert.deepEqual(await dates(), before);
  assert.ok(!('refused' in (await chooseBalanceDate(server, tenant, { month: 9, lastEnd: '2026-03-31', approved: true }, by))));
  assert.deepEqual(await dates(), [...before, { startsOn: '2026-04-01', balanceMonth: 9 }]);
});
