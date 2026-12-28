import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { importAccounts } from '../../src/books/import-accounts.ts';
import { booksName, setBooksName } from '../../src/books/name.ts';
import { setupBooks } from '../../src/books/setup.ts';
import { starterCharts } from '../../src/countries/nz/starter-chart.ts';
import { setTax } from '../../src/tax/settings.ts';
import { setPayAccount } from '../../src/pay-runs/accounts.ts';
import { addStarterChart } from '../../src/books/starter-chart.ts';
import { addAccount, changeAccount } from '../../src/books/own-account.ts';
import { exit, run } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Ledger } from '../../src/ledger.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const input = { country: 'NZ', currency: 'NZD', timeZone: 'Pacific/Auckland' };
const tenant = randomUUID();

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

const accounts = (of = tenant) =>
  server.withTenant(of, async (client) => {
    const { rows } = await client.query('SELECT code, name, type FROM accounts ORDER BY code');
    return rows.map(({ code, name, type }) => `${code} ${name} ${type}`);
  });

const by = { operator: 'operator' };
const chart = (...rows: string[]) =>
  importAccounts(server, tenant, Buffer.from(['code,name,type', ...rows].join('\n')), { by });

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('setup creates the books once, and a chart is imported into them whole or not at all', async () => {
  const early = await chart('100,Bank,asset');
  assert.ok('refused' in early);
  assert.equal(early.refused[0].code, 'no_books');

  const keys: string[] = [];
  const createLedger = async (_tenant: string, key: string) => {
    keys.push(key);
    return 'ledger-1';
  };
  const setup = () => setupBooks({ database: server, createLedger }, tenant, input);
  const both = await Promise.all([setup(), setup()]);
  assert.deepEqual(both.map((result) => 'created' in result && result.created).sort(), [false, true]);
  assert.deepEqual([...new Set(keys)], ['acc:books']);
  assert.deepEqual(await accounts(), ['OPENING Opening balances equity']);
  assert.deepEqual(await booksName(server, tenant), { name: null });
  assert.deepEqual(await setBooksName(server, tenant, 'Example Trading', { by: { operator: 'test' }, now: new Date() }), { changed: true });
  assert.deepEqual(await booksName(server, tenant), { name: 'Example Trading' });
  const stranger = await importAccounts(server, randomUUID(), Buffer.from('code,name,type\n100,Bank,asset'), { by });
  assert.ok('refused' in stranger);
  assert.equal(stranger.refused[0].code, 'no_books');

  assert.deepEqual(await chart('100,Bank,asset', '200,Sales,income'), { added: 2, renamed: 0, unchanged: 0 });
  assert.deepEqual(await chart('100,Cheque account,asset', '200,Sales,income'), { added: 0, renamed: 1, unchanged: 1 });

  const wrong = await chart('300,Rent,expense', '100,Bank,liability', 'x y,Cash,asset');
  assert.ok('refused' in wrong);
  assert.deepEqual(
    wrong.refused.map(({ row, code }) => `${row} ${code}`),
    ['3 type_changed', '4 bad_code'],
  );
  assert.deepEqual(await accounts(), ['100 Cheque account asset', '200 Sales income', 'OPENING Opening balances equity']);
});

