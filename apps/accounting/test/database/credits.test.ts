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
  assert.deepEqual(detail.history.filter(({ what }) => what === 'credited').map(({ name, amount }) => [name, amount!.amount]), [['CN-1', '23000']]);
  assert.deepEqual((await listItems(server, tenant)).map(({ gross, credited }) => [gross, credited]), [['115000', '23000']]);
  assert.equal((await removeItem(server, tenant, invoice, { by: 'test', now: context.now }))?.refused[0].code, 'item_credited');

  assert.equal(await add({ id: randomUUID(), number: 'CN-2', lines: [{ line: 1, gross: '92000' }] }), 'saved');
  assert.deepEqual(await open('2026-07-10'), []);
  const settled = () => inTenant(`SELECT settled_on::text AS day FROM documents WHERE id = '${invoice}'`);
  assert.deepEqual(await settled(), [{ day: '2026-07-10' }]);
  await inTenant(`UPDATE postings SET state = 'refused' WHERE kind = 'credit' AND state = 'pending'`);
  assert.deepEqual(await settled(), [{ day: null }]);
  assert.deepEqual(await open('2026-07-10'), [['92000', '0']]);

  const [paid, undone] = [randomUUID(), randomUUID()];
  for (const [id, kind, reverses] of [[paid, 'payment', null], [undone, 'reversal', paid]]) {
    await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      VALUES ('${tenant}', '${id}', '${kind}', 'acc:test/${id}', '2026-07-12', ${reverses ? `'${reverses}'` : 'NULL'})`);
  }
  await inTenant(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'p-1', '${invoice}', '${paid}', '2026-07-12', 92000)`);
  const rest = () => add({ id: randomUUID(), number: 'CN-3', lines: [{ line: 1, gross: '92000' }] });
  const refused = await rest();
  assert.ok(typeof refused === 'object' && refused.refused[0].code === 'credit_amount');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE id IN ('${paid}', '${undone}')`);
  assert.equal(await rest(), 'saved');
});

test('an open item whose only credit note was not booked can be removed', async () => {
  const item = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${item}', 'invoice', 'INV-2', 'Example Ltd', '2026-07-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${item}', 1, account_id, net, tax, gross FROM document_lines WHERE document_id = '${invoice}'`);
  const lost = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${lost}', 'payment', 'acc:test/${lost}', '2026-07-12')`);
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${lost}'`);
  await inTenant(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${tenant}', 'card', 'p-2', '${item}', '${lost}', '2026-07-12', 115000)`);
  assert.equal(await addCredit(server, tenant, item, { ...note, id: randomUUID(), number: 'CN-4' }, context), 'saved');
  const remove = () => removeItem(server, tenant, item, { by: 'test', now: context.now });
  assert.equal((await remove())?.refused[0].code, 'item_credited');
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE kind = 'credit' AND state = 'pending'`);
  const again = async (number: string) => {
    const answer = await addCredit(server, tenant, item, { ...note, id: randomUUID(), number, lines: [{ line: 1, gross: '115000' }] }, context);
    return typeof answer === 'object' ? answer.refused[0].code : answer;
  };
  assert.deepEqual([await again('CN-4'), await again('CN-5')], ['credit_number', 'credit_amount']);
  assert.equal((await remove())?.refused, undefined);
});
