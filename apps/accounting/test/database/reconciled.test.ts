import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { markOf, recordReconciled, takeBackReconciled, type Read } from '../../src/reports/reconciled.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, user, account, bank] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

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

const run = (text: string, values: unknown[] = []) => server.withTenant(tenant, (client) => client.query(text, [tenant, ...values]));

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await run(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await run(`INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Ari')`, [user]);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '1000', 'Everyday', 'asset')`, [account]);
  await run(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping) VALUES ($1, $2, $3, 'Everyday', 'NZD', '2026-01-01', '{}')`, [bank, account]);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a reconciliation is recorded once, the latest one stands, and it is taken back by a second row', async () => {
  const read = (date: string, lines: string) => async () => ({
    date,
    books: { amount: '100', currency: 'NZD' },
    statement: { amount: { amount: '100', currency: 'NZD' }, from: 'typed' },
    groups: [],
    unexplained: { amount: '0', currency: 'NZD' },
    entryCount: 1,
    linesMark: () => lines,
  }) as unknown as Read;
  let minute = 0;
  const record = (date: string, lines = 'seen') =>
    recordReconciled(server, tenant, { account: bank, date, books: '100' }, { by: { user }, now: new Date(Date.UTC(2026, 3, 30, 13, minute++)), read: read(date, lines) });
  const standing = (date: string, of = tenant) => server.withTenant(of, (client) => markOf(client, of, bank, date));

  assert.deepEqual(await record('2026-03-31'), { changed: true });
  assert.deepEqual(await record('2026-03-31'), { changed: false });
  assert.deepEqual(await record('2026-04-30'), { changed: true });
  assert.deepEqual(await record('2026-04-30', 'late line'), { changed: true });
  assert.equal((await standing('2026-05-31'))!.lines, 'late line');
  await takeBackReconciled(server, tenant, (await standing('2026-05-31'))!.id, { by: { user }, now: new Date() });
  const code = async (date: string) => {
    const answer = await record(date);
    return 'refused' in answer ? answer.refused[0]!.code : 'recorded';
  };
  assert.equal(await code('2026-06-30'), 'day_not_reached');
  await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', 'own', '2026-04-01')`, [randomUUID()]);
  assert.equal(await code('2026-04-30'), 'unbooked');
  const latest = await standing('2026-05-31');
  assert.deepEqual([latest!.date, latest!.by, latest!.statement, latest!.entries, latest!.lines], ['2026-04-30', 'Ari', '100', 1, 'seen']);
  assert.equal((await standing('2026-04-29'))!.date, '2026-03-31');
  assert.equal(await standing('2026-05-31', randomUUID()), null);

  const stranger = await takeBackReconciled(server, randomUUID(), latest!.id, { by: { user }, now: new Date() });
  assert.equal('refused' in stranger && stranger.refused[0]!.code, 'no_record');
  assert.deepEqual(await takeBackReconciled(server, tenant, latest!.id, { by: { user }, now: new Date() }), { changed: true });
  assert.deepEqual(await takeBackReconciled(server, tenant, latest!.id, { by: { user }, now: new Date() }), { changed: false });
  assert.equal((await standing('2026-05-31'))!.date, '2026-03-31');

  await assert.rejects(run('UPDATE bank_reconciled SET statement = 0 WHERE tenant_id = $1'), /permission denied/);
  await assert.rejects(run('DELETE FROM bank_reconciled_take_backs WHERE tenant_id = $1'), /permission denied/);
  const events = await run('SELECT action FROM events WHERE tenant_id = $1');
  assert.deepEqual(events.rows.map((row) => row.action).sort(), ['bank_reconciled', 'bank_reconciled', 'bank_reconciled', 'bank_reconciled_taken_back', 'bank_reconciled_taken_back']);
});
