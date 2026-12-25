import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { status } from '@grpc/grpc-js';
import pg from 'pg';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Ledger } from '../../src/ledger.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const entries = new Map<string, object>();
const lines: string[] = [];
let locked = true;

const ledger = {
  createLedger: async () => 'ledger-1',
  createAccount: async (_tenant: string, _ledger: string, key: string) => `of ${key}`,
  appendEntry: async (_tenant: string, _ledger: string, entry: { external_id: string }) => {
    if (locked) throw Object.assign(new Error('locked'), { code: status.FAILED_PRECONDITION });
    entries.set(`entry of ${entry.external_id}`, entry);
    return `entry of ${entry.external_id}`;
  },
  getEntry: async (_tenant: string, _ledger: string, id: string) => entries.get(id),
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

async function command(line: string, input = '', owner = tenant): Promise<[number, string[]]> {
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))), ledger }),
    input: async () => Buffer.from(input),
    serve: () => Promise.reject(new Error('must not serve')),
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

test('opening balances are written only with --book and the difference, and only once', async () => {
  const file = 'code,debit,credit\n100,150.00,';
  const opening = 'opening-balances --date 2026-04-01';

  const [dry, said] = await command(opening, file);
  assert.equal(dry, exit.done);
  assert.match(said.join('\n'), /balancing line: credit 150\.00 NZD[^]*--book --difference=150\.00$/);
  assert.equal((await command(`${opening} --book`, file))[0], exit.refusedInput);
  assert.equal((await command(`${opening} --book --difference=1.00`, file))[0], exit.refusedInput);
  const empty = await command(`${opening} --book`, 'code,debit,credit\n100,0,');
  assert.match(empty[1].join(), /no amount to book/);
  assert.deepEqual(await command('outbox list'), [exit.done, ['there are no postings']]);

  const book = `${opening} --book --difference=150.00`;
  const [code, out] = await command(book, file);
  assert.deepEqual([code, out.at(-1)], [exit.failed, 'acc:opening/1 2026-04-01 refused FAILED_PRECONDITION']);
  locked = false;
  const booked = 'acc:opening/1 2026-04-01 booked entry of acc:opening/1';
  for (const _again of [1, 2]) {
    const [code, out] = await command(book, file);
    assert.deepEqual([code, out.at(-1)], [exit.done, booked]);
  }
  const other = await command(`${opening} --book --difference=2.00`, 'code,debit,credit\n100,2,');
  assert.equal(other[0], exit.refusedInput);
  assert.match(other[1].at(-1)!, /another date or other lines/);
  const later = await command('opening-balances --date 2026-04-02 --book --difference=150.00', file);
  assert.match(later[1].at(-1)!, /another date or other lines/);
  assert.deepEqual(await command('outbox deliver'), [exit.done, ['nothing is pending']]);
  assert.deepEqual(await command('outbox verify'), [
    exit.done,
    ['acc:opening/1 entry of acc:opening/1 is in the ledger'],
  ]);
  assert.match((await command(opening, file, randomUUID()))[1].join(), /books are not set up/);
});
