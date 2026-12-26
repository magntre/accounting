import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { importAccounts } from '../../src/books/import-accounts.ts';
import { submitOpening, type Submission } from '../../src/books/submit-opening.ts';
import { openingEntry } from '../../src/books/views.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { LedgerCalls } from '../../src/ledger.ts';
import { accountLines, trialBalance } from '../../src/reports/reports.ts';
import type { Reads } from '../../src/reports/trial-balance.ts';
import { sender } from '../../src/outbox/sender.ts';
import { asTheLedger } from '../ledger-refusals.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, other, user] = [randomUUID(), randomUUID(), randomUUID()];
const file = (...lines: string[]) => Buffer.from(lines.join('\n'));
const chart = file('code,name,type', '100,Bank,asset', '200,Loan,liability');
const balances = file('code,debit,credit', '100,1500.00,', '200,,400.00');
const dollars = (amount: string) => ({ amount, currency: 'NZD' });

let server: Database;
let granted = false;
const logs: string[] = [];
const ledger = asTheLedger({
  createAccount: async (_tenant: string, _ledger: string, key: string) => key,
  appendEntry: async () => {
    if (!granted) throw Object.assign(new Error('no grant'), { code: 7 });
    return 'entry-1';
  },
}) as unknown as LedgerCalls;

async function connected(role: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(role, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

const count = (table: string, where = 'true') =>
  server.withTenant(tenant, async (client) => {
    const { rows } = await client.query(`SELECT count(*)::int AS count FROM ${table} WHERE ${where}`);
    return rows[0].count as number;
  });

const submit = (given: Partial<Submission> = {}) =>
  submitOpening(server, sender(server, ledger, (line) => logs.push(line)), {
    tenant,
    user,
    date: '2026-03-31',
    bytes: balances,
    difference: '110000',
    dryRun: false,
    ...given,
  });

const codes = (result: object) => 'refused' in result && (result.refused as { code: string }[]).map(({ code }) => code);

const accountId = (tenant: string, code: string) =>
  server.withTenant(tenant, async (client) => {
    const { rows } = await client.query('SELECT id FROM accounts WHERE tenant_id = $1 AND code = $2', [tenant, code]);
    return rows[0].id as string;
  });

const seed = (tenant: string, user: string) =>
  server.withTenant(tenant, async (client) => {
    await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
    await client.query("INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Sam', 'owner')", [tenant, user]);
    await client.query(
      "INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ($1, $2, 'OPENING', 'Opening', 'equity', 'opening_balances')",
      [tenant, randomUUID()],
    );
  });

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool({ ...at('accounting_server'), max: 2 }));
  await seed(tenant, user);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a dry run writes nothing, and an import is recorded with its user', async () => {
  const options = { by: { user } };
  const planned = await importAccounts(server, tenant, chart, { ...options, dryRun: true });
  assert.deepEqual(planned, { added: 2, renamed: 0, unchanged: 0 });
  assert.deepEqual([await count('accounts'), await count('events')], [1, 0]);
  await importAccounts(server, tenant, chart, options);
  assert.deepEqual([await count('accounts'), await count('events', `user_id = '${user}'`)], [3, 1]);

  const plan = await submit({ dryRun: true, difference: undefined });
  assert.ok('difference' in plan);
  assert.deepEqual(plan.difference, dollars('110000'));
  assert.deepEqual(plan.lines.at(-1), { code: 'OPENING', side: 'credit', amount: dollars('110000') });
  assert.deepEqual([await count('postings'), await openingEntry(server, tenant)], [0, null]);
});