test('a ready-made chart goes into new books with its roles and report lines, once', async () => {
  for (const kind of ['sole', 'company'] as const) {
    const fresh = randomUUID();
    await setupBooks({ database: server, createLedger: async () => `ledger-${kind}` }, fresh, input);
    const added = await addStarterChart(server, fresh, kind, { by });
    assert.ok('accounts' in added);
    const { rows } = await server.withTenant(fresh, (client) =>
      client.query(`SELECT code, name, type, role, report_line AS "reportLine" FROM accounts WHERE code <> 'OPENING' ORDER BY code`),
    );
    assert.deepEqual(rows, starterCharts[kind]);
    assert.ok('refused' in (await addStarterChart(server, fresh, kind, { by })));
    const registration = { from: '2026-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
    assert.equal(await setTax(server, fresh, registration, { by, now: new Date() }), true);
    assert.equal((await accounts(fresh)).length, added.accounts.length + 1);
    for (const role of ['tax_payable', 'retirement_payable']) {
      assert.deepEqual(await setPayAccount(server, fresh, { role, code: '2300' }, { by, now: new Date() }), { changed: true });
    }
  }
});

test('an account is added and renamed, and its type changes only while nothing uses or holds it', async () => {
  const mine = randomUUID();
  await setupBooks({ database: server, createLedger: async () => 'ledger-own' }, mine, input);
  const who = { by, now: new Date() };
  const asked = { code: '600', name: 'Couriers', type: 'expense', reportLine: null };
  const codes = (done: object) => ('refused' in done ? (done.refused as { code: string }[]).map(({ code }) => code) : done);
  assert.deepEqual(await addAccount(server, mine, asked, who), { code: '600', name: 'Couriers', type: 'expense' });
  assert.deepEqual(codes(await addAccount(server, mine, { ...asked, name: 'Other' }, who)), ['code_taken']);
  assert.deepEqual(codes(await addAccount(server, mine, { ...asked, code: '601', reportLine: 'sales' }, who)), ['report_line']);

  const change = (name: string, type: string) => changeAccount(server, mine, { code: '600', name, type }, who);
  const line = () => server.withTenant(mine, async (client) => (await client.query(`SELECT report_line FROM accounts WHERE code = '600'`)).rows[0].report_line);
  assert.deepEqual(codes(await changeAccount(server, tenant, { code: '600', name: 'Theirs', type: 'expense' }, who)), ['no_account']);
  await server.withTenant(mine, (client) => client.query(`UPDATE accounts SET report_line = 'insurance' WHERE code = '600'`));
  assert.deepEqual(await change('Courier and post', 'expense'), { changed: true });
  assert.equal(await line(), 'insurance');
  assert.deepEqual(await change('Courier and post', 'expense'), { changed: false });
  assert.deepEqual(await change('Courier and post', 'liability'), { changed: true });
  assert.deepEqual(await accounts(mine), ['600 Courier and post liability', 'OPENING Opening balances equity']);
  assert.equal(await line(), null);
  await setPayAccount(server, mine, { role: 'tax_payable', code: '600' }, who);
  assert.deepEqual(codes(await change('Courier and post', 'asset')), ['type_held', 'held_payroll']);
  assert.deepEqual(await change('Deductions', 'liability'), { changed: true });

  await addAccount(server, mine, { ...asked, code: '700' }, who);
  await server.withTenant(mine, (client) => client.query(`UPDATE accounts SET ledger_account_id = 'opened' WHERE code = '700'`));
  assert.deepEqual(codes(await changeAccount(server, mine, { code: '700', name: 'Couriers', type: 'asset' }, who)), ['type_booked']);
  assert.deepEqual(await changeAccount(server, mine, { code: '700', name: 'Parcels', type: 'expense' }, who), { changed: true });
  const retype = server.withTenant(mine, (client) => client.query(`UPDATE accounts SET type = 'asset' WHERE code = '700'`));
  await assert.rejects(retype, /never changes/);

  await addAccount(server, mine, { ...asked, code: '800' }, who);
  await server.withTenant(mine, async (client) => {
    const posting = randomUUID();
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', 'own', '2026-04-01')`, [mine, posting]);
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       SELECT tenant_id, $2, row_number() OVER (ORDER BY code), id, CASE code WHEN '800' THEN 'debit' ELSE 'credit' END, 100, 'NZD'
       FROM accounts WHERE tenant_id = $1 AND code IN ('800', 'OPENING')`,
      [mine, posting],
    );
  });
  assert.deepEqual(codes(await changeAccount(server, mine, { code: '800', name: 'Couriers', type: 'asset' }, who)), ['type_booked']);
  await assert.rejects(server.withTenant(mine, (client) => client.query(`UPDATE accounts SET type = 'asset' WHERE code = '800'`)), /never changes/);
  const retyped = (code: string) => server.withTenant(mine, (client) => client.query(`UPDATE accounts SET type = 'asset' WHERE code = '${code}'`));
  for (const [code, rows] of [['810', 'history_balances (tenant_id, import_id, account_id, debit, credit) SELECT tenant_id, $2, id, 1, 0'],
    ['820', `history_lines (tenant_id, import_id, row, line_date, account_id, description, reference, debit, credit) SELECT tenant_id, $2, 1, '2025-01-01', id, '', '', 1, 0`]]) {
    await addAccount(server, mine, { ...asked, code: code! }, who);
    await server.withTenant(mine, async (client) => {
      const earlier = randomUUID();
      await client.query(`INSERT INTO history_imports (tenant_id, id, kind, starts_on, ends_on, mapping, rows_read, rows_kept, imported_by)
        VALUES ($1, $2, 'gl', '2025-01-01', $3, '', 1, 1, 'tester')`, [mine, earlier, `2025-02-${code!.slice(1)}`]);
      await client.query(`INSERT INTO ${rows} FROM accounts WHERE tenant_id = $1 AND code = '${code}'`, [mine, earlier]);
    });
    await assert.rejects(retyped(code!), /never changes/);
  }
  await addAccount(server, mine, { ...asked, code: '830' }, who);
  await server.withTenant(mine, (client) => client.query(`UPDATE accounts SET role = 'tax' WHERE code = '830'`));
  await assert.rejects(retyped('830'), /never changes/);
  const { rows: recorded } = await server.withTenant(mine, (client) => client.query(`SELECT action, count(*)::int AS count FROM events WHERE action LIKE 'account\\_%' GROUP BY action ORDER BY action`));
  assert.deepEqual(recorded, [{ action: 'account_added', count: 6 }, { action: 'account_changed', count: 4 }]);
});

test('the commands reach the books of the tenant named, and no other', async () => {
  const other = randomUUID();
  const lines: string[] = [];
  const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
  const database = new Database(new pg.Pool(at('accounting_server')));
  const ledger = { createLedger: async () => 'ledger-2', close: () => {} } as unknown as Ledger;
  const host = {
    open: async () => ({ database, ledger }),
    input: async () => Buffer.from('code,name,type\n100,Their bank,asset'),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const setup = ['setup', '--tenant', other, '--country', 'NZ', '--currency', 'NZD', '--time-zone', 'Pacific/Auckland'];
  assert.equal(await run(setup, {}, output, host), exit.done);

  const next = new Database(new pg.Pool(at('accounting_server')));
  host.open = async () => ({ database: next, ledger });
  assert.equal(await run(['accounts', 'import', '--tenant', other], {}, output, host), exit.done);

  assert.deepEqual(lines, [
    `ledger command=setup tenant=${other} method=CreateLedger status=OK`,
    'the books are set up, with balance date in month 3',
    'accounts: 1 added, 0 renamed, 0 unchanged',
  ]);
  assert.deepEqual(await accounts(other), ['100 Their bank asset', 'OPENING Opening balances equity']);
  assert.deepEqual(await accounts(), ['100 Cheque account asset', '200 Sales income', 'OPENING Opening balances equity']);
});
