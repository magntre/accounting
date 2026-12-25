import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { importRates, ratePage, rateOn } from '../../src/fx/rates.ts';
import { rateSettings } from '../../src/fx/settings.ts';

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

async function command(line: string, file = '', tenant = mine): Promise<[number, string]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: async () => Buffer.from(`date,currency,quote,rate,source\n${file}`),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const code = await run([...line.split(' '), '--tenant', tenant], {}, output, host);
  return [code, lines.join('\n')];
}

const on = (date: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => {
    const found = await rateOn(client, tenant, 'USD', date, 4);
    return 'refused' in found ? found.refused[0].code : `${found.date} ${found.quoted}`;
  });

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs]) {
    await server.withTenant(tenant, (client) =>
      client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`),
    );
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('rates are only added, the newest of a date is used, and a date looks back four days', async () => {
  const rows = '2026-03-02,USD,home_per_foreign,1.6,a\n2026-03-03,USD,home_per_foreign,1.61,a';
  assert.deepEqual(await command('rates import', rows), [exit.done, 'rates: 2 added, 0 of them corrections, 0 unchanged']);
  assert.match((await command('rates import', rows))[1], /0 added, 0 of them corrections, 2 unchanged/);
  const corrected = await command('rates add --currency USD --date 2026-03-03 --quote home_per_foreign --rate 1.62 --source b');
  assert.match(corrected[1], /1 added, 1 of them corrections/);
  const moved = '2026-03-04,USD,home_per_foreign,2,a';
  const [code, said] = await command('rates import', moved);
  assert.equal(code, exit.refusedInput);
  assert.match(said, /over 10% from the rate of 2026-03-03/);
  assert.match((await command('rates import --confirm', moved))[1], /1 added/);
  assert.equal(await on('2026-03-04'), '2026-03-04 2');
  assert.match((await command('rates list --currency USD --date 2026-03-08'))[1], /^2026-03-04 USD home_per_foreign 2 a$/);
  assert.match((await command('rates list --currency usd'))[1], /--currency is EUR or USD/);
  const typed = (rate: string) => command(`rates add --currency EUR --date 2026-03-02 --quote home_per_foreign --rate ${rate} --source c`);
  assert.match((await typed('1.'))[1], /^column rate: /);
  const both = await Promise.all([typed('1.8'), typed('1.81')]);
  assert.deepEqual(both.map(([done]) => done), [exit.done, exit.done]);
  assert.equal(await on('2026-03-02'), '2026-03-02 1.6');
  assert.equal(await on('2026-03-09'), 'no_rate');
  assert.equal(await on('2026-03-03'), '2026-03-03 1.62');
  assert.equal(await on('2026-03-01'), 'no_rate');
  assert.equal(await on('2026-03-03', theirs), 'no_rate');
  assert.match((await command('rates list', '', theirs))[1], /there are no rates/);
  const page = await ratePage(server, mine, 'USD', '2026-03-04');
  assert.deepEqual(page.rates.map(({ date, quoted }) => `${date} ${quoted}`), ['2026-03-03 1.62', '2026-03-02 1.6']);
  assert.equal(page.next, null);
  assert.deepEqual(await ratePage(server, theirs, 'USD', undefined), { rates: [], next: null });
  const { rows: held } = await server.withTenant(mine, (client) =>
    client.query("SELECT (SELECT count(*) FROM rates) AS rates, count(*) AS events FROM events WHERE action = 'rates_imported'"),
  );
  assert.deepEqual(held, [{ rates: '6', events: '5' }]);
  const unfiltered = await server.withTenant(theirs, (client) => client.query('SELECT FROM rates'));
  assert.equal(unfiltered.rowCount, 0);
  await server.withTenant(theirs, (client) =>
    client.query(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
      SELECT '${theirs}', 't', 'EUR', date '2025-01-01' + day, 1, 1.8, 'home_per_foreign', 'x' FROM generate_series(0, 100) day`),
  );
  const first = await ratePage(server, theirs, 'EUR', undefined);
  assert.deepEqual([first.rates.length, first.rates[0].date, first.next], [100, '2025-04-11', '2025-01-02']);
  const last = await ratePage(server, theirs, 'EUR', first.next!);
  assert.deepEqual([last.rates.map(({ date }) => date), last.next], [['2025-01-01'], null]);
  const user = randomUUID();
  await server.withTenant(mine, (client) =>
    client.query("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Sam')", [mine, user]),
  );
  const row = { row: 2, date: '2026-03-10', currency: 'USD', quote: 'home_per_foreign' as const, quoted: '2', source: 'u' };
  const options = { settings: rateSettings({}), by: { user }, now: new Date(), confirmed: true };
  await importRates(server, mine, () => ({ rates: [row] }), options);
  const { rows: signed } = await server.withTenant(mine, (client) =>
    client.query("SELECT (SELECT user_id FROM rates WHERE rate_date = '2026-03-10') AS rate, user_id AS event FROM events WHERE user_id = $1", [user]),
  );
  assert.deepEqual(signed, [{ rate: user, event: user }]);
  await assert.rejects(
    server.withTenant(mine, (client) => client.query('DELETE FROM rates')),
    /permission denied/,
  );
  await connected('accounting_migrator', async (client) => {
    for (const change of ['UPDATE rates SET quoted = 2', 'DELETE FROM rates', 'TRUNCATE rates']) {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [mine]);
      await assert.rejects(client.query(change), /not allowed/);
      await client.query('ROLLBACK');
    }
  });
});

