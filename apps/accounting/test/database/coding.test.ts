import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { saveCoding } from '../../src/bank/coding.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { setTax } from '../../src/tax/settings.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, line, upload] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const who = { by: 'tester', now: new Date() };
const parts = [{ account: '400', amount: '-115.00', tax: 'standard_purchase', supplyInfo: 'held' }];
const given = { from: '2024-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3', balanceMonth: '3' };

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

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

const code = () => saveCoding(server, mine, line, parts, who);

async function saved() {
  const result = await code();
  assert.ok('id' in result, JSON.stringify(result));
  return result;
}

const settle = (id: string, state: 'booked' | 'refused') =>
  postingStore(server, mine).settle(id, state === 'booked' ? { state, entryId: id } : { state, refusal: 'PERIOD_LOCKED' });

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  const [bank, bankAccount] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  for (const [id, account, type, role] of [
    [bank, '100', 'asset', 'NULL'],
    [randomUUID(), '400', 'expense', 'NULL'],
    [randomUUID(), '820', 'liability', "'tax'"],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${id}', '${account}', 'x', '${type}', ${role})`);
  }
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${mine}', '${bankAccount}', '${bank}', 'x', 'NZD', '2024-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${mine}', '${upload}', '${bankAccount}', 'file', sha256('x'))`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bankAccount}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bankAccount}', 1, '2025-05-01', -11500, 'NZD', 'x')`);
  assert.equal(await setTax(server, mine, given, who), true);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a line the feed holds is not coded', async () => {
  const held = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, held)
    SELECT tenant_id, '${held}', bank_account_id, upload_id, true FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${held}', bank_account_id, 1, line_date, amount, currency, description
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const result = await saveCoding(server, mine, held, parts, who);
  assert.equal('refused' in result && result.refused[0].code, 'held');
});

test('a line has one live match, ended only by a refused posting or a booked reversal', async () => {
  const foreign = await saveCoding(server, theirs, line, parts, who);
  assert.equal('refused' in foreign && foreign.refused[0].code, 'no_line');

  const first = await Promise.all([code(), code()]);
  assert.deepEqual(first.map((result) => ('id' in result ? 'saved' : result.refused[0].code)).sort(), ['coded', 'saved']);
  const refusedOne = first.find((result) => 'id' in result) as { id: string; key: string };

  const early = await setTax(server, mine, { ...given, from: '2025-04-01', filingMonths: '1' }, who);
  assert.equal(typeof early !== 'boolean' && early.refused[0].code, 'tax_booked');
  await assert.rejects(inTenant('UPDATE bank_lines SET removed_at = now()'), /coded line/);
  await assert.rejects(inTenant('UPDATE bank_matches SET released_at = now()'), /a match ends only/);
  assert.deepEqual(await inTenant('SELECT FROM bank_matches', theirs), []);
  assert.deepEqual(await inTenant('SELECT FROM tax_dues', theirs), []);

  await settle(refusedOne.id, 'refused');
  const second = await saved();
  assert.equal(second.key, `acc:bank/${line}/2`);
  await settle(second.id, 'booked');

  const original = await planReversal(server, mine, second.key);
  assert.ok('kind' in original);
  const reversal = await saveReversal(server, mine, original);
  assert.equal(((await code()) as { refused: { code: string }[] }).refused[0].code, 'coded');
  await settle(reversal, 'booked');
  const due = (posting: string) =>
    inTenant(`SELECT concat_ws(' ', net, tax, gross, home_net, home_tax, home_gross) AS amounts FROM tax_dues
      WHERE posting_id = '${posting}'`);
  assert.deepEqual(await due(second.id), [{ amounts: '10000 1500 11500 10000 1500 11500' }]);
  assert.deepEqual(await due(reversal), [{ amounts: '-10000 -1500 -11500 -10000 -1500 -11500' }]);
  assert.equal((await saved()).key, `acc:bank/${line}/3`);

  await assert.rejects(inTenant('UPDATE tax_dues SET tax = 0'), /permission denied/);
});
