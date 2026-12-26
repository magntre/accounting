import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { saveOpening, type Opening } from '../../src/books/opening-balances.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { importedYear } from '../../src/reports/imported.ts';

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
    input: async () => Buffer.from(file),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const [words, mapping] = line.split(' --mapping ');
  const given = mapping ? ['--mapping', mapping] : [];
  const code = await run([...words.split(' '), ...given, '--tenant', tenant], {}, output, host);
  return [code, lines.join('\n')];
}

const rows = async (table: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(`SELECT * FROM ${table}`)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs]) {
    await server.withTenant(tenant, async (client) => {
      await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
      await client.query(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
      await client.query(
        `INSERT INTO accounts (tenant_id, id, code, name, type, ledger_account_id)
         VALUES ('${tenant}', '${randomUUID()}', '100', 'Bank', 'asset', 'a'), ('${tenant}', '${sales}', '400', 'Sales', 'income', NULL)`,
      );
    });
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const sales = randomUUID();
const tbFile = 'Ledger name,Money in,Money out\nOld bank,600.00,\nOld sales,,600.00\n';
const tbMapping = (sales: string) =>
  JSON.stringify({ account: 'Ledger name', debit: 'Money in', credit: 'Money out', accounts: { 'Old bank': '100', 'Old sales': sales } });
const tb = (sales = '400', rest = '') => `history import --kind tb --year-end 2025-03-31${rest} --mapping ${tbMapping(sales)}`;

test('a dry run stores nothing, and an unmapped account stops the commit', async () => {
  const [code, said] = await command(tb('999'), tbFile);
  assert.equal(code, exit.refusedInput);
  assert.match(said, /year 2024-04-01 to 2025-03-31/);
  assert.match(said, /no account of the chart for Old sales/);
  assert.match((await command(tb('999', ' --commit'), tbFile))[1], /no account of the chart for Old sales/);
  const uneven = tbFile.replace(',600.00\n', ',599.99\n');
  assert.match((await command(tb('400', ' --commit'), uneven))[1], /differ by 0\.01: nothing is stored/);
  assert.equal((await command(tb(), tbFile))[0], exit.done);
  assert.deepEqual(await rows('history_imports'), []);
});

test('an import keeps the file and its balances, and is withdrawn before the year is loaded again', async () => {
  const [code, said] = await command(tb('400', ' --commit'), tbFile);
  assert.equal(code, exit.done, said);
  const id = /imported as (\S+)/.exec(said)![1];
  const [file] = await rows('history_files');
  assert.deepEqual(file.bytes, Buffer.from(tbFile));
  assert.equal(file.sha256, createHash('sha256').update(tbFile).digest('hex'));
  const stored = await server.withTenant(mine, async (client) =>
    client.query('SELECT code, debit, credit FROM history_balances b JOIN accounts a ON a.id = b.account_id ORDER BY code'),
  );
  assert.deepEqual(stored.rows.map(Object.values), [['100', '60000', '0'], ['400', '0', '60000']]);
  const year = await importedYear(server, mine, '2025-03-31');
  assert.deepEqual([year?.startsOn, Object.fromEntries(year!.net)], ['2024-04-01', { 'a NZD': 60000n, [`${sales} NZD`]: -60000n }]);
  assert.equal(await importedYear(server, theirs, '2025-03-31'), undefined);
  assert.match((await command(tb('400', ' --commit'), tbFile))[1], /already imported as /);
  assert.deepEqual(await command(`history withdraw --import ${id} --reason wrong`, '', theirs), [
    exit.refusedInput,
    'there is no live import with this id',
  ]);
  const long = await command(`history withdraw --import ${id} --reason ${'a'.repeat(201)}`);
  assert.deepEqual(long, [exit.refusedInput, 'a reason is 1 to 200 characters']);
  assert.equal((await command(`history withdraw --import ${id} --reason wrong`))[0], exit.done);
  assert.equal(await importedYear(server, mine, '2025-03-31'), undefined);
  assert.deepEqual(await command(`history withdraw --import ${id} --reason again`), [exit.refusedInput, 'there is no live import with this id']);
  const events = (await rows('events')).map(({ action, subject }) => [action, subject]);
  assert.deepEqual(events.sort(), [['history_imported', id], ['history_withdrawn', id]]);
  assert.equal((await command(tb('400', ' --commit'), tbFile))[0], exit.done);
  const listed = (await command('history list'))[1];
  assert.equal(listed.split('\n').length, 2);
  assert.match(listed, /tb 2024-04-01 to 2025-03-31 2 rows by operator withdrawn/);
  assert.match(listed, /tb 2024-04-01 to 2025-03-31 2 rows by operator$/m);
  const opening = { date: '2025-03-30', currency: 'NZD', lines: [] } as unknown as Opening;
  assert.match(JSON.stringify(await saveOpening(server, mine, opening, { operator: 'test' })), /imported up to 2025-03-31/);
  assert.equal(typeof (await saveOpening(server, mine, { ...opening, date: '2025-03-31' }, { operator: 'test' })), 'string');
});

test('ledger lines are stored for their tenant only and are never changed', async () => {
  const mapping = JSON.stringify({
    account: 'Ledger name',
    amount: 'Value',
    date: { column: 'On', format: 'YYYY-MM-DD' },
    description: ['What'],
    accounts: { 'Old bank': '100' },
  });
  const file = `On,Ledger name,What,Value\n${'2024-05-01,Old bank,opening,5.00\n'.repeat(5001)}2024-05-01,Old bank,closing,-25005.00\n`;
  const [code, said] = await command(`history import --kind gl --year-end 2025-03-31 --commit --mapping ${mapping}`, file);
  assert.equal(code, exit.done, said);
  const lines = await rows('history_lines');
  assert.equal(lines.length, 5002);
  assert.deepEqual(lines.map(({ row }) => row).sort((a, b) => a - b).slice(-2), [5002, 5003]);
  const first = await server.withTenant(mine, async (client) =>
    client.query(
      `SELECT code, line_date::text, description, reference, debit, credit
       FROM history_lines l JOIN accounts a ON a.id = l.account_id WHERE row = 2`,
    ),
  );
  assert.deepEqual(first.rows.map(Object.values), [['100', '2024-05-01', 'opening', '', '500', '0']]);
  for (const table of ['history_imports', 'history_files', 'history_balances', 'history_lines']) {
    assert.deepEqual(await rows(table, theirs), [], table);
  }
  for (const change of [
    'UPDATE history_lines SET debit = 1',
    'DELETE FROM history_files',
    'UPDATE history_imports SET rows_kept = 0',
  ]) {
    await assert.rejects(server.withTenant(mine, (client) => client.query(change)), /permission denied/, change);
  }
  await connected('accounting_migrator', async (client) => {
    await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [mine]);
    for (const [change, message] of [
      ['UPDATE history_lines SET debit = 1', /history_lines/],
      ['DELETE FROM history_files', /history_files/],
      ['UPDATE history_files SET sha256 = sha256', /history_files/],
      ['UPDATE history_balances SET debit = 1', /history_balances/],
      ['DELETE FROM history_balances', /history_balances/],
      ['DELETE FROM history_lines', /history_lines/],
      ['TRUNCATE history_files', /history_files/],
      ['TRUNCATE history_balances', /history_balances/],
      ['TRUNCATE history_lines', /history_lines/],
      ['TRUNCATE history_imports CASCADE', /history_/],
      ['DELETE FROM history_imports', /history_imports/],
      ['UPDATE history_imports SET rows_kept = 0 WHERE withdrawn_at IS NULL', /only withdrawn, once/],
      [`UPDATE history_imports SET withdrawn_reason = 'other' WHERE withdrawn_at IS NOT NULL`, /only withdrawn, once/],
    ] as const) {
      await assert.rejects(client.query(change), message, change);
    }
  });
});

test('a year that ends after the opening balances is refused, until they are reversed', async () => {
  const opening = randomUUID();
  const posted = (id: string, kind: string, date: string, reverses: string | null, booked = true) =>
    server.withTenant(theirs, async (client) => {
      await client.query(
        `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
         VALUES ($1, $2, $3, gen_random_uuid()::text || ':test', $4, $5)`,
        [theirs, id, kind, date, reverses],
      );
      if (booked) await client.query(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id = $1`, [id]);
    });
  await posted(randomUUID(), 'bank', '2025-03-31', null, false);
  assert.match((await command(tb(), tbFile, theirs))[1], /the books hold entries from 2025-03-31/);
  await server.withTenant(theirs, (client) => client.query(`UPDATE postings SET state = 'refused' WHERE kind = 'bank'`));
  const onTheDay = `history import --kind tb --year-end 2024-03-31 --mapping ${tbMapping('400')}`;
  await posted(opening, 'opening', '2024-03-31', null, false);
  assert.equal((await command(onTheDay, tbFile, theirs))[0], exit.done);
  assert.match((await command(tb(), tbFile, theirs))[1], /the books hold everything after 2024-03-31/);
  await posted(randomUUID(), 'reversal', '2024-03-31', opening);
  assert.equal((await command(tb(), tbFile, theirs))[0], exit.done);
  for (const { id, withdrawn_at } of await rows('history_imports', theirs)) {
    if (!withdrawn_at) await command(`history withdraw --import ${id} --reason redone`, '', theirs);
  }
  const later = randomUUID();
  await posted(later, 'bank', '2025-02-10', null);
  await posted(randomUUID(), 'reversal', '2025-04-05', later);
  assert.match((await command(tb(), tbFile, theirs))[1], /the books hold entries from 2025-02-10/);
  const early = { date: '2000-01-01', currency: 'NZD', lines: [] } as unknown as Opening;
  assert.equal(typeof (await saveOpening(server, theirs, early, { operator: 'test' })), 'string');
});

test('an opening saved while the rows are being stored abandons the import', async () => {
  await connected('accounting_server', async (client) => {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [mine]);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [mine]);
    const file = tbFile.replaceAll('600.00', '1.00');
    const importing = command(`history import --kind tb --year-end 2023-03-31 --commit --mapping ${tbMapping('400')}`, file);
    const waits = `SELECT FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    for (let tries = 0; !(await client.query(waits)).rowCount; tries += 1) {
      assert.ok(tries < 500, 'the import never waited for the lock');
      await new Promise((done) => setTimeout(done, 10));
    }
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', 'made-up', '2022-04-01')`,
      [mine, randomUUID()],
    );
    await client.query('COMMIT');
    assert.deepEqual(await importing, [exit.refusedInput, 'the books hold everything after 2022-04-01']);
  });
  assert.deepEqual((await rows('history_imports')).filter(({ ends_on }) => ends_on.getFullYear() === 2023), []);
});
