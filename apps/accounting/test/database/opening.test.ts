import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { status } from '@grpc/grpc-js';
import pg from 'pg';
import type { Entry } from '../../../../libs/ledger/src/index.ts';
import { saveCoding } from '../../src/bank/coding.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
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
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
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

test('a booked opening is reversed once with its sides swapped, and a new one gets the next key', async () => {
  const reverse = 'reverse --posting acc:opening/1';
  const voided = 'acc:opening/1/void 2026-04-01 booked entry of acc:opening/1/void';

  assert.match((await command(reverse))[1].at(-1)!, /nothing is written/);
  assert.match((await command('reverse --posting acc:opening/9 --book'))[1].join(), /no posting with this key/);
  const server = new Database(new pg.Pool(at('accounting_server')));
  const original = await planReversal(server, tenant, 'acc:opening/1');
  assert.ok(!('refused' in original));
  await saveReversal(server, tenant, original);
  await server.close();
  const early = await command('opening-balances --date 2026-04-01 --book --difference=1.00', 'code,debit,credit\n100,1,');
  assert.match(early[1].join(), /reversal that is not booked/);
  for (const _again of [1, 2]) {
    const [code, out] = await command(`${reverse} --book`);
    assert.deepEqual([code, out.at(-1)], [exit.done, voided]);
  }
  const sides = (key: string) => (entries.get(`entry of ${key}`) as Entry).lines.map(({ side }) => side);
  assert.deepEqual(sides('acc:opening/1'), ['SIDE_DEBIT', 'SIDE_CREDIT']);
  assert.deepEqual(sides('acc:opening/1/void'), ['SIDE_CREDIT', 'SIDE_DEBIT']);
  assert.equal((entries.get('entry of acc:opening/1/void') as Entry).reverses_entry_id, 'entry of acc:opening/1');
  assert.match((await command('reverse --posting acc:opening/1/void --book'))[1].join(), /a reversal is not reversed/);

  const again = 'opening-balances --date 2026-04-01 --book --difference=2.00';
  const [code, out] = await command(again, 'code,debit,credit\n100,2,');
  assert.deepEqual([code, out.at(-1)], [exit.done, 'acc:opening/2 2026-04-01 booked entry of acc:opening/2']);
  assert.equal((await command(again, 'code,debit,credit\n100,2,'))[1].at(-1), out.at(-1));
  assert.equal((await command('outbox verify'))[0], exit.done);
});

test('US dollars a gateway held on opening day leave with the April payout, and the difference is booked', async () => {
  locked = false;
  const [shop, bank, upload, line] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await command('setup --country NZ --currency NZD --time-zone Pacific/Auckland', '', shop);
  await command('accounts import', 'code,name,type\n100,Bank,asset\n495,Exchange,expense\n610,Gateway,asset\n850,Clearing,liability', shop);
  const server = new Database(new pg.Pool(at('accounting_server')));
  const query = (text: string) => server.withTenant(shop, async (client) => (await client.query(text)).rows);
  try {
    for (const [code, role] of [['495', 'fx_result'], ['610', 'gateway_clearing'], ['850', 'fx_clearing']]) {
      await query(`UPDATE accounts SET role = '${role}' WHERE code = '${code}'`);
    }
    const file = 'code,debit,credit,currency,home_value\n610,120.00,,,\n610,100.00,,USD,166.00';
    const [, booked] = await command('opening-balances --date 2024-03-31 --book --difference=286.00', file, shop);
    assert.equal(booked.at(-1), 'acc:opening/1 2024-03-31 booked entry of acc:opening/1');
    await query(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
      SELECT tenant_id, '${bank}', id, 'x', 'NZD', '2024-04-01', '{}' FROM accounts WHERE code = '100'`);
    await query(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256) VALUES ('${shop}', '${upload}', '${bank}', 'file', sha256('x'))`);
    await query(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id) VALUES ('${shop}', '${line}', '${bank}', '${upload}')`);
    await query(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
      VALUES ('${shop}', '${line}', '${bank}', 1, '2024-04-02', 29000, 'NZD', 'x')`);
    const parts = [
      { account: '610', amount: '170.00', currency: 'USD', taken: '100.00' },
      { account: '610', amount: '120.00' },
    ];
    const coded = await saveCoding(server, shop, line, parts, { by: { operator: 'tester' }, now: new Date(), maxAgeDays: 4 });
    assert.ok('id' in coded, JSON.stringify(coded));
    const sums = await query(`SELECT a.code, l.currency, sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::int AS amount
      FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
      WHERE a.code IN ('495', '610') GROUP BY a.code, l.currency ORDER BY a.code, l.currency`);
    assert.deepEqual(sums, [
      { code: '495', currency: 'NZD', amount: -400 },
      { code: '610', currency: 'NZD', amount: 0 },
      { code: '610', currency: 'USD', amount: 0 },
    ]);
  } finally {
    await server.close();
  }
});
