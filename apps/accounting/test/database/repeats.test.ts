import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { setInUse } from '../../src/books/account-use.ts';
import { discardDraft, findDraft, listDrafts } from '../../src/documents/drafts.ts';
import { postingCommands } from '../../src/posting-commands.ts';
import { repeatCommands } from '../../src/repeat-commands.ts';
import { draftRepeats, listRepeats, readRepeat, setRepeat, stopRepeat } from '../../src/documents/repeats.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const on = (day: string) => ({ by: { operator: 'Olive' }, now: new Date(`${day}T00:00:00Z`) });
const fields = readRepeat({
  supplier: 'Example Supplier',
  currency: 'NZD',
  lines: [{ account: '400', amount: '11500' }],
  day: 31,
  everyMonths: 1,
  first: '2027-01-31',
  dueDays: 14,
})!;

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

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', async (client) => migrate(client, await loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs])
    await server.withTenant(tenant, (client) =>
      client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [tenant]),
    );
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const drafted = async (tenant = mine) =>
  (await listDrafts(server, tenant)).drafts.map(({ date, dueDate, number }) => [date, dueDate, number]).sort();

test('each due day makes one draft, however often it is asked, until the bill is stopped', async () => {
  const id = randomUUID();
  const set = (day: string, more = {}, changed = fields) => setRepeat(server, mine, { id, ...more }, changed, on(day));
  assert.deepEqual(await set('2027-03-01'), { refused: 'past', drafts: 2 });
  assert.deepEqual(await listRepeats(server, mine), []);
  const made = { repeat: { id, revision: 1, stopped: false, ...fields } };
  assert.deepEqual(await set('2027-03-01', { past: true }), made);
  assert.deepEqual(await set('2027-03-02'), made);
  assert.deepEqual(await drafted(), []);

  assert.deepEqual([await draftRepeats(server, mine, on('2027-03-01')), await draftRepeats(server, mine, on('2027-03-01'))], [2, 0]);
  assert.deepEqual(await drafted(), [
    ['2027-01-31', '2027-02-14', null],
    ['2027-02-28', '2027-03-14', null],
  ]);
  const [first] = (await listDrafts(server, mine)).drafts;
  assert.equal((await findDraft(server, mine, first!.id))!.repeated, true);
  await discardDraft(server, mine, first!.id, on('2027-03-01'));
  assert.equal(await draftRepeats(server, mine, on('2027-03-30')), 0);

  const earlier = { ...fields, day: 1 };
  assert.deepEqual(await set('2027-05-20', {}, earlier), { refused: 'changed' });
  assert.deepEqual(await set('2027-05-20', { revision: 1 }, earlier), { repeat: { id, revision: 2, stopped: false, ...earlier } });
  assert.deepEqual((await drafted()).map(([date]) => date).slice(-2), ['2027-03-31', '2027-04-30']);
  assert.equal(await draftRepeats(server, mine, on('2027-05-31')), 1);
  assert.equal((await drafted()).at(-1)![0], '2027-05-01');
  assert.equal(await draftRepeats(server, mine, { ...on('2027-06-01'), now: new Date('2027-05-31T13:00:00Z') }), 1);

  assert.deepEqual(await listRepeats(server, theirs), []);
  assert.equal(await draftRepeats(server, theirs, on('2027-09-01')), 0);
  assert.deepEqual(await setRepeat(server, theirs, { id, revision: 2 }, fields, on('2027-06-01')), { refused: 'changed' });
  assert.equal(await stopRepeat(server, theirs, id, on('2027-09-01')), false);
  await server.withTenant(mine, (client) =>
    client.query(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, gen_random_uuid(), '400', 'Rent', 'expense')`, [mine]));
  const holds = async () => {
    const answer = await setInUse(server, mine, { code: '400', inUse: false, dryRun: true, ...on('2027-06-02') });
    return 'refused' in answer && answer.refused[0].code;
  };
  assert.equal(await holds(), 'held_repeating');
  assert.equal(await stopRepeat(server, mine, id, on('2027-06-02')), true);
  assert.equal(await holds(), 'held_bill_draft');
  assert.equal(await stopRepeat(server, mine, id, on('2027-06-02')), true);
  assert.equal(await draftRepeats(server, mine, on('2027-09-01')), 0);
  assert.equal((await drafted()).length, 5);
  assert.deepEqual(await set('2027-09-01', { revision: 2 }), { refused: 'stopped' });
});

test('an identical request that races itself is stored once and answered alike, and an unknown tenant is refused', async () => {
  const id = randomUUID();
  const later = { ...fields, first: '2028-01-31', dueDays: null };
  const both = await Promise.all([1, 2].map(() => setRepeat(server, theirs, { id }, later, on('2027-01-01'))));
  assert.deepEqual(both[0], both[1]);
  assert.ok('repeat' in both[0]!);
  const nobody = randomUUID();
  assert.deepEqual(await setRepeat(server, nobody, { id }, later, on('2027-01-01')), { refused: 'no_books' });
  assert.equal(await draftRepeats(server, nobody, on('2027-01-01')), 0);
});

test('two that draft at once make each draft once', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, (client) =>
    client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [tenant]),
  );
  await setRepeat(server, tenant, { id: randomUUID() }, { ...fields, first: '2029-01-31' }, on('2027-01-01'));
  const made = await Promise.all([1, 2].map(() => draftRepeats(server, tenant, on('2029-04-01'))));
  assert.deepEqual(made.sort(), [0, 3]);
});

test('the outbox loop makes what is due, recorded as made by the repeating bill', async () => {
  const [tenant, unserved] = [randomUUID(), randomUUID()];
  const first = new Date().toISOString().slice(0, 8) + '01';
  for (const business of [tenant, unserved]) {
    await server.withTenant(business, (client) =>
      client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [business]),
    );
    await setRepeat(server, business, { id: randomUUID(), past: true }, { ...fields, day: 1, first, last: first }, on(first));
  }
  const folder = await mkdtemp(join(tmpdir(), 'tenant-'));
  const stopping = new AbortController();
  const said: string[] = [];
  const say = (line: string) => {
    said.push(line);
    if (line.startsWith('repeating bills')) stopping.abort();
  };
  try {
    await writeFile(join(folder, 'tenant'), tenant);
    await postingCommands['outbox run']!.act(
      { database: server, ledger: {} } as never,
      { 'tenant-file': join(folder, 'tenant') },
      { say, warn: say },
      { stopSignal: () => AbortSignal.any([stopping.signal, AbortSignal.timeout(5_000)]) } as never,
      {},
    );
  } finally {
    await rm(folder, { recursive: true });
  }
  assert.ok(said.includes('repeating bills made 1 draft bills'));
  const { rows } = await server.withTenant(tenant, (client) =>
    client.query("SELECT operator FROM events WHERE tenant_id = $1 AND action = 'bill_drafted'", [tenant]),
  );
  assert.deepEqual(rows, [{ operator: 'repeating bill' }]);
  assert.deepEqual(await drafted(unserved), []);
});

test('the command drafts the past when told to and lists what it stored, and no stopped bill is changed by any role', async () => {
  const id = randomUUID();
  const lines: string[] = [];
  const say = (line: string) => void lines.push(line);
  const run = (values: Record<string, string>, given: unknown) =>
    repeatCommands['bills repeat']!.act({ database: server }, { tenant: theirs, id, ...values }, { say, warn: say }, {
      input: async () => Buffer.from(JSON.stringify(given)),
    } as never, {});
  const recent = { ...fields, first: new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10) };
  assert.equal(await run({ past: 'true' }, recent), 0);
  assert.equal(await draftRepeats(server, theirs, { ...on('2027-06-01'), now: new Date() }) > 0, true);
  await repeatCommands['bills repeats']!.act({ database: server }, { tenant: theirs }, { say, warn: say }, {} as never, {});
  assert.deepEqual(JSON.parse(lines[lines.findIndex((line) => line.startsWith(id)) + 1]!), recent);
  await stopRepeat(server, theirs, id, on('2027-06-02'));
  await assert.rejects(connected('accounting_migrator', async (client) => {
    await client.query(`SELECT set_config('app.tenant_id', '${theirs}', false)`);
    await client.query('UPDATE bill_repeats SET day = 1');
  }), { code: 'P0001' });
});
