import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addCredit } from '../../src/documents/credits.ts';
import { listItems, removeItem } from '../../src/documents/open-items.ts';
import { documentDetail, documentList } from '../../src/documents/pages.ts';
import { openOn } from '../../src/reports/owed.ts';
import { pendingUpTo } from '../../src/tax/account-check.ts';
import { setTax } from '../../src/tax/settings.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const invoice = randomUUID();
const context = { by: { operator: 'test' }, now: new Date('2026-07-20T00:00:00Z') };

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

const inTenant = (text: string) => server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  const sales = randomUUID();
  for (const [id, code, type, role] of [
    [randomUUID(), '610', 'asset', 'receivable'],
    [sales, '200', 'income', 'sales'],
    [randomUUID(), '830', 'liability', 'tax_pending'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${tenant}', '${id}', '${code}', 'x', '${type}', '${role}')`);
  }
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${invoice}', 'invoice', 'INV-1', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    VALUES ('${tenant}', '${invoice}', 1, '${sales}', 100000, 15000, 115000)`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
  const given = { from: '2025-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, { by: 'test', now: context.now }), true);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${invoice}', id, 1, 'sale', 'standard_sale', 'unknown', 'NZD',
      100000, 15000, 115000, 100000, 15000, 115000 FROM tax_registrations`);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const note = { id: randomUUID(), number: 'CN-1', date: '2026-07-10', reason: 'Returned', lines: [{ line: 1, gross: '23000' }] };
const add = (change: Partial<typeof note> = {}) => addCredit(server, tenant, invoice, { ...note, ...change }, context);
const open = async (date: string) =>
  server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, date])).rows.map(({ total, paid }) => [total, paid]));

test('a credit note is booked once, and what is owed is less by it from its date', async () => {
  assert.equal(await add(), 'saved');
  assert.equal(await add(), 'unchanged');
  const changed = await add({ reason: 'Other' });
  assert.ok(typeof changed === 'object' && changed.refused[0].code === 'credit_exists');
  const other = await add({ lines: [{ line: 1, gross: '20000' }] });
  assert.ok(typeof other === 'object' && other.refused[0].code === 'credit_exists');
  const again = await add({ id: randomUUID() });
  assert.ok(typeof again === 'object' && again.refused[0].code === 'credit_number');

  const bill = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${bill}', 'bill', 'B-1', 'Example Supplies', '2026-07-01', 'NZD')`);
  assert.equal(await addCredit(server, tenant, bill, { ...note, id: randomUUID(), number: 'CN-B' }, context), undefined);

  const posted = await inTenant(`SELECT a.code, l.side, l.amount::int FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.kind = 'credit' ORDER BY l.position`);
  assert.deepEqual(posted.map(({ code, side, amount }) => `${side} ${code} ${amount}`), ['debit 200 20000', 'debit 830 3000', 'credit 610 23000']);

  const pending = async (date = '2026-07-20') =>
    server.withTenant(tenant, async (client) => (await client.query(pendingUpTo, [tenant, date])).rows[0].pending);
  assert.equal(await pending(), '15000');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = '1' WHERE kind = 'credit'`);
  assert.equal(await pending(), '12000');
  assert.equal(await pending('2026-07-09'), '15000');

  assert.deepEqual(await open('2026-07-09'), [['115000', '0']]);
  assert.deepEqual(await open('2026-07-10'), [['92000', '0']]);
  const [row] = (await documentList(server, tenant, 'invoice')).documents;
  assert.deepEqual([row!.total.amount, row!.credited.amount, row!.owing.amount], ['115000', '23000', '92000']);
  const detail = (await documentDetail(server, tenant, 'invoice', invoice, () => true))!;
  assert.deepEqual(detail.credits.map(({ number, amount, tax, booked }) => [number, amount.amount, tax.amount, booked]), [['CN-1', '23000', '3000', 'booked']]);
  assert.deepEqual((await listItems(server, tenant)).map(({ gross }) => gross), ['92000']);
  assert.equal((await removeItem(server, tenant, invoice, { by: 'test', now: context.now }))?.refused[0].code, 'item_credited');

  assert.equal(await add({ id: randomUUID(), number: 'CN-2', lines: [{ line: 1, gross: '92000' }] }), 'saved');
  assert.deepEqual(await open('2026-07-10'), []);
});
