import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { booksCloses, closeBooks, closePlan, reopenBooks } from '../../src/books/close.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { setTax } from '../../src/tax/settings.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, user, account, bank, upload] = Array.from({ length: 5 }, () => randomUUID());
const now = new Date('2027-01-15T00:00:00Z');
const to = (through: string) => ({ through, user, now });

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

async function line(date: string, excluded: string) {
  const id = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, excluded_reason)
    VALUES ('${mine}', '${id}', '${bank}', '${upload}', ${excluded})`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
    description) VALUES ('${mine}', '${id}', '${bank}', 1, '${date}', -500, 'NZD', 'Example')`);
  return id;
}

const draft = (date: string, discarded = 'NULL', approved = 'NULL') =>
  inTenant(`INSERT INTO bill_drafts (tenant_id, id, bill_date, lines, created_at, discarded_at, approved_at)
    VALUES ('${mine}', '${randomUUID()}', '${date}', '[]', now(), ${discarded}, ${approved})`);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${mine}', '1900-01-01', 3)`);
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${mine}', '${account}', '100', 'x', 'asset')`);
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${mine}', '${bank}', '${account}', 'x', 'NZD', '2026-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${mine}', '${upload}', '${bank}', 'file', sha256('x'))`);
  const registered = { from: '2026-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, mine, registered, { by: 'Sam', now }), true);
  const [{ id: registration }] = await inTenant('SELECT id FROM tax_registrations');
  await inTenant(`INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state)
    VALUES ('${mine}', '${randomUUID()}', '${registration}', '2026-04-01', '2026-05-31', 'external')`);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('before closing, what is unfinished on or before the day is listed', async () => {
  const open = await line('2026-09-30', 'NULL');
  await line('2026-09-01', "'private'");
  await line('2026-10-01', 'NULL');
  await line('2026-03-31', 'NULL');
  const removed = await line('2026-09-02', 'NULL');
  await inTenant(`UPDATE bank_lines SET removed_at = now() WHERE id = '${removed}'`);
  await draft('2026-09-30');
  await draft('2026-09-01', 'now()');
  await draft('2026-09-02', 'NULL', 'now()');
  await draft('2026-10-01');

  const plan = await closePlan(server, mine, '2026-09-30', now);
  assert.ok(!('refused' in plan));
  assert.ok('refused' in (await closePlan(server, mine, '2027-01-15', now)));
  const inAuckland = async (at: string) => 'refused' in (await closePlan(server, mine, '2027-01-14', new Date(at)));
  assert.equal(await inAuckland('2027-01-14T10:59:00Z'), true);
  assert.equal(await inAuckland('2027-01-14T11:00:00Z'), false);

  assert.deepEqual(plan.lines.map(({ id, amount }) => [id, amount]), [[open, '-500']]);
  assert.equal(plan.lineCount, 1);
  assert.deepEqual(plan.drafts.map(({ date }) => date), ['2026-09-30']);
  assert.equal(plan.draftCount, 1);
  assert.deepEqual(plan.unfiled, [
    { start: '2026-06-01', end: '2026-07-31' },
    { start: '2026-08-01', end: '2026-09-30' },
  ]);
});

test('the books are closed only when nothing on or before the day waits for the ledger, and reopened earlier', async () => {
  assert.equal((await booksCloses(server, mine, now)).offer, '2026-05-31');
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${mine}', '${randomUUID()}', 'opening', 'waiting', '2026-09-30')`);
  const code = async (done: Promise<object>) => {
    const answer = await done;
    if ('refused' in answer) return (answer as { refused: { code: string }[] }).refused[0]!.code;
    return `closed ${(answer as { closedThrough: string }).closedThrough}`;
  };

  const planned = await closePlan(server, mine, '2026-09-30', now);
  assert.ok(!('refused' in planned));
  assert.equal(planned.pending, 1);
  assert.equal(await code(closeBooks(server, mine, to('2026-09-30'))), 'close_pending');
  assert.equal(await code(closeBooks(server, mine, to('2027-01-15'))), 'close_not_past');
  assert.equal(await code(closeBooks(server, mine, to('2026-09-29'))), 'closed 2026-09-29');
  assert.equal(await code(closeBooks(server, mine, to('2026-09-29'))), 'closed 2026-09-29');
  assert.equal(await code(closeBooks(server, mine, to('2026-08-31'))), 'close_not_later');
  assert.equal(await code(reopenBooks(server, mine, to('2026-09-30'))), 'close_not_earlier');
  assert.equal(await code(reopenBooks(server, mine, to('2026-03-31'))), 'closed 2026-03-31');
  assert.equal(await code(reopenBooks(server, mine, to(''))), 'closed ');

  const { closedThrough, history } = await booksCloses(server, mine, now);
  assert.equal(closedThrough, null);
  assert.deepEqual(
    history.map(({ from, to: until, by }) => [from, until, by]),
    [
      ['2026-03-31', null, 'Sam'],
      ['2026-09-29', '2026-03-31', 'Sam'],
      [null, '2026-09-29', 'Sam'],
    ],
  );
  assert.deepEqual(
    await inTenant("SELECT action FROM events WHERE user_id IS NOT NULL ORDER BY at, action"),
    [{ action: 'books_closed' }, { action: 'books_reopened' }, { action: 'books_reopened' }],
  );
});
