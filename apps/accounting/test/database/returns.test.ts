import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { saveCoding } from '../../src/bank/coding.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { recordSupplyInfo } from '../../src/documents/supply-info.ts';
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

async function coded(date: string, amounts: string[], tax = 'standard_purchase') {
  const line = randomUUID();
  const sign = tax === 'standard_sale' ? '' : '-';
  const cents = amounts.reduce((sum, amount) => sum + BigInt(sign + amount.replace('.', '')), 0n);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '${date}', ${cents}, 'NZD', 'x')`);
  const parts = amounts.map((amount) => ({ account: '400', amount: sign + amount, tax, ...(sign ? { supplyInfo: 'held' } : {}) }));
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
});

async function paidBill(number: string, paidOn: string, supplyInfo = 'not_held') {
  const [bill, line] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${bill}', 'bill', '${number}', 'x', '2024-05-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${bill}', 1, id, 10000, 1500, 11500 FROM accounts WHERE code = '400'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code, supply_info,
      currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${bill}', id, 1, 'purchase', 'standard_purchase', '${supplyInfo}',
      'NZD', 10000, 1500, 11500, 10000, 1500, 11500 FROM tax_registrations`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '${paidOn}', -11500, 'NZD', 'x')`);
  const saved = await saveCoding(server, mine, line, [{ document: bill, amount: '-115.00' }], recorder);
  assert.ok('id' in saved, JSON.stringify(saved));
  await book(saved.id);
  return bill;
}

test('a bill paid before its tax invoice was held is claimed from the day it was held', async () => {
  for (const [account, role] of [['610', 'payable'], ['830', 'tax_pending']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', 'liability', '${role}')`);
  }
  const [heldLater, heldBefore] = [await paidBill('1', '2024-08-01'), await paidBill('2', '2024-08-02')];
  const numbers = (items: { document: { number: string } | null }[]) => items.flatMap(({ document }) => document?.number ?? []);
  assert.deepEqual(numbers((await previewed('2025-03-31')).unclaimed), ['1', '2']);

  const record = (document: string, heldOn: string, tenant = mine) =>
    recordSupplyInfo(server, tenant, { document, heldOn, by: recorder.by, now: who.now });
  assert.equal(await record(heldLater, '2024-11-01', theirs), undefined);
  assert.equal(code((await record(heldLater, '2025-05-02'))!), 'bad_date');
  assert.equal(code((await record(heldLater, '2024-11-01'))!), 'done');
  assert.equal(code((await record(heldLater, '2024-11-01'))!), 'done');
  assert.equal(code((await record(heldLater, '2024-11-02'))!), 'held_already');
  assert.equal(code((await record(heldBefore, '2024-07-01'))!), 'done');

  const preview = await previewed('2025-03-31');
  assert.deepEqual(numbers(preview.unclaimed), []);
  assert.deepEqual(preview.lines.filter(({ document }) => document).map(({ date }) => date), ['2024-11-01']);
  const late = preview.late.flatMap(({ items }) => items).filter(({ document }) => document);
  assert.deepEqual(late.map(({ date, document }) => [date, document!.number]), [['2024-08-02', '2']]);
  assert.equal(code((await record(await paidBill('3', '2025-01-10', 'held'), '2025-01-10'))!), 'held_already');

  const [invoice, untaxed] = [randomUUID(), randomUUID()];
  for (const [id, kind] of [[invoice, 'invoice'], [untaxed, 'bill']]) {
    await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${mine}', '${id}', '${kind}', 'other', 'x', '2024-05-01', 'NZD')`);
  }
  assert.equal(await record(invoice, '2025-01-10'), undefined);
  assert.equal(code((await record(untaxed, '2025-01-10'))!), 'held_already');

  const unheld = await paidBill('4', '2025-02-01');
  const marked = await markExternal(server, mine, '2025-03-31', recorder);
  assert.ok('taken' in marked, JSON.stringify(marked));
  assert.equal(code((await record(unheld, '2025-05-01'))!), 'done');
  const next = await previewed('2025-09-30');
  assert.deepEqual(next.lines.filter(({ document }) => document).map(({ document }) => document!.number), ['4']);
  assert.deepEqual(next.late.flatMap(({ items }) => items.map(({ tax }) => tax.amount)), ['300']);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'supply_info_recorded'")).length, 3);
  assert.deepEqual(await inTenant('SELECT FROM supply_information', theirs), []);
  await assert.rejects(inTenant('DELETE FROM supply_information'), /permission denied/);
});
