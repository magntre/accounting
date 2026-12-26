import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { everyOpenOn } from '../../src/reports/owed.ts';
import { settledCheck } from '../../src/reports/settled.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, account, bank, upload] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

let server: Database;

const settledMark = loadMigrations().findIndex(({ name }) => name.endsWith('_settled_mark.sql'));

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

const run = (text: string, values: unknown[] = []) =>
  server.withTenant(tenant, async (client) => (await client.query(text, [tenant, ...values])).rows);

const behind = (text: string, values: unknown[]) =>
  connected('postgres', async (client) => {
    await client.query('ALTER TABLE documents DISABLE TRIGGER remove');
    await client.query(text, values);
    await client.query('ALTER TABLE documents ENABLE TRIGGER remove');
  });

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations().slice(0, settledMark)));
  server = new Database(new pg.Pool(at('accounting_server')));
  await run(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'x', 'asset')`, [account]);
  await run(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ($1, $2, $3, 'x', 'NZD', '2020-01-01', '{}')`, [bank, account]);
  await run(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ($1, $2, $3, 'file', sha256('x'))`, [upload, bank]);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

let seed = 7;
const below = (count: number) => (seed = (seed * 48271) % 2147483647) % count;
const day = () => `2026-0${1 + below(6)}-${String(1 + below(28)).padStart(2, '0')}`;

const documents: string[] = [];
const unsettled: string[] = [];
const booked: { id: string; date: string }[] = [];

async function posting(kind: string, date: string, reverses: string | null = null) {
  const id = randomUUID();
  await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
    VALUES ($1, $2, $3, $4, $5, $6)`, [id, kind, `acc:test/${id}`, date, reverses]);
  return id;
}

const steps = [
  async () => {
    const id = randomUUID();
    await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ($1, $2, $3, $4, 'x', $5, 'NZD')`, [id, below(3) ? 'invoice' : 'bill', id, day()]);
    const gross = [[100], [60, 40], [-100], [100, -100]][below(4)]!;
    await run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
      SELECT $1, $2, position, $3, gross, 0, gross FROM unnest($4::bigint[]) WITH ORDINALITY AS l (gross, position)`,
      [id, account, gross]);
    documents.push(id);
  },
  async () => {
    const [line, match, date] = [randomUUID(), randomUUID(), day()];
    const id = await posting('bank', date);
    await run(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id) VALUES ($1, $2, $3, $4)`, [line, bank, upload]);
    await run(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
      VALUES ($1, $2, $3, 1, $4, 100, 'NZD', 'x')`, [line, bank, date]);
    await run(`INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id)
      VALUES ($1, $2, $3, 1, $4)`, [match, line, id]);
    await run(`INSERT INTO allocations (tenant_id, match_id, position, document_id, amount)
      VALUES ($1, $2, 1, $3, $4)`, [match, documents[below(documents.length)], below(3) ? 100 : 50]);
    unsettled.push(id);
    booked.push({ id, date });
  },
  async () => {
    const date = day();
    const id = await posting('payment', date);
    await run(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
      VALUES ($1, 'card', $2, $3, $4, $5, $6)`, [id, documents[below(documents.length)], id, date, below(3) ? 100 : 50]);
    unsettled.push(id);
    booked.push({ id, date });
  },
  async () => {
    const [id] = unsettled.splice(below(unsettled.length || 1), 1);
    const state = ['booked', 'booked', 'refused', 'conflicted'][below(4)]!;
    if (id) await run(`UPDATE postings SET state = $3, entry_id = $4, refusal = $5 WHERE tenant_id = $1 AND id = $2`,
      [id, state, state === 'booked' ? id : null, state === 'booked' ? null : 'X']);
  },
  async () => {
    const [paid] = booked.splice(below(booked.length || 1), 1);
    if (!paid || unsettled.includes(paid.id)) return;
    const reversal = await posting('reversal', day(), paid.id);
    unsettled.push(reversal);
  },
];

const open = async (date: string) => (await run(`${everyOpenOn} ORDER BY id`, [date])).map(({ id, paid }) => `${id} ${paid}`);

async function paidAfterARefusal() {
  const id = randomUUID();
  await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ($1, $2, 'invoice', $3, 'x', '2026-02-10', 'NZD')`, [id, id]);
  await run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    VALUES ($1, $2, 1, $3, 100, 0, 100)`, [id, account]);
  for (const [date, state] of [['2026-03-01', 'refused'], ['2026-03-02', 'booked']] as const) {
    const paid = await posting('payment', date);
    await run(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
      VALUES ($1, 'card', $2, $3, $4, $5, 100)`, [paid, id, paid, date]);
    await run(`UPDATE postings SET state = $3, entry_id = $4, refusal = $5 WHERE tenant_id = $1 AND id = $2`,
      [paid, state, state === 'booked' ? paid : null, state === 'booked' ? null : 'X']);
  }
  return id;
}

