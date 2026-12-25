import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { saveOpening, type Opening } from '../../src/books/opening-balances.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Refused } from '../../src/refusal.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { payRoles, setPayAccount } from '../../src/pay-runs/accounts.ts';
import { readPayRun, type PayRun, type PayRunRequest } from '../../src/pay-runs/run.ts';
import { takePayRun } from '../../src/pay-runs/take.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, other] = [randomUUID(), randomUUID(), randomUUID()];
const who = { by: { operator: 'test' }, now: new Date('2026-07-20T00:00:00Z') };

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

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs, other]) {
    await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, tenant);
    for (const [code, type] of [
      ['477', 'expense'],
      ['478', 'expense'],
      ['814', 'liability'],
    ]) {
      await inTenant(
        `INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${randomUUID()}', '${code}', 'x', '${type}')`,
        tenant,
      );
    }
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

function take(id: string, change: Partial<PayRunRequest> = {}, tenant = mine) {
  const run = readPayRun({
    id,
    pay_date: '2026-07-15',
    currency: 'NZD',
    lines: [
      { role: 'ROLE_WAGES', amount: '100000' },
      { role: 'ROLE_NET_PAY_PAYABLE', amount: '100000', due_date: '2026-07-15' },
    ],
    ...change,
  }) as PayRun;
  return takePayRun(server, tenant, 'payroll', run);
}

const queued = () =>
  inTenant(`SELECT p.external_id AS key, p.posting_date::text AS date, a.code, l.side, l.amount::int
    FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.kind = 'pay_run' ORDER BY p.external_id, l.position`);

test('a run is held until each of its roles has an account, then queued once when it is sent again', async () => {
  const held = { state: 'HELD', reason: 'UNMAPPED_ROLE' };
  assert.deepEqual(await take('run-1'), held);
  await setPayAccount(server, mine, { role: 'wages', code: '478' }, who);
  await setPayAccount(server, mine, { role: 'wages', code: '477' }, who);
  assert.deepEqual(await take('run-1'), held);
  await setPayAccount(server, mine, { role: 'net_pay_payable', code: '814' }, who);
  assert.deepEqual(await queued(), []);

  assert.deepEqual(await take('run-1'), { state: 'SAVED', reason: '' });
  assert.deepEqual(await take('run-1'), { state: 'SAVED', reason: '' });
  const line = { key: 'acc:pay-run/run-1', date: '2026-07-15', amount: 100000 };
  assert.deepEqual(await queued(), [
    { ...line, code: '477', side: 'debit' },
    { ...line, code: '814', side: 'credit' },
  ]);

  const [{ id }] = await inTenant("SELECT id FROM postings WHERE kind = 'pay_run'");
  await postingStore(server, mine).settle(id, { state: 'booked', entryId: id });
  assert.deepEqual(await take('run-1'), { state: 'BOOKED', reason: '', bookedDate: '2026-07-15' });

  const opening = { date: '2026-07-15', currency: 'NZD', lines: [] } as unknown as Opening;
  assert.equal(((await saveOpening(server, mine, opening, who.by)) as Refused).refused[0]!.code, 'pay_run_date');
});

test('an id keeps its content within its tenant', async () => {
  const held = { state: 'HELD', reason: 'UNMAPPED_ROLE' };
  const changed = {
    lines: [
      { role: 'ROLE_WAGES', amount: '100001' },
      { role: 'ROLE_NET_PAY_PAYABLE', amount: '100001' },
    ],
  };
  assert.deepEqual(await take('kept', {}, theirs), held);
  assert.deepEqual(await take('kept', changed, theirs), { refusal: 'ID_IN_USE' });
  assert.deepEqual(await take('kept', changed, other), held);
  assert.deepEqual(await take('kept', {}, theirs), held);
});

test('a run is saved only for books that can take it, and is not changed afterwards', async () => {
  await take('early', {}, other);
  assert.deepEqual(await take('run-2', {}, randomUUID()), { refusal: 'NO_BOOKS' });
  assert.deepEqual(await take('run-2', { currency: 'AUD' }, other), { refusal: 'CURRENCY_MISMATCH' });
  await inTenant(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
     VALUES ('${other}', '${randomUUID()}', 'opening', 'acc:opening/1', '2026-07-15')`,
    other,
  );
  assert.deepEqual(await take('run-2', {}, other), { refusal: 'BEFORE_OPENING' });
  assert.deepEqual(await take('early', {}, other), { state: 'HELD', reason: 'BEFORE_OPENING' });
  assert.deepEqual(await take('early', { lines: [], replaces: 'x' }, other), { refusal: 'ID_IN_USE' });
  assert.deepEqual(await inTenant("SELECT id FROM pay_runs WHERE id IN ('early', 'run-2')", other), [{ id: 'early' }]);
  await assert.rejects(inTenant('UPDATE pay_runs SET pay_date = now()', other), /permission denied/);
});

test('every role of the contract is saved', async () => {
  const lines = payRoles.map((role) => ({
    role: `ROLE_${role.toUpperCase()}`,
    amount: role === 'wages' ? '600' : '100',
  }));
  assert.deepEqual(await take('all-roles', { lines }, theirs), { state: 'HELD', reason: 'UNMAPPED_ROLE' });
  const saved = await inTenant("SELECT role FROM pay_run_lines WHERE run_id = 'all-roles'", theirs);
  assert.deepEqual(saved.map(({ role }) => role).sort(), [...payRoles].sort());
});