test('the opening entry is booked once, and only with the agreed difference', async () => {
  assert.deepEqual(codes(await submit({ difference: '1100.00' })), ['difference']);
  assert.deepEqual(codes(await submit({ difference: undefined })), ['difference']);
  assert.equal(await count('postings'), 0);

  const first = await submit();
  assert.ok('opening' in first);
  assert.equal(first.opening?.state, 'pending');
  assert.match(logs.at(-1)!, /stays pending: no grant/);
  assert.deepEqual(first.opening?.lines[0], { code: '100', side: 'debit', amount: dollars('150000') });
  granted = true;
  const repeated = await submit();
  assert.ok('opening' in repeated);
  assert.deepEqual([repeated.opening?.state, repeated.opening?.entryId], ['booked', 'entry-1']);
  assert.equal(await count('postings'), 1);
  assert.equal(await count('events', `action = 'opening_submitted' AND user_id = '${user}'`), 1);

  assert.deepEqual(codes(await submit({ date: '2026-03-30' })), ['opening_exists']);
  assert.equal(await openingEntry(server, other), null);
});

test('a balanced file is booked with no difference, or with the zero the dry run returned', async () => {
  const [balanced, owner] = [randomUUID(), randomUUID()];
  await seed(balanced, owner);
  await importAccounts(server, balanced, chart, { by: { user: owner } });
  const given = { tenant: balanced, user: owner, bytes: file('code,debit,credit', '100,5.00,', '200,,5.00') };

  const booked = await submit({ ...given, difference: undefined });
  assert.ok('opening' in booked);
  assert.deepEqual(
    booked.opening?.lines.map(({ code }) => code),
    ['100', '200'],
  );
  assert.deepEqual(await submit({ ...given, difference: '0' }), booked);
});

test('the reports list what is not booked up to the date and mark our entries, for one tenant', async () => {
  const [reported, owner] = [randomUUID(), randomUUID()];
  await seed(reported, owner);
  await importAccounts(server, reported, chart, { by: { user: owner } });
  const line = { entry_id: 'entry-1', posting_date: '2026-03-31', side: 'SIDE_DEBIT', amount: '5', currency: 'NZD' };
  const read = { lines: [line], next_page_token: '', locked_through: '', final: false };
  const wanted: unknown[] = [];
  const reads = asTheLedger({
    listAccountLines: async (...call: unknown[]) => {
      wanted.push(call.slice(2));
      return read;
    },
    getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }),
    getBalance: async () => ({ totals: [], final: false, locked_through: '' }),
  }) as unknown as Reads;
  const asked = { code: '100', from: '2026-01-01', to: '2026-03-31' };
  const report = async (tenant: string, to = asked.to) => {
    const found = await accountLines(server, reads, tenant, { ...asked, to });
    assert.ok('lines' in found);
    return found;
  };
  assert.deepEqual([(await report(reported)).lines, wanted], [[], []]);

  granted = false;
  await submit({ tenant: reported, user: owner });
  assert.equal((await report(reported)).unsettled.count, 1);
  const quiet = randomUUID();
  await seed(quiet, randomUUID());
  const empty = await trialBalance(server, reads, quiet, asked.to);
  assert.ok('unsettled' in empty);
  assert.equal(empty.unsettled.count, 0);
  assert.deepEqual(codes(await accountLines(server, reads, quiet, { ...asked, code: '999' })), ['no_account']);
  assert.equal((await report(reported, '2026-03-30')).unsettled.count, 0);
  granted = true;
  await submit({ tenant: reported, user: owner });
  const booked = await report(reported);
  assert.deepEqual([booked.unsettled.count, booked.lines[0].kind, booked.lines[0].debit?.amount, booked.lines[0].decimals], [0, 'opening', '5', 2]);

  const range = { from_date: asked.from, to_date: asked.to, page_size: 200, page_token: undefined };
  assert.deepEqual(wanted.at(-1), [`acc:acct/${await accountId(reported, '100')}`, range]);
  const balance = await trialBalance(server, reads, reported, asked.to);
  assert.ok('totals' in balance);
  assert.deepEqual([balance.currency, balance.unsettled.count], ['NZD', 0]);
  assert.deepEqual(codes(await accountLines(server, reads, randomUUID(), asked)), ['no_books']);
});
