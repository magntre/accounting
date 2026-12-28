import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { judge, readFacts } from '../../src/database/check.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { postingsByKey } from '../../src/outbox/by-key.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const files = loadMigrations();
const [mine, theirs] = [randomUUID(), randomUUID()];
const account = randomUUID();
const posting = randomUUID();

let server: Database;
let owner: Database;

async function connected<T>(user: string, work: (client: pg.Client) => Promise<T>, database = name): Promise<T> {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

type Statement = [string, unknown[]];

const insertPosting = (tenant: string, id: string, external: string): Statement => [
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
     VALUES ($1, $2, 'opening', $3, '2026-04-01')`,
  [tenant, id, external],
];

const insertLine = (tenant: string, id: string, position: number): Statement => [
    `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
     VALUES ($1, $2, $3, $4, 'debit', 100, 'NZD')`,
  [tenant, id, position, account],
];

const run = (database: Database, tenant: string, text: string, values: unknown[] = []) =>
  database.withTenant(tenant, async (client) => (await client.query(text, values)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, files));
  server = new Database(new pg.Pool(at('accounting_server')));
  owner = new Database(new pg.Pool(at('accounting_migrator')));
  await server.withTenant(mine, async (client) => {
    await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [mine]);
    await client.query("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'Bank', 'asset')", [
      mine,
      account,
    ]);
    await client.query(...insertPosting(mine, posting, 'acc:opening/1'));
    await client.query(...insertLine(mine, posting, 1));
  });
});

after(async () => {
  await server.close();
  await owner.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('the migrated database passes the check as the server, and not as its owner', async () => {
  assert.deepEqual(judge(await server.read(readFacts), files), []);
  assert.match(judge(await owner.read(readFacts), files).join('\n'), /the role owns books/);
});

test('a privilege too many is refused', async (t) => {
  const asOwner = (text: string) => connected('accounting_migrator', (client) => client.query(text));
  t.after(async () => {
    await asOwner('REVOKE DELETE ON accounts FROM accounting_server');
    await asOwner('REVOKE INSERT ON schema_migrations FROM accounting_server');
    await asOwner(`REVOKE CREATE ON DATABASE ${name} FROM accounting_server`);
  });
  await asOwner('GRANT DELETE ON accounts TO accounting_server');
  await asOwner('GRANT INSERT ON schema_migrations TO accounting_server');
  await asOwner(`GRANT CREATE ON DATABASE ${name} TO accounting_server`);
  assert.deepEqual(judge(await server.read(readFacts), files), [
    'the role may create objects in the database',
    'the role may rewrite the record of applied migrations',
    'the role may rewrite or empty table accounts',
  ]);
});

test('a second migrate is told so', async () => {
  await connected('accounting_migrator', async (holder) => {
    await holder.query("SELECT pg_advisory_lock(hashtext('magntre.accounting.migrate'))");
    await assert.rejects(connected('accounting_migrator', (client) => migrate(client, files)), /another migrate/);
  });
});

test('money and names that are not well formed are not stored', async () => {
  const values = { code: '200', name: 'Sales', type: 'income' };
  for (const [column, bad] of [
    ['code', { code: 'a b' }],
    ['name', { name: '' }],
    ['name', { name: 'a\nb' }],
    ['type', { type: 'revenue' }],
  ] as const) {
    const { code, name: label, type } = { ...values, ...bad };
    const insert = 'INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, $3, $4, $5)';
    await assert.rejects(run(server, mine, insert, [mine, randomUUID(), code, label, type]), { constraint: `accounts_${column}_check` });
  }
  for (const [column, amount, currency] of [
    ['amount', '0', 'NZD'],
    ['amount', '-1', 'NZD'],
    ['currency', '1', 'nzd'],
    ['currency', '1', 'NZ D'],
  ]) {
    const insert = server.withTenant(mine, async (client) => {
      const id = randomUUID();
      await client.query(...insertPosting(mine, id, id));
      const [text] = insertLine(mine, id, 1);
      await client.query(text.replace("100, 'NZD'", '$5, $6'), [mine, id, 1, account, amount, currency]);
    });
    await assert.rejects(insert, { constraint: `posting_lines_${column}_check` }, `${amount} ${currency}`);
  }
});

test('migrating again does nothing, and a superuser is refused', async () => {
  assert.deepEqual(await connected('accounting_migrator', (client) => migrate(client, files)), []);
  await assert.rejects(connected('postgres', (client) => migrate(client, files)), /superuser/);
});

test('a migration that fails leaves nothing behind', async () => {
  const bad = { name: '9999_bad.sql', sql: 'CREATE TABLE half (x int); SELECT nonsense', sha256: 'x' };
  await assert.rejects(connected('accounting_migrator', (client) => migrate(client, [...files, bad])), /9999_bad/);
  assert.deepEqual(judge(await server.read(readFacts), files), []);
});

test('an amount is kept exactly', async () => {
  const id = randomUUID();
  await server.withTenant(mine, async (client) => {
    await client.query(...insertPosting(mine, id, id));
    const [text, values] = insertLine(mine, id, 1);
    await client.query(text.replace('100,', "9007199254740993,"), values);
  });
  assert.deepEqual(await run(server, mine, 'SELECT amount FROM posting_lines WHERE posting_id = $1', [id]), [
    { amount: '9007199254740993' },
  ]);
});

test('row-level security alone hides another tenant and takes nothing in its name', async () => {
  for (const table of ['books', 'accounts', 'postings', 'posting_lines']) {
    assert.deepEqual(await run(server, theirs, `SELECT * FROM ${table}`), [], table);
    assert.deepEqual(await run(owner, theirs, `SELECT * FROM ${table}`), [], table);
  }
  for (const statement of [
    insertPosting(mine, randomUUID(), 'x'),
    insertLine(mine, posting, 2),
    ["INSERT INTO books VALUES ($1, 'l', 'NZ', 'NZD', 'UTC')", [mine]] as Statement,
    ["INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '9', 'x', 'asset')", [mine, account]] as Statement,
  ]) {
    await assert.rejects(run(server, theirs, ...statement), /row-level security|written with their posting/, statement[0]);
  }
  await run(server, theirs, "UPDATE accounts SET name = 'taken'");
  await run(server, theirs, "UPDATE postings SET state = 'refused'");
  assert.deepEqual(await run(server, mine, "SELECT 1 FROM accounts WHERE name = 'taken'"), []);
  assert.deepEqual(await run(server, mine, "SELECT 1 FROM postings WHERE state = 'refused'"), []);
});

test('nothing is read without a tenant', async () => {
  await assert.rejects(
    server.read((client) => client.query('SELECT * FROM accounts')),
    /app.tenant_id is not set/,
  );
});

test('the server may not remove or rewrite', async () => {
  for (const text of [
    'DELETE FROM books',
    'DELETE FROM accounts',
    'DELETE FROM postings',
    'DELETE FROM posting_lines',
    'UPDATE posting_lines SET amount = 1',
    'UPDATE accounts SET code = code',
    "UPDATE books SET country = 'AU'",
    'UPDATE postings SET posting_date = posting_date',
    'UPDATE postings SET created_at = now()',
    'TRUNCATE posting_lines',
  ]) {
    await assert.rejects(run(server, mine, text), /permission denied/, text);
  }
});

test('the triggers hold the owner too', async () => {
  const refused: [string, RegExp][] = [
    ["UPDATE accounts SET code = '101'", /account never changes/],
    ["UPDATE accounts SET type = 'expense'", /account never changes/],
    ['DELETE FROM postings', /DELETE on postings is not allowed/],
    ['DELETE FROM posting_lines', /DELETE on posting_lines is not allowed/],
    ['UPDATE posting_lines SET amount = 1', /UPDATE on posting_lines is not allowed/],
    ['TRUNCATE posting_lines', /TRUNCATE on posting_lines is not allowed/],
    ["UPDATE postings SET state = 'refused', posting_date = '2026-05-01'", /only the outcome/],
    ["UPDATE postings SET entry_id = 'e'", /only the outcome/],
    ['UPDATE postings SET reverses_posting_id = id', /only the outcome/],
    ["UPDATE postings SET true_date = '2024-01-01'", /only the outcome/],
    ["UPDATE postings SET state = 'refused', reverses_posting_id = id", /only the outcome/],
    ["UPDATE postings SET state = 'refused', after_posting_id = id", /only the outcome/],
  ];
  for (const [text, message] of refused) await assert.rejects(run(owner, mine, text), message, text);
  await assert.rejects(run(server, mine, ...insertLine(mine, posting, 2)), /written with their posting/);
  const [text, values] = insertPosting(mine, randomUUID(), 'unlinked');
  await assert.rejects(run(server, mine, text.replace("'opening'", "'reversal'"), values), /check constraint/);
});

test('a booked posting names its entry, and takes no more lines', async () => {
  await assert.rejects(run(server, mine, "UPDATE postings SET state = 'booked'"), /check constraint/);
  const settled = server.withTenant(mine, async (client) => {
    const id = randomUUID();
    await client.query(...insertPosting(mine, id, 'settled'));
    await client.query("UPDATE postings SET state = 'refused' WHERE id = $1", [id]);
    await client.query(...insertLine(mine, id, 1));
  });
  await assert.rejects(settled, /written with their posting/);
});

test('a ledger account id and an outcome are written once, and a refused posting frees its id', async () => {
  await run(server, mine, "UPDATE accounts SET name = 'Cheque', ledger_account_id = 'a'");
  await assert.rejects(run(server, mine, "UPDATE accounts SET ledger_account_id = 'b'"), /never changes/);
  await assert.rejects(run(server, mine, ...insertPosting(mine, randomUUID(), 'acc:opening/1')), /unique/);
  const first = [posting];
  await run(server, mine, "UPDATE postings SET state = 'refused', refusal = 'locked' WHERE id = $1", first);
  await assert.rejects(
    run(server, mine, "UPDATE postings SET state = 'conflicted' WHERE id = $1", first),
    /only the outcome/,
  );
  await run(server, mine, ...insertPosting(mine, randomUUID(), 'acc:opening/1'));
});

test('under row-level security the server reaches a posting by a joined key through the index', async () => {
  await run(server, mine, `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    SELECT $1, gen_random_uuid(), 'opening', 'acc:filler/' || n, '2026-04-01' FROM generate_series(1, 2000) n`, [mine]);
  await connected('accounting_migrator', (client) => client.query('ANALYZE postings, accounts'));
  const rows = await run(
    server,
    mine,
    `EXPLAIN (COSTS OFF) SELECT (SELECT p.id FROM ${postingsByKey('p', 'a.tenant_id', "'acc:bill/' || a.id")}) FROM accounts a`,
  );
  assert.match(rows.map((row) => row['QUERY PLAN']).join('\n'), /Index Cond: .*external_id = /);
});
