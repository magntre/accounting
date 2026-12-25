import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test, type TestContext } from 'node:test';
import { status } from '@grpc/grpc-js';
import pg from 'pg';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Entry } from '../../../../libs/ledger/src/index.ts';
import type { Ledger } from '../../src/ledger.ts';
import { deliverPending } from '../../src/outbox/deliver.ts';
import { fake } from '../outbox.ts';
import { postingStore } from '../../src/outbox/store.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const entries = new Map<string, object>();
const lines: string[] = [];
let denied = false;

const ledger = {
  createLedger: async () => 'ledger-1',
  createAccount: async (_tenant: string, _ledger: string, key: string) => `of ${key}`,
  appendEntry: async (_tenant: string, _ledger: string, entry: { external_id: string }) => {
    if (denied) throw Object.assign(new Error('no grant'), { code: status.PERMISSION_DENIED });
    entries.set(`entry of ${entry.external_id}`, entry);
    return `entry of ${entry.external_id}`;
  },
  getEntry: async (_tenant: string, _ledger: string, id: string) => {
    const entry = entries.get(id);
    if (!entry) throw Object.assign(new Error('no entry'), { code: status.NOT_FOUND });
    return entry;
  },
  close: () => {},
} as unknown as Ledger;

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

const amount = String(2n ** 53n + 1n);

async function save(t: TestContext, owner: string) {
  const database = new Database(new pg.Pool(at('accounting_server')));
  t.after(() => database.close());
  await database.withTenant(owner, async (client) => {
    await client.query(
      "INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC') ON CONFLICT DO NOTHING",
      [owner],
    );
    const id = randomUUID();
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
       VALUES ($1, $2, 'opening', 'acc:opening/1', '2026-04-01')`,
      [owner, id],
    );
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       SELECT $1, $2, row_number() OVER (), a.id, s.side, $3, 'NZD'
       FROM accounts a CROSS JOIN (VALUES ('debit'), ('credit')) s(side) WHERE a.tenant_id = $1`,
      [owner, id, amount],
    );
  });
  return database;
}

async function command(line: string, input = '', owner = tenant): Promise<[number, string[]]> {
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))), ledger }),
    input: async () => Buffer.from(input),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const words = line.split(' ');
  const argv = [...words, '--tenant', owner];
  const code = await run(argv, {}, output, host);
  return [code, lines.splice(0).filter((text) => !text.startsWith('ledger '))];
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  await command('setup --country NZ --currency NZD --time-zone Pacific/Auckland');
  await command('accounts import', 'code,name,type\n100,Bank,asset');
});

after(async () => {
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name} WITH (FORCE)`), 'postgres');
});

test('the outbox commands list, send and verify what was saved', async (t) => {
  await save(t, tenant);
  await save(t, randomUUID());
  const pending = 'acc:opening/1 2026-04-01 pending';
  assert.deepEqual(await command('outbox list'), [exit.done, [pending]]);
  denied = true;
  assert.deepEqual(await command('outbox deliver'), [exit.failed, [`${pending} no grant: is this plugin granted ledger.post for the tenant?`]]);
  denied = false;
  const booked = 'acc:opening/1 2026-04-01 booked entry of acc:opening/1';
  assert.deepEqual(await command('outbox deliver'), [exit.done, [booked]]);
  assert.deepEqual(await command('outbox deliver'), [exit.done, ['nothing is pending']]);
  assert.deepEqual(await command('outbox verify'), [exit.done, ['acc:opening/1 entry of acc:opening/1 is in the ledger']]);
  const sent = [...entries.values()].flatMap((entry) => (entry as Entry).lines.map((line) => line.amount));
  assert.deepEqual(sent, Array(4).fill(amount));
  entries.clear();
  const missing = 'acc:opening/1 entry of acc:opening/1 is missing from the ledger';
  assert.deepEqual(await command('outbox verify'), [exit.failed, [missing]]);
});

test('two deliveries of one posting at once both report the first outcome', async (t) => {
  const other = randomUUID();
  const database = await save(t, other);
  const store = postingStore(database, other);
  const both = Promise.withResolvers<void>();
  let appends = 0;
  const [first, second] = await Promise.all(
    ['one', 'two'].map(async (entryId) => {
      const { delivery } = fake();
      const appendEntry = async () => {
        if (++appends === 2) both.resolve();
        await both.promise;
        return entryId;
      };
      const answered = { ...delivery.ledger(''), appendEntry };
      return deliverPending({ ...delivery, tenant: other, store, ledger: () => answered });
    }),
  );
  const [stored] = await store.postings();
  assert.equal(stored.state, 'booked');
  assert.deepEqual([first[0].entryId, second[0].entryId], [stored.entryId, stored.entryId]);
});

function saved(owner: string, minutesAgo: number, booked = false) {
  return connected('postgres', async (client) => {
    await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [owner]);
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, created_at)
       VALUES ($1, $2, 'opening', 'acc:opening/1', '2026-04-01', now() - make_interval(mins => $3))`,
      [owner, randomUUID(), minutesAgo],
    );
    if (booked) await client.query("UPDATE postings SET state = 'booked', entry_id = 'e' WHERE tenant_id = $1", [owner]);
  });
}

test('outbox check fails once a posting has waited too long for the ledger', async () => {
  const [fresh, old, done] = [randomUUID(), randomUUID(), randomUUID()];
  await saved(fresh, 14);
  await saved(done, 16, true);
  assert.equal((await command('outbox check', '', done))[0], exit.done);
  await saved(old, 16);
  assert.equal((await command('outbox check', '', fresh))[0], exit.done);
  const [code, said] = await command('outbox check', '', old);
  assert.equal(code, exit.failed);
  assert.match(said.join(), /waiting over 15 minutes for the ledger: 1;/);
});
