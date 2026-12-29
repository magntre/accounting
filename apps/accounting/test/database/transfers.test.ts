import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { codingChoices } from '../../src/bank/choices.ts';
import { saveCoding } from '../../src/bank/coding.ts';
import type { Part } from '../../src/bank/parts.ts';
import { shownPlan, submitUndo } from '../../src/bank/submit-coding.ts';
import { waitingTransfers } from '../../src/bank/transfers.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { bankReconciliation } from '../../src/reports/reconciliation.ts';
import type { Reads } from '../../src/reports/trial-balance.ts';
import { postingStore } from '../../src/outbox/store.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const mine = randomUUID();
const who = { by: { operator: 'tester' }, now: new Date('2025-06-01T00:00:00Z'), maxAgeDays: 4 };
const [everyday, card] = [randomUUID(), randomUUID()];
const uploads = new Map<string, string>([[everyday, randomUUID()], [card, randomUUID()]]);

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

const inTenant = (text: string) => server.withTenant(mine, async (client) => (await client.query(text)).rows);

async function arrived(account: string, date: string, cents: number) {
  const line = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${account}', '${uploads.get(account)}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
    description) VALUES ('${mine}', '${line}', '${account}', 1, '${date}', ${cents}, 'NZD', 'x')`);
  return line;
}

async function coded(line: string, part: Part) {
  const saved = await saveCoding(server, mine, line, [part], who);
  assert.ok('id' in saved, JSON.stringify(saved));
  return saved.id;
}

const suggested = async (line: string) => {
  const found = await codingChoices(server, mine, line);
  assert.ok(found && !('refused' in found));
  return found.transfers!;
};

const answers = async () =>
  (await inTenant('SELECT posting_id, answers_posting_id FROM bank_transfers ORDER BY posting_id')).filter(
    (row) => row.answers_posting_id !== null,
  );

const oneSided = () => waitingTransfers(server, mine, who.now);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${mine}', '1900-01-01', 3)`);
  const [everydayAccount, cardAccount] = [randomUUID(), randomUUID()];
  for (const [id, code, type, role] of [
    [everydayAccount, '100', 'asset', 'NULL'],
    [cardAccount, '120', 'liability', 'NULL'],
    [randomUUID(), '400', 'expense', 'NULL'],
    [randomUUID(), '850', 'asset', "'transfers'"],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${id}', '${code}', 'x', '${type}', ${role})`);
  }
  for (const [id, account] of [[everyday, everydayAccount], [card, cardAccount]]) {
    await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
      VALUES ('${mine}', '${id}', '${account}', 'x', 'NZD', '2024-04-01', '{}')`);
    await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
      VALUES ('${mine}', '${uploads.get(id!)}', '${id}', 'file', sha256('x'))`);
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('two sides of a transfer are linked, a refused one leaves the other waiting, and the list says what is missing', async () => {
  const out = await arrived(everyday, '2025-05-01', -5000);
  const first = await coded(out, { account: '120', amount: '-50.00' });
  assert.deepEqual((await oneSided()).map(({ amount, from, to, other, missing }) => [amount, from.code, to.code, other.code, missing]), [
    [{ amount: '5000', currency: 'NZD' }, '100', '120', '120', { kind: 'not_taken_in' }],
  ]);
  const later = await arrived(card, '2025-05-20', 1);
  assert.equal((await oneSided())[0]!.missing.kind, 'not_found');
  await inTenant(`UPDATE bank_lines SET removed_at = now() WHERE id = '${later}'`);
  assert.deepEqual((await oneSided())[0]!.missing, { kind: 'not_taken_in' });

  const into = await arrived(card, '2025-05-03', 5000);
  assert.deepEqual((await oneSided())[0]!.missing, { kind: 'uncoded', line: into, date: '2025-05-03' });
  assert.deepEqual((await suggested(into)).waiting, [{ line: out, account: '100', date: '2025-05-01' }]);

  const shown = await shownPlan(server, { tenant: mine, line: into, parts: [{ account: '100', amount: '50.00' }], maxAgeDays: who.maxAgeDays });
  assert.ok(!('refused' in shown), JSON.stringify(shown));
  assert.equal(shown.transfer?.otherSide, '2025-05-01');
  assert.equal(shown.transfer?.code, '100');
  const second = await coded(into, { account: '100', amount: '50.00' });
  assert.deepEqual(await answers(), [{ posting_id: second, answers_posting_id: first }]);
  assert.deepEqual(await oneSided(), []);

  const store = postingStore(server, mine);
  await store.settle(second, { state: 'booked', entryId: 'second' });
  const [{ key }] = await inTenant(`SELECT external_id AS key FROM postings WHERE id = '${second}'`);
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Ari')`);
  await submitUndo(server, { tenant: mine, user, line: into, key });
  const [{ id: reversal }] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${second}'`);
  await store.settle(reversal, { state: 'booked', entryId: 'reversal' });
  assert.equal((await oneSided()).length, 1);
  const chosen = async () => {
    const found = await codingChoices(server, mine, into);
    assert.ok(found && !('refused' in found));
    return found.earlier;
  };
  assert.deepEqual((await chosen())?.parts, [{ transfer: '100', name: 'x', amount: '5000', other: out }]);
  const again = await coded(into, { account: '100', amount: '50.00' });
  assert.deepEqual(await oneSided(), []);

  await store.settle(again, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.equal((await oneSided()).length, 1);
  await coded(into, { account: '400', amount: '50.00' });
  assert.equal((await oneSided())[0]!.missing.kind, 'coded');
  assert.equal(await chosen(), undefined);
});

test('of several waiting sides one is named, and a line coded to an expense is pointed out', async () => {
  const [one, two] = [await arrived(everyday, '2025-04-10', -700), await arrived(everyday, '2025-04-11', -700)];
  await coded(one, { account: '120', amount: '-7.00' });
  await coded(two, { account: '120', amount: '-7.00' });
  const into = await arrived(card, '2025-04-12', 700);
  const asked = await saveCoding(server, mine, into, [{ account: '100', amount: '7.00' }], who);
  assert.ok('refused' in asked);
  assert.equal(asked.refused[0]!.code, 'which_side');
  const named = await coded(into, { account: '100', amount: '7.00', other: two });
  const left = async () => (await oneSided()).map(({ line }) => line).filter((line) => line === one || line === two);
  assert.deepEqual(await left(), [one]);
  await postingStore(server, mine).settle(named, { state: 'conflicted', entryId: 'held' });
  assert.deepEqual(await left(), [one, two]);

  const recent = await arrived(everyday, '2025-05-30', -600);
  await coded(recent, { account: '120', amount: '-6.00' });
  assert.ok(!(await oneSided()).some(({ line }) => line === recent));

  const spent = await arrived(everyday, '2025-03-01', -900);
  await coded(spent, { account: '400', amount: '-9.00' });
  const split = await arrived(everyday, '2025-03-01', -900);
  const half = (amount: string) => ({ account: '400', amount });
  assert.ok('id' in (await saveCoding(server, mine, split, [half('-4.00'), half('-5.00')], who)));
  const paid = await arrived(card, '2025-03-02', 900);
  assert.deepEqual((await suggested(paid)).coded, [{ line: spent, account: '100', date: '2025-03-01', coded: { code: '400', name: 'x' } }]);
});

test('each side of a transfer over month end books on its own day, so neither account is out in the reconciliation', async () => {
  const out = await arrived(everyday, '2024-04-30', -30000);
  const same = await arrived(everyday, '2024-04-30', -30000);
  const first = await coded(out, { account: '120', amount: '-300.00' });
  const into = await arrived(card, '2024-05-01', 30000);
  const second = await coded(into, { account: '100', amount: '300.00', other: out });
  await postingStore(server, mine).settle(first, { state: 'booked', entryId: 'left' });
  await postingStore(server, mine).settle(second, { state: 'booked', entryId: 'arrived' });
  await inTenant(`UPDATE accounts SET ledger_account_id = gen_random_uuid() WHERE code IN ('100', '120')`);
  const entry = (entry_id: string, posting_date: string, side: string) =>
    ({ entry_id, entry_external_id: 'k', posting_date, side, amount: '30000', currency: 'NZD' });
  const read = async (account: string, date: string, lines: object[], statement: bigint) => {
    const ledger = { listAccountLines: async () => ({ lines, next_page_token: '' }) } as unknown as Reads;
    const found = await bankReconciliation(server, ledger, mine, { account, date, statement });
    assert.ok(!('refused' in found), JSON.stringify(found));
    return [found.books.amount, found.unexplained?.amount, found.groups.map(({ why, items }) => [why, items.map(({ lineId }) => lineId)])];
  };
  assert.deepEqual(await read(everyday, '2024-04-30', [entry('left', '2024-04-30', 'SIDE_CREDIT')], -60000n), ['-30000', '0', [['uncoded', [same]]]]);
  assert.deepEqual(await read(card, '2024-04-30', [], 0n), ['0', '0', []]);
  assert.deepEqual(await read(card, '2024-05-01', [entry('arrived', '2024-05-01', 'SIDE_DEBIT')], 30000n), ['30000', '0', []]);
});