test('a booked row keeps a whole rate and whole home amounts, or none', async () => {
  const id = randomUUID();
  const document = `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, rate_quoted,
    rate_quote, rate_date, rate_source) VALUES ('${mine}', '${id}', 'bill', '1', 'p', '2026-03-02', 'USD'`;
  const account = randomUUID();
  const line = `INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, home_net,
    home_tax, home_gross) VALUES ('${mine}', '${id}', 1, '${account}', 100, 0, 100`;
  const run = (sql: string) => server.withTenant(mine, (client) => client.query(sql));
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${mine}', '${account}', '400', 'n', 'expense')`);
  await assert.rejects(run(`${document}, 1.6, NULL, NULL, NULL)`), /documents_rate/);
  await assert.rejects(run(`${document}, 1.6, 'home_per_foreign', NULL, 's')`), /documents_rate/);
  const refused = async (insert: (rate: string) => Promise<unknown>) => {
    await assert.rejects(insert(`0, 'home_per_foreign', '2026-03-02', 's'`), /rate_quoted_check/);
    await assert.rejects(insert(`1.6, 'other', '2026-03-02', 's'`), /rate_quote_check/);
    await assert.rejects(insert(`1.6, 'home_per_foreign', '2026-03-02', ''`), /rate_source_check/);
    await assert.rejects(insert(`1.6, 'home_per_foreign', '2026-03-02', '${'s'.repeat(201)}'`), /rate_source_check/);
  };
  await refused((rate) => run(`${document}, ${rate})`));
  await run(`${document}, 1.6, 'home_per_foreign', '2026-03-02', '${'s'.repeat(200)}')`);
  await assert.rejects(run(`${line}, 160, NULL, NULL)`), /document_lines_home/);
  await assert.rejects(run(`${line}, 160, 0, NULL)`), /document_lines_home/);
  await assert.rejects(run(`${line}, 160, 0, 161)`), /document_lines_home/);
  await run(`${line}, 160, 0, 160)`);
  await run(`INSERT INTO tax_registrations (tenant_id, id, country) VALUES ('${mine}', '${account}', 'NZ')`);
  const row = (rate: string) =>
    run(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code, currency, net,
      tax, gross, home_net, home_tax, home_gross, rate_quoted, rate_quote, rate_date, rate_source)
      VALUES ('${mine}', '${id}', '${id}', '${account}', 1, 'purchase', 'c', 'USD', 100, 0, 100, 160, 0, 160, ${rate})`);
  await assert.rejects(row(`1.6, 'home_per_foreign', NULL, 's'`), /tax_rows_rate/);
  await refused(row);
  await row(`0.625, 'foreign_per_home', '2026-03-02', 's'`);
});
