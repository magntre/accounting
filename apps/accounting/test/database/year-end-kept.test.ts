import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import type { YearEnd } from '../../../../libs/api/src/routes.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Refused } from '../../src/refusal.ts';
import { finalThrough, keptFigures, keptYearEnd, markFinal, mostVersions, takeBackFinal } from '../../src/reports/year-end-kept.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, user] = [randomUUID(), randomUUID()];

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
  await run(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`);
  await run(`INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Ari')`, [user]);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type, report_line) VALUES ($1, $2, '200', 'Sales', 'income', 'sales')`, [randomUUID()]);
  await run(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '2000-01-01', 3)`);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const figures = (amount: string) => ({
  to: '2026-03-31',
  currency: 'NZD',
  form: { name: 'IR10', edition: 'March 2026' },
  look: [],
  changedWhileReading: false,
  boxes: [{ box: '2', name: 'Sales', amount: { amount, currency: 'NZD' }, accounts: [] }],
}) as unknown as YearEnd;

const codeOf = (answer: object) => ('refused' in answer ? (answer as Refused).refused[0]!.code : undefined);

const now = new Date('2026-05-01T00:00:00Z');
let minute = 0;
const clock = () => new Date(Date.UTC(2026, 4, 1, 0, minute++));
const mark = (id: string, note?: string, amount = '100') =>
  markFinal(server, tenant, { id, to: '2026-03-31', ...(note && { note }) }, { by: { user }, now, clock, pack: async () => figures(amount) });

test('a version is kept as it was, shows what moved since, and is taken back by a second row', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  const day = (of = tenant) => server.withTenant(of, (client) => finalThrough(client, of));
  assert.equal(await day(), null);
  const kept = await mark(first, ' Sent on 7 Jul ');
  assert.deepEqual(kept, { id: first, at: '2026-05-01T00:00:00.000Z', by: 'Ari', note: 'Sent on 7 Jul', takenBack: null });
  assert.equal(codeOf(await mark(first, 'another note')), 'id_used');
  const otherYear = await markFinal(server, tenant, { id: first, to: '2025-03-31', note: 'Sent on 7 Jul' }, { by: { user }, now, pack: async () => figures('100') });
  assert.equal(codeOf(otherYear), 'id_used');
  assert.deepEqual((await run('SELECT accounts FROM year_end_versions WHERE tenant_id = $1')).rows[0]!.accounts, [{ code: '200', name: 'Sales', reportLine: 'sales' }]);
  assert.equal(codeOf(await keptFigures(server, tenant, randomUUID())), 'no_version');
  assert.equal(codeOf(await keptFigures(server, randomUUID(), first)), 'no_version');
  assert.equal(codeOf(await takeBackFinal(server, randomUUID(), first, { by: { user }, now })), 'no_version');
  assert.deepEqual(await mark(first, 'Sent on 7 Jul', '999'), kept);
  assert.deepEqual(await keptFigures(server, tenant, first), { figures: figures('100'), marked: { day: '2026-05-01', by: 'Ari', takenBack: false } });
  const page = await keptYearEnd(server, tenant, figures('130'));
  assert.equal(page.final, first);
  assert.deepEqual(page.changed.map((one) => [one.then?.amount, one.now?.amount]), [['100', '130']]);

  const longest = '\u{1F600}'.repeat(200);
  assert.equal((await mark(second, longest, '130') as { note: string }).note, longest);
  assert.deepEqual(await takeBackFinal(server, tenant, second, { by: { user }, now }), { changed: true });
  assert.deepEqual(await takeBackFinal(server, tenant, second, { by: { user }, now }), { changed: false });
  const gone = await keptFigures(server, tenant, second);
  assert.equal('marked' in gone && gone.marked.takenBack, true);
  const after = await keptYearEnd(server, tenant, figures('100'));
  assert.equal(after.final, first);
  assert.deepEqual(after.changed, []);
  assert.equal(after.versions.length, 2);
  assert.equal(codeOf(await mark(second, longest, '130')), 'id_used');

  await assert.rejects(run('UPDATE year_end_versions SET note = NULL WHERE tenant_id = $1'), /permission denied/);
  await assert.rejects(run('DELETE FROM year_end_take_backs WHERE tenant_id = $1'), /permission denied/);
  const events = await run(`SELECT action FROM events WHERE tenant_id = $1 ORDER BY at, action`);
  assert.deepEqual(events.rows.map((row) => row.action).sort(), ['year_end_final_taken_back', 'year_end_marked_final', 'year_end_marked_final']);
  await run(`INSERT INTO year_end_versions (tenant_id, id, year_to, kept_at, user_id, figures, accounts)
    SELECT $1, gen_random_uuid(), '2026-03-31', '2000-01-01', $2, $3::jsonb, '[]' FROM generate_series(1, $4)`, [user, JSON.stringify(figures('100')), mostVersions - 2]);
  assert.equal(codeOf(await mark(randomUUID())), 'too_many_versions');

  assert.equal(await day(randomUUID()), null);
  const later = randomUUID();
  await run(`INSERT INTO year_end_versions (tenant_id, id, year_to, kept_at, user_id, figures, accounts) VALUES ($1, $2, '2027-03-31', now(), $3, '{}', '[]')`, [later, user]);
  assert.equal(await day(), '2027-03-31');
  await run(`INSERT INTO year_end_take_backs (tenant_id, version_id, user_id, at) VALUES ($1, $2, $3, now())`, [later, user]);
  assert.equal(await day(), '2026-03-31');
});

test('a booking that is not in the ledger refuses, and is named', async () => {
  await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'journal', 'acc:test/x', '2026-02-01')`, [randomUUID()]);
  const done = await mark(randomUUID());
  assert.equal(codeOf(done), 'unbooked');
  assert.equal((await keptYearEnd(server, tenant, figures('100'))).holding.length, 1);
});
