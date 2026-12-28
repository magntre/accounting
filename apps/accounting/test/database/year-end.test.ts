import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { ir10 } from '../../src/countries/nz/ir10.ts';
import { reportLines } from '../../src/countries/nz/report-lines.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { movementsOf, type Chart } from '../../src/reports/year-end-moved.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, account] = [randomUUID(), randomUUID()];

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

const run = (text: string, values: unknown[]) => server.withTenant(tenant, (client) => client.query(text, [tenant, ...values]));

async function posted(kind: string, date: string, amounts: number | number[], { reverses = null as string | null, state = 'pending' } = {}) {
  const id = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      VALUES ($1, $2, $3, $4, $5, $6)`, [tenant, id, kind, `acc:test/${id}`, date, reverses]);
    for (const [position, amount] of [amounts].flat().entries()) {
      await client.query(`INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
        VALUES ($1, $2, $3, $4, $5, $6, 'NZD')`,
        [tenant, id, position + 1, account, amount < 0 ? 'credit' : 'debit', Math.abs(amount)]);
    }
  });
  if (state !== 'pending') await run('UPDATE postings SET state = $3 WHERE tenant_id = $1 AND id = $2', [id, state]);
  return id;
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await run(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`, []);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type, report_line) VALUES ($1, $2, '150', 'x', 'asset', 'vehicles')`, [account]);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('what moved in a year leaves out the opening balances and their reversal, refused and conflicted entries and other years', async () => {
  const opening = await posted('opening', '2026-04-01', 900);
  await posted('reversal', '2026-04-02', -900, { reverses: opening });
  const before = await posted('bank', '2026-03-31', 1);
  await posted('reversal', '2026-04-03', -1, { reverses: before });
  await posted('bank', '2027-04-01', 2);
  await posted('bank', '2026-05-01', 4, { state: 'refused' });
  await posted('bank', '2026-05-02', 8, { state: 'conflicted' });
  await posted('bank', '2026-04-01', [500, -30]);
  const sold = await posted('bank', '2027-03-31', -200);
  await posted('reversal', '2027-03-31', 200, { reverses: sold });
  const credited = await posted('credit', '2026-06-01', -40);
  await posted('reversal', '2026-06-02', 40, { reverses: credited });
  const chart = [{ id: account, code: '150', name: 'x', type: 'asset', role: null, bank: false, reportLine: 'vehicles' }] as Chart;
  const year = { from: '2026-04-01', to: '2027-03-31' };
  const rows = await server.withTenant(tenant, (client) => movementsOf(client, tenant, year, ir10, reportLines, chart));
  assert.deepEqual(rows.map(({ net, earlier, undone }) => [net, undone, earlier && 'earlier'].filter(Boolean).join(' ')).sort(),
    ['-1 bank earlier', '-200', '-30', '-40', '200 bank', '40 credit', '500']);
});
