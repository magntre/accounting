import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { listItems, removeItem } from '../../src/documents/open-items.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import type { DeliveryRequest } from '../../src/invoices/delivery.ts';
import { invoiceMethods, invoiceService } from '../../src/invoices/service.ts';
import { openOn } from '../../src/reports/owed.ts';
import { setTax } from '../../src/tax/settings.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const now = new Date('2026-07-20T00:00:00Z');
const nzd = (amount: string) => ({ amount, currency: 'NZD' });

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
  const clearing = randomUUID();
  for (const [id, code, type, role] of [
    [randomUUID(), '610', 'asset', 'receivable'],
    [randomUUID(), '200', 'income', 'sales'],
    [randomUUID(), '820', 'liability', 'tax'],
    [randomUUID(), '830', 'liability', 'tax_pending'],
    [clearing, '620', 'asset', 'gateway_clearing'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${tenant}', '${id}', '${code}', 'x', '${type}', '${role}')`);
  }
  await inTenant(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    VALUES ('${tenant}', 'card', 'NZD', '${clearing}', 'test', now())`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`);
  const given = { from: '2025-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, { by: 'test', now }), true);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const line = { description: 'Consulting', net: nzd('100000'), tax: nzd('15000'), treatment: 'TAX_TREATMENT_UNSPECIFIED', zero_rating_ground: '' };
const payment = (id: string, amount: string) =>
  ({ id, gateway: 'card', date: '2026-07-09', amount: nzd(amount), applied_amount: null, fee: null });

async function send(
  invoiceId: string,
  number: string,
  payments: ReturnType<typeof payment>[],
  change: Partial<NonNullable<DeliveryRequest['invoice']>> = {},
) {
  const request: DeliveryRequest = {
    contact: {
      source_id: 'c1',
      changed_at: '2026-07-01T00:00:00Z',
      name: 'Example Ltd',
      email: '',
      country: 'NZ',
      address_lines: [],
      tax_number: '',
    },
    invoice: {
      id: invoiceId,
      number,
      billing_date: '2026-07-01',
      total: nzd('115000'),
      tax_total: nzd('15000'),
      closed: false,
      lines: [line],
      ...change,
    },
    payments,
    credit_notes: [],
    applied_credits: [],
    refunds: [],
    sent_at: '2026-07-09T00:00:00Z',
  };
  const service = invoiceService(server, () => {}, () => now);
  const receive = servedMethods([service], invoiceMethods)[1]!.handler;
  const answer: any = await receive(request, { tenant, sub: 'billing' } as never, () => {});
  const outcome = answer.outcome.replace('INVOICE_OUTCOME_', '');
  return answer.held_reason ? { outcome, reason: answer.held_reason } : { outcome };
}

test('an invoice and its payments are recorded once, and a number or a payment is taken once', async () => {
  assert.equal((await send('i1', 'INV-1', [payment('p1', '50000')])).outcome, 'ACCEPTED');
  assert.equal((await send('i1', 'INV-1', [payment('p1', '50000'), payment('p2', '65000')])).outcome, 'ACCEPTED');
  assert.deepEqual(await send('i2', 'INV-1', []), { outcome: 'HELD', reason: 'NUMBER_IN_USE' });
  assert.deepEqual(await send('i3', 'INV-3', [payment('p1', '1')]), {
    outcome: 'HELD',
    reason: 'PAYMENT_ID_IN_USE',
  });

  const [listed, ...others] = await listItems(server, tenant);
  assert.deepEqual([listed!.number, listed!.gross, listed!.paid, others.length], ['INV-1', '115000', '115000', 0]);
  const owing = (date: string) =>
    server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, date])).rows.map(({ number, total, paid }) => [number, total, paid]));
  assert.deepEqual(await owing('2026-06-30'), []);
  assert.deepEqual(await owing('2026-07-08'), [['INV-1', '115000', '0']]);
  assert.deepEqual(await owing('2026-07-09'), []);
  const posted = await inTenant(`SELECT p.kind, a.code, l.side, l.amount::int FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    ORDER BY p.kind, l.amount, a.code`);
  assert.deepEqual(posted.map(({ kind, code, side, amount }) => `${kind} ${side} ${code} ${amount}`), [
    'invoice credit 830 15000',
    'invoice credit 200 100000',
    'invoice debit 610 115000',
    'payment credit 820 6522',
    'payment debit 830 6522',
    'payment credit 820 8478',
    'payment debit 830 8478',
    'payment credit 610 50000',
    'payment debit 620 50000',
    'payment credit 610 65000',
    'payment debit 620 65000',
  ]);
  const unbalanced = await inTenant(`SELECT posting_id FROM posting_lines GROUP BY posting_id
    HAVING sum(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0`);
  assert.deepEqual(unbalanced, []);
  const empty = () => send('i4', 'INV-4', [], { total: nzd('0'), tax_total: nzd('0'), lines: [] });
  assert.equal((await empty()).outcome, 'ACCEPTED');
  assert.equal((await send('i4', 'INV-4', [], { total: nzd('0'), tax_total: nzd('0'), lines: [], closed: true })).outcome, 'ACCEPTED');

  const dues = await inTenant('SELECT sum(tax)::int AS tax, sum(gross)::int AS gross FROM tax_dues');
  assert.deepEqual(dues, [{ tax: 15000, gross: 115000 }]);
  assert.deepEqual(await inTenant('SELECT count(*)::int AS count FROM documents'), [{ count: 2 }]);

  const removed = await removeItem(server, tenant, listed!.id, { by: 'test', now });
  assert.equal(removed?.refused[0].code, 'no_item');
  const later = { from: '2026-06-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3', balanceMonth: '3' };
  const moved = await setTax(server, tenant, later, { by: 'test', now });
  assert.ok(typeof moved !== 'boolean');
  assert.equal(moved.refused[0].code, 'tax_booked');

  assert.equal((await send('i6', 'INV-6', [])).outcome, 'ACCEPTED');
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${randomUUID()}', 'opening', 'acc:opening/1', '2026-07-01')`);
  const early = { outcome: 'HELD', reason: 'BEFORE_OPENING_UNMATCHED' };
  assert.deepEqual(await send('i5', 'INV-5', []), early);
  assert.deepEqual(await send('i6', 'INV-6', [{ ...payment('p6', '100'), date: '2026-07-01' }]), early);
  const agreement = async () => {
    const open = await server.withTenant(tenant, async (client) => (await client.query(openOn, [tenant, '2026-07-09'])).rows);
    const [receivable] = await inTenant(`SELECT coalesce(sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS balance
      FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
      JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
      WHERE a.role = 'receivable' AND p.state IN ('pending', 'booked') AND p.posting_date <= '2026-07-09'`);
    const invoices = open.filter(({ kind }) => kind === 'invoice');
    assert.equal(String(invoices.reduce((sum, { total, paid }) => sum + BigInt(total) - BigInt(paid), 0n)), receivable!.balance);
    return invoices.find(({ number }) => number === 'INV-1');
  };
  const split = async () =>
    (await listItems(server, tenant)).filter(({ number }) => number === 'INV-1').map(({ paid, unbooked }) => [paid, unbooked]);
  for (const [payment, state, sums] of [['p2', 'refused', ['50000', '65000']], ['p1', 'conflicted', ['0', '115000']]] as const) {
    const [held] = await inTenant(`SELECT posting_id FROM invoice_payments WHERE payment_id = '${payment}'`);
    await postingStore(server, tenant).settle(held!.posting_id, state === 'refused' ? { state, refusal: 'PERIOD_LOCKED' } : { state, entryId: '7' });
    const { paid, notBooked } = await agreement();
    assert.deepEqual([paid, notBooked], sums);
    assert.deepEqual(await split(), [sums]);
  }
});
