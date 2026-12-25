import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { saveCoding } from '../../src/bank/coding.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { markExternal, taxReturns } from '../../src/tax/filing.ts';
import { taxReturnPreview } from '../../src/tax/returns.ts';
import { setTax } from '../../src/tax/settings.ts';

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

const upload = randomUUID();
let bank = '';
const who = { by: 'tester', now: new Date('2025-05-01T00:00:00Z') };
const recorder = { ...who, by: { operator: 'tester' } };

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

async function coded(date: string, amounts: string[], tax = 'standard_purchase', supplyInfo = 'held') {
  const line = randomUUID();
  const sign = tax === 'standard_sale' ? '' : '-';
  const cents = amounts.reduce((sum, amount) => sum + BigInt(sign + amount.replace('.', '')), 0n);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '${date}', ${cents}, 'NZD', 'x')`);
  const parts = amounts.map((amount) => ({ account: '400', amount: sign + amount, tax, ...(sign ? { supplyInfo } : {}) }));
  const saved = await saveCoding(server, mine, line, parts, recorder);
  assert.ok('id' in saved, JSON.stringify(saved));
  return saved.id;
}

const book = (id: string) => postingStore(server, mine).settle(id, { state: 'booked', entryId: id });

async function previewed(periodEnd: string, late?: { periodEnd: string; include: boolean }[]) {
  const preview = await taxReturnPreview(server, mine, { periodEnd, late }, who.now);
  assert.ok('boxes' in preview, JSON.stringify(preview));
  return preview;
}

const code = (result: object) => ('refused' in result ? (result as { refused: { code: string }[] }).refused[0].code : 'done');

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  const bankAccount = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${mine}', '1900-01-01', 3)`);
  for (const [id, account, type] of [
    [bankAccount, '100', 'asset'],
    [randomUUID(), '400', 'expense'],
    [randomUUID(), '820', 'liability'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
      VALUES ('${mine}', '${id}', '${account}', 'x', '${type}')`);
  }
  bank = randomUUID();
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${mine}', '${bank}', '${bankAccount}', 'x', 'NZD', '2024-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${mine}', '${upload}', '${bank}', 'file', sha256('x'))`);
  const given = { from: '2024-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' };
  assert.equal(await setTax(server, mine, given, who), true);
  await inTenant(`INSERT INTO books VALUES ('${theirs}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, theirs);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${theirs}', '1900-01-01', 3)`, theirs);
  assert.equal(await setTax(server, theirs, given, who), true);
  await inTenant("UPDATE accounts SET role = 'tax' WHERE code = '820'");
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a period filed elsewhere is recorded once, in order, and what is booked into it later is late', async () => {
  const early = await coded('2024-05-01', ['115.00']);
  const mark = (end: string, tenant = mine) => markExternal(server, tenant, end, recorder);

  assert.equal(code(await mark('2024-09-29')), 'period');
  assert.equal(code(await mark('2025-03-31')), 'earlier_period');
  assert.equal(code(await mark('2024-09-30')), 'unsettled');
  await book(early);
  const both = await Promise.all([mark('2024-09-30'), mark('2024-09-30')]);
  assert.deepEqual(both.map(code).sort(), ['done', 'filed']);
  assert.equal(both.map((result) => ('taken' in result ? result.taken : 0)).sort()[1], 1);
  assert.equal(code(await taxReturnPreview(server, mine, { periodEnd: '2024-09-30' }, who.now)), 'filed');

  const unregistered = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${unregistered}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, unregistered);
  assert.equal(code(await taxReturns(server, unregistered)), 'not-registered');

  const listed = await taxReturns(server, mine);
  assert.ok('returns' in listed);
  assert.deepEqual(listed.returns.map(({ state, period }) => `${state} ${period.end}`), ['external 2024-09-30']);
  assert.equal(listed.next?.end, '2025-03-31');
  const none = await taxReturns(server, theirs);
  assert.ok('returns' in none);
  assert.equal(none.returns.filter((each) => listed.returns.some(({ id }) => id === each.id)).length, 0);
  const other = await mark('2024-09-30', theirs);
  assert.equal('taken' in other ? other.taken : code(other), 0);
  assert.deepEqual(await inTenant('SELECT FROM return_items', theirs), []);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_filed'")).length, 1);
  const changed = await setTax(server, mine, { from: '2024-09-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' }, who);
  assert.equal(code(changed as object), 'tax_booked');
  await assert.rejects(inTenant('DELETE FROM tax_returns'), /permission denied/);
  await assert.rejects(inTenant('DELETE FROM return_items'), /permission denied/);

  await book(await coded('2024-06-01', ['23.00'], 'standard_sale'));
  const included = await previewed('2025-03-31', [{ periodEnd: '2024-09-30', include: true }]);
  assert.deepEqual(included.late.map(({ period, items }) => [period.end, items.length]), [['2024-09-30', 1]]);
  assert.equal(included.boxes['5'].amount, '2300');
  const left = await previewed('2025-03-31', [{ periodEnd: '2024-09-30', include: false }]);
  assert.equal(left.boxes['5'].amount, '0');
  assert.equal(left.unfiled.count, 0);

  await book(await coded('2024-06-02', ['11.50']));
  const late = async (end: string) => (await previewed(end)).late.flatMap(({ items }) => items.map(({ tax }) => tax.amount));
  await book(await coded('2024-10-01', ['34.50'], 'standard_purchase', 'not_held'));
  assert.deepEqual(await late('2025-03-31'), ['300', '150']);
  assert.equal(code(await mark('2025-03-31')), 'done');
  const next = await previewed('2025-09-30');
  assert.deepEqual(await late('2025-09-30'), ['300']);
  assert.deepEqual(next.unclaimed.map(({ tax }) => tax.amount), ['450']);
});
