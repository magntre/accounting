import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { bankAccounts } from '../../src/bank/accounts.ts';
import { saveOpening, type Opening } from '../../src/books/opening-balances.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const mapping = { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee'] };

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

async function command(line: string, input = '', tenant = mine): Promise<[number, string]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: async () => Buffer.from(input),
    serve: () => Promise.reject(new Error('must not serve')),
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
    await server.withTenant(tenant, async (client) => {
      await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [tenant]);
      await client.query("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'Bank', 'asset')", [
        tenant,
        randomUUID(),
      ]);
    });
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a bank account is added, listed and reads a file, for its own tenant only', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.deepEqual(await command(add, JSON.stringify(mapping)), [
    exit.done,
    'the bank account is added: lines from 2026-04-01',
  ]);
  assert.equal((await command(add, JSON.stringify(mapping)))[0], exit.refusedInput);
  assert.deepEqual(await command('bank list'), [exit.done, '100 NZD from 2026-04-01 - Cheque']);
  assert.deepEqual(await command('bank list', '', theirs), [exit.done, 'there are no bank accounts']);

  const skipping = JSON.stringify({ ...mapping, skip: 1 });
  assert.equal((await command('bank mapping --account 100', skipping))[0], exit.done);
  const file = 'Statement\nDate,Amount,Payee\n02/04/2026,-5.00,Shop';
  assert.deepEqual(await command('bank import --account 100', file), [
    exit.done,
    'row 3: 2026-04-02 -5.00 NZD Shop\nlines: 1; left out: 0 of zero, 0 before the first date\nnothing is written',
  ]);
  assert.equal((await command('bank import --account 100', file, theirs))[0], exit.refusedInput);
  assert.equal((await command('bank mapping --account 100', skipping, theirs))[0], exit.refusedInput);

  const [{ id }] = await bankAccounts(server, mine);
  assert.deepEqual(await bankAccounts(server, theirs), []);
  await assert.rejects(inTenant("UPDATE bank_accounts SET label = 'x'"), /permission denied/);
  await assert.rejects(inTenant('DELETE FROM bank_accounts'), /permission denied/);
  const [{ id: theirAccount }] = await inTenant('SELECT id FROM accounts', theirs);
  const insert = (tenant: string) =>
    inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
      VALUES ('${tenant}', gen_random_uuid(), '${theirAccount}', 'x', 'NZD', '2026-04-01', '{}')`);
  await assert.rejects(insert(theirs), /row-level security/);
  await assert.rejects(insert(mine), /foreign key/);
  const opening = (date: string) => ({ date, currency: 'NZD', lines: [] }) as unknown as Opening;
  for (const date of ['2026-04-01', '2026-03-15']) {
    const unfitting = await saveOpening(server, mine, opening(date));
    assert.ok(typeof unfitting !== 'string', date);
    assert.equal(unfitting.refused[0].code, 'bank_first_date');
  }
  const fitting = await saveOpening(server, mine, opening('2026-03-31'));
  assert.ok(typeof fitting === 'string' || !('refused' in fitting), JSON.stringify(fitting));
  await connected('postgres', async (client) => {
    await assert.rejects(client.query('DELETE FROM bank_accounts'), /not allowed/);
    await assert.rejects(client.query('TRUNCATE bank_accounts'), /not allowed/);
    for (const change of ["first_date = '2026-01-01'", "label = 'x'", 'account_id = gen_random_uuid()']) {
      await assert.rejects(client.query(`UPDATE bank_accounts SET ${change} WHERE id = $1`, [id]), /only the mapping/);
    }
  });
});

test('lines start the day after the opening entry, and no opening entry is booked over them', async () => {
    const id = randomUUID();
  await inTenant(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
     VALUES ('${theirs}', '${id}', 'opening', 'acc:opening/1', '2026-03-31')`,
    theirs,
  );
  const [, waiting] = await command(
    'bank add --account 100 --label Cheque --first-date 2026-05-01',
    JSON.stringify(mapping),
    theirs,
  );
  assert.match(waiting, /bank lines start on 2026-04-01/);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'e' WHERE id = '${id}'`, theirs);
  assert.deepEqual(await command('bank add --account 100 --label Cheque', JSON.stringify(mapping), theirs), [
    exit.done,
    'the bank account is added: lines from 2026-04-01',
  ]);

  const reversal = randomUUID();
  await inTenant(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
     VALUES ('${theirs}', '${reversal}', 'reversal', 'acc:opening/1/void', '2026-03-31', '${id}')`,
    theirs,
  );
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'r' WHERE id = '${reversal}'`, theirs);
  await inTenant(
    `INSERT INTO accounts (tenant_id, id, code, name, type)
     VALUES ('${theirs}', gen_random_uuid(), '101', 'Card', 'liability')`,
    theirs,
  );
  const [code, said] = await command(
    'bank add --account 101 --label Card --first-date 2026-05-01',
    JSON.stringify(mapping),
    theirs,
  );
  assert.equal(code, exit.refusedInput);
  assert.match(said, /bank lines start on 2026-04-01/);
});