test('the mark is what the payments add up to after any series of changes, and hides nothing open', async () => {
  await steps[0]!();
  let early = '';
  for (let step = 0; step < 200; step += 1) {
    await steps[below(steps.length)]!();
    if (step === 99) {
      early = await paidAfterARefusal();
      await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
      const [{ day }] = await run('SELECT settled_on::text AS day FROM documents WHERE tenant_id = $1 AND id = $2', [early]);
      assert.equal(day, '2026-03-02', 'a document marked before the upgrade is marked again');
    }
    if (step < 99 || step % 20 !== 19) continue;
    assert.deepEqual(await settledCheck(server, tenant), [], `after step ${step}`);
  }
  const [{ marked }] = await run('SELECT count(settled_on)::int AS marked FROM documents WHERE tenant_id = $1');
  assert.ok(marked >= 3, String(marked));
  const [wrong] = await run('SELECT id FROM documents WHERE tenant_id = $1 AND settled_on IS NULL LIMIT 1');
  const mark = `UPDATE documents SET settled_on = '2026-01-01' WHERE tenant_id = $1 AND id = $2`;
  await assert.rejects(run(mark, [wrong.id]), /what its payments add up to/);
  await behind(mark, [tenant, wrong.id]);
  assert.deepEqual(await settledCheck(server, tenant), [{ id: wrong.id, marked: '2026-01-01', day: null }]);
  await behind('UPDATE documents SET settled_on = NULL WHERE tenant_id = $1 AND id = $2', [tenant, wrong.id]);
  const dates = ['2026-01-15', '2026-03-12', '2026-05-18', '2026-12-31'];
  const found = [];
  for (const date of dates) found.push(await open(date));
  await behind('UPDATE documents SET settled_on = NULL WHERE tenant_id = $1', [tenant]);
  for (const [index, date] of dates.entries()) assert.deepEqual(await open(date), found[index], date);
});

test('an invoice stays listed until the day its payment is booked for, and a further line opens it again', async () => {
  const id = randomUUID();
  const line = (position: number) =>
    run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
      VALUES ($1, $2, $3, $4, 100, 0, 100)`, [id, position, account]);
  await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ($1, $2, 'invoice', 'by hand', 'x', '2026-02-10', 'NZD')`, [id]);
  await line(1);
  const paid = await posting('payment', '2026-04-02');
  await run(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ($1, 'card', 'by hand', $2, $3, '2026-04-02', 100)`, [id, paid]);
  await run(`UPDATE postings SET state = 'booked', entry_id = $2 WHERE tenant_id = $1 AND id = $2`, [paid]);
  const listedOn = async (date: string) => (await open(date)).some((row) => row.startsWith(id));
  const mark = async () => (await run('SELECT settled_on::text AS day FROM documents WHERE tenant_id = $1 AND id = $2', [id]))[0].day;
  assert.equal(await mark(), '2026-04-02');
  assert.equal(await listedOn('2026-04-01'), true);
  assert.equal(await listedOn('2026-04-02'), false);
  await line(2);
  assert.equal(await mark(), null);
  assert.equal(await listedOn('2026-04-02'), true);
});

test('a sender payment the ledger refused does not count towards the settled day', async () => {
  const invoice = async () => {
    const id = randomUUID();
    await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ($1, $2, 'invoice', $3, 'x', '2026-02-10', 'NZD')`, [id, id]);
    await run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
      VALUES ($1, $2, 1, $3, 100, 0, 100)`, [id, account]);
    return id;
  };
  const to = (id: string, state: string) =>
    run(`UPDATE postings SET state = $3, entry_id = $4, refusal = $5 WHERE tenant_id = $1 AND id = $2`,
      [id, state, state === 'booked' ? id : null, state === 'booked' ? null : 'X']);
  const pay = async (document: string, date: string, state: string) => {
    const id = await posting('payment', date);
    await run(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
      VALUES ($1, 'card', $2, $3, $4, $5, 100)`, [id, document, id, date]);
    await to(id, state);
    return id;
  };
  const mark = async (id: string) =>
    (await run('SELECT settled_on::text AS day FROM documents WHERE tenant_id = $1 AND id = $2', [id]))[0].day;

  const listed = async (id: string) => (await run(everyOpenOn, ['2026-05-01'])).some((row) => row.id === id);

  const refused = await invoice();
  await pay(refused, '2026-03-01', 'refused');
  assert.deepEqual([await mark(refused), await listed(refused)], [null, true]);
  const conflicted = await invoice();
  await pay(conflicted, '2026-03-01', 'conflicted');
  assert.deepEqual([await mark(conflicted), await listed(conflicted)], [null, true]);

  const again = await invoice();
  await pay(again, '2026-03-01', 'refused');
  assert.equal(await mark(again), null);
  const paid = await pay(again, '2026-03-02', 'booked');
  assert.deepEqual([await mark(again), await listed(again)], ['2026-03-02', false]);
  await to(await posting('reversal', '2026-03-05', paid), 'conflicted');
  assert.equal(await mark(again), '2026-03-02');

  const credited = await invoice();
  await pay(credited, '2026-03-01', 'refused');
  const [note, noted] = [randomUUID(), await posting('credit', '2026-04-01')];
  await to(noted, 'booked');
  await run(`INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
    VALUES ($1, $2, $3, $4, 'CN', '2026-04-01', 'x')`, [note, credited, noted]);
  await run(`INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross)
    VALUES ($1, $2, $3, 1, 100, 0, 100)`, [note, credited]);
  assert.equal(await mark(credited), '2026-04-01');
});
