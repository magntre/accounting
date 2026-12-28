import { payableFromBank } from '../../src/bank/coding.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { bookJournal, readJournals } from '../../src/books/journal.ts';
import { planJournal, submitJournal } from '../../src/books/submit-journal.ts';
import { setInUse } from '../../src/books/account-use.ts';
import { reportLineAccounts } from '../../src/reports/lines.ts';
import { addCredit } from '../../src/documents/credits.ts';
import { heldAt } from '../../src/reports/fx-position.ts';
import { bookCreditAgain, bookBillAgain, bookJournalAgain, bookPaymentAgain, bookRoundingAgain, markDealt } from '../../src/menu/again.ts';
import { insertOpening } from '../../src/books/opening-balances.ts';
import { countRefused, listRefused } from '../../src/menu/refused.ts';
import { listItems } from '../../src/documents/open-items.ts';
import { documentDetail } from '../../src/documents/pages.ts';
import { everyOpenOn } from '../../src/reports/owed.ts';
import { markExternal } from '../../src/tax/filing.ts';
import { setTax } from '../../src/tax/settings.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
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

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const line = '0b0f6f5e-2c4a-4f0e-9a1d-7780252554';

test('only digits after the last slash of a key are its attempt, however long, and any other key stays listed', async () => {
  const listed = ['acc:bank/no-slash-1', `acc:bank/${line}00/1`, `acc:test/${line}00`];
  const retried = ['acc:bank/first/1', 'acc:opening/99999999999999999999'];
  const retries = ['acc:bank/no-slash-2', 'acc:bank/first/2', 'acc:opening/100000000000000000000'];
  const book = (key: string) =>
    server.withTenant(tenant, (client) =>
      client.query(
        `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, $3, $4, '2026-04-01')`,
        [tenant, randomUUID(), key.startsWith('acc:opening') ? 'opening' : 'bank', key],
      ),
    );
  await server.withTenant(tenant, (client) => client.query(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`, [tenant]));
  for (const key of [...listed, ...retried, ...retries]) await book(key);
  const [theirs, posting] = [randomUUID(), randomUUID()];
  await server.withTenant(theirs, async (client) => {
    await client.query(`INSERT INTO books VALUES ($1, 'other', 'NZ', 'NZD', 'UTC')`, [theirs]);
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'bank', 'acc:bank/theirs/1', '2026-04-01')`,
      [theirs, posting],
    );
    await client.query(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE id = $1`, [posting]);
  });
  await server.withTenant(tenant, (client) =>
    client.query(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE tenant_id = $1 AND external_id <> ALL($2)`, [tenant, retries]),
  );
  await server.withTenant(tenant, async (client) => {
    assert.deepEqual((await listRefused(client, tenant)).bookings.map(({ key }) => key).sort(), listed.toSorted());
    assert.equal(await countRefused(client, tenant), listed.length);
  });
});

test('a refused journal or credit note is booked again from its line once, or marked as dealt with', async () => {
  const [mine, user, invoice] = [randomUUID(), randomUUID(), randomUUID()];
  const run = (text: string, values: unknown[] = []) =>
    server.withTenant(mine, async (client) => (await client.query(text, values)).rows);
  await run(`INSERT INTO books VALUES ($1, 'again', 'NZ', 'NZD', 'UTC')`, [mine]);
  await run(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Owner', 'owner')`, [mine, user]);
  const sales = randomUUID();
  for (const [id, code, type, role] of [
    [randomUUID(), '610', 'asset', 'receivable'],
    [sales, '200', 'income', 'sales'],
    [randomUUID(), '429', 'expense', null],
  ]) {
    await run(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ($1, $2, $3, 'x', $4, $5)`, [mine, id, code, type, role]);
  }
  await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ($1, $2, 'invoice', 'INV-1', 'Example Ltd', '2026-04-01', 'NZD')`, [mine, invoice]);
  await run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    VALUES ($1, $2, 1, $3, 10000, 0, 10000)`, [mine, invoice, sales]);

  const now = new Date('2026-07-20T00:00:00Z');
  const by = { user };
  const journal = {
    id: randomUUID(),
    date: '2026-04-02',
    reason: 'Correction',
    lines: [{ account: '429', side: 'debit' as const, amount: '12.50' }, { account: '200', side: 'credit' as const, amount: '12.50' }],
  };
  await bookJournal(server, { tenant: mine, by, journal, now, save: true });
  const note = { id: randomUUID(), number: 'CN-1', date: '2026-04-03', reason: 'Returned', lines: [{ line: 1, gross: '2300' }] };
  assert.equal(await addCredit(server, mine, 'invoice', invoice, note, { by, now }), 'saved');
  const refuse = () => run(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE state = 'pending'`);
  await refuse();

  const listed = () => server.withTenant(mine, (client) => listRefused(client, mine));
  const [first, second] = (await listed()).bookings;
  assert.deepEqual([first!.step, second!.step], ['journal', 'invoice_credit']);

  const late = { lockedThrough: '2026-04-30' };
  const asked = { tenant: mine, user, now };
  const closed = await bookJournalAgain(server, { ...asked, posting: first!.posting, late });
  assert.equal(typeof closed === 'object' && closed.refused[0].code, 'period_locked');
  const open = { ...late, bookOn: '2026-05-01' };
  const use = (code: string, inUse: boolean) => setInUse(server, mine, { code, inUse, dryRun: false, by, now });
  assert.deepEqual(await use('429', false), { changed: true, balances: [] });
  const lined = await reportLineAccounts(server, mine);
  assert.ok('accounts' in lined && lined.accounts.some(({ code }) => code === '429'));
  const unused = await bookJournalAgain(server, { ...asked, posting: first!.posting, late: open });
  assert.ok(typeof unused === 'object' && unused.refused[0].code === 'account_stopped' && unused.refused[0].message.includes('Use again'));
  assert.deepEqual(await use('429', true), { changed: true, balances: [] });
  const stranger = { ...asked, tenant: randomUUID() };
  assert.equal(await bookJournalAgain(server, { ...stranger, posting: first!.posting, late: open }), undefined);
  const foreign = await markDealt(server, { ...stranger, posting: first!.posting, note: 'x' });
  assert.equal(typeof foreign === 'object' && foreign.refused[0].code, 'dealt_already');
  assert.equal(await bookJournalAgain(server, { ...asked, posting: second!.posting, late: open }), undefined);
  assert.equal(await bookCreditAgain(server, 'bill', { ...asked, posting: second!.posting, late: open }), undefined);
  const twice = () => bookJournalAgain(server, { ...asked, posting: first!.posting, late: open });
  assert.deepEqual(await Promise.all([twice(), twice()]), ['booked', 'booked']);
  assert.equal(await twice(), 'booked');
  const asking = await setInUse(server, mine, { code: '429', inUse: false, dryRun: true, by, now });
  assert.deepEqual('balances' in asking && asking.balances.map(({ amount, currency }) => [amount, currency]), [['1250', 'NZD']]);
  const shut = await bookCreditAgain(server, 'invoice', { ...asked, posting: second!.posting, late });
  assert.equal(typeof shut === 'object' && shut.refused[0].code, 'period_locked');
  assert.equal(await bookCreditAgain(server, 'invoice', { ...asked, posting: second!.posting, late: open }), 'booked');
  assert.equal((await listed()).total, 0);
  const booked = await run(`SELECT kind, posting_date::text AS date, coalesce(true_date, posting_date)::text AS true
    FROM postings WHERE state = 'pending' ORDER BY posting_date, kind`);
  assert.deepEqual(booked.map(Object.values), [['credit', '2026-05-01', '2026-04-03'], ['journal', '2026-05-01', '2026-04-02']]);
  assert.equal((await readJournals(server, mine)).length, 2);

  await refuse();
  const left = (await listed()).bookings.find(({ step }) => step === 'invoice_credit');
  const dealt = { ...asked, posting: left!.posting, note: 'Entered by hand' };
  assert.equal(await markDealt(server, dealt), 'dealt');
  assert.equal(await markDealt(server, dealt), 'dealt');
  const other = await markDealt(server, { ...dealt, note: 'Somewhere else' });
  assert.equal(typeof other === 'object' && other.refused[0].code, 'dealt_already');
  const gone = await bookCreditAgain(server, 'invoice', { ...asked, posting: left!.posting, late: {} });
  assert.equal(typeof gone === 'object' && gone.refused[0].code, 'dealt_already');
  assert.equal((await listed()).total, 1);

  const rewritten = { ...journal, id: randomUUID(), date: '2026-07-02' };
  await bookJournal(server, { tenant: mine, by, journal: rewritten, now, save: true });
  await refuse();
  const caller = { tenant: mine, user, now };
  const anew = { ...journal, id: randomUUID(), date: '2026-07-03' };
  const { total } = await listed();
  assert.equal('refused' in (await planJournal(server, caller, anew, {}, rewritten.id)), false);
  assert.equal((await listed()).total, total);
  const elsewhere = await submitJournal(server, null, { ...caller, tenant: randomUUID() }, anew, {}, rewritten.id);
  assert.equal('refused' in elsewhere && elsewhere.refused[0].code, 'dealt_already');
  const plain = { ...anew, id: randomUUID(), date: '2026-07-04' };
  assert.equal('refused' in (await submitJournal(server, null, caller, plain)), false);
  const ignored = await submitJournal(server, null, caller, plain, {}, rewritten.id);
  assert.equal('refused' in ignored && ignored.refused[0].code, 'journal_exists');
  assert.equal('refused' in (await submitJournal(server, null, caller, anew, {}, rewritten.id)), false);
  assert.equal('refused' in (await submitJournal(server, null, caller, anew, {}, rewritten.id)), false);
  assert.equal((await listed()).total, total - 1);
  const doubled = await submitJournal(server, null, caller, { ...anew, id: randomUUID() }, {}, rewritten.id);
  assert.equal('refused' in doubled && doubled.refused[0].code, 'dealt_already');

  await bookJournal(server, { tenant: mine, by, journal: { ...journal, id: randomUUID(), date: '2026-07-01' }, now, save: true });
  const [{ id: held }] = await run(`UPDATE postings SET state = 'conflicted' WHERE state = 'pending' RETURNING id`);
  const again = await bookJournalAgain(server, { ...asked, posting: held, late: {} });
  assert.equal(typeof again === 'object' && again.refused[0].code, 'dealt_already');

  const [bill, purchase] = [randomUUID(), { id: randomUUID(), number: 'CN-S', date: '2026-04-04', reason: 'Returned' }];
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ($1, $2, '800', 'x', 'liability', 'payable')`, [mine, randomUUID()]);
  await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ($1, $2, 'bill', 'B-1', 'Example Supplies', '2026-04-01', 'NZD')`, [mine, bill]);
  await run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT $1, $2, 1, id, 5000, 0, 5000 FROM accounts WHERE code = '429'`, [mine, bill]);
  const given = { ...purchase, received: '2026-04-06', lines: [{ line: 1, gross: '700' }] };
  assert.equal(await addCredit(server, mine, 'bill', bill, given, { by, now }), 'saved');
  await refuse();
  const supplied = (await listed()).bookings.find(({ step }) => step === 'bill_credit');
  const booking = { ...asked, posting: supplied!.posting, late: open };
  const stopped = await use('429', false);
  assert.ok('changed' in stopped && stopped.changed);
  assert.equal(await bookCreditAgain(server, 'bill', booking), 'booked');
  assert.deepEqual(
    await run(`SELECT c.credit_date::text AS date, p.true_date::text AS taken FROM credit_notes c
      JOIN postings p ON p.id = c.posting_id WHERE c.number = 'CN-S' AND p.state = 'pending'`),
    [{ date: '2026-04-04', taken: '2026-04-06' }],
  );
});

test('a refused payment of a booked sent invoice is booked again once, unless the invoice no longer owes it', async () => {
  const [mine, user, invoice] = [randomUUID(), randomUUID(), randomUUID()];
  const run = (text: string, values: unknown[] = []) =>
    server.withTenant(mine, async (client) => (await client.query(text, values)).rows);
  await run(`INSERT INTO books VALUES ($1, 'paid', 'NZ', 'NZD', 'UTC')`, [mine]);
  await run(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Owner', 'owner')`, [mine, user]);
  const accounts: Record<string, string> = {};
  for (const [code, type, role] of [
    ['610', 'asset', 'receivable'],
    ['200', 'income', 'sales'],
    ['820', 'liability', 'tax'],
    ['821', 'liability', 'tax_pending'],
    ['605', 'asset', 'gateway_clearing'],
  ]) {
    accounts[role!] = randomUUID();
    await run(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ($1, $2, $3, 'x', $4, $5)`, [mine, accounts[role!], code, type, role]);
  }
  await run(`INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
    VALUES ($1, 'card', 'NZD', $2, 'test', now())`, [mine, accounts['gateway_clearing']]);
  await run(`INSERT INTO sent_invoices (tenant_id, source_id) VALUES ($1, 's-1')`, [mine]);
  await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
    VALUES ($1, $2, 'invoice', 'INV-1', 'Example Ltd', '2026-04-01', 'NZD', 's-1')`, [mine, invoice]);
  await run(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    VALUES ($1, $2, 1, $3, 10000, 0, 10000)`, [mine, invoice, accounts['sales']]);
  const paid = async (id: string, amount: number) => {
    const posting = randomUUID();
    await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'payment', $3, '2026-04-02')`, [mine, posting, `acc:pay/${id}/1`]);
    await run(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
      VALUES ($1, 'card', $2, $3, $4, '2026-04-02', $5)`, [mine, id, invoice, posting, amount]);
    await run(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE id = $1`, [posting]);
    return posting;
  };
  const first = await paid('p-1', 4000);
  const sale = randomUUID();
  await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'invoice', sale_key('s-1'), '2026-04-01')`, [mine, sale]);
  await run(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE id = $1`, [sale]);

  const line = async () =>
    (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.find(({ posting }) => posting === first);
  assert.equal((await line())!.step, undefined);
  const asked = { tenant: mine, user, now: new Date('2026-07-20T00:00:00Z'), posting: first };
  const early = await bookPaymentAgain(server, 4, { ...asked, late: {} });
  assert.equal(typeof early === 'object' && early.refused[0].code, 'dealt_already');

  await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'invoice', sale_key('s-1'), '2026-04-01')`, [mine, randomUUID()]);
  assert.equal((await line())!.step, 'payment');
  const late = { lockedThrough: '2026-04-30' };
  const closed = await bookPaymentAgain(server, 4, { ...asked, late });
  assert.equal(typeof closed === 'object' && closed.refused[0].code, 'period_locked');
  assert.equal(await bookPaymentAgain(server, 4, { ...asked, tenant: randomUUID(), late: {} }).then((done) => typeof done === 'object' && done.refused[0].code), 'dealt_already');
  const open = () => bookPaymentAgain(server, 4, { ...asked, late: { ...late, bookOn: '2026-05-01' } });
  assert.deepEqual(await Promise.all([open(), open()]), ['booked', 'booked']);
  assert.equal(await line(), undefined);
  assert.equal(await server.withTenant(mine, (client) => countRefused(client, mine)), 0);
  const shown = await documentDetail(server, mine, 'invoice', invoice, () => true);
  assert.deepEqual(shown!.payments.map(({ amount }) => amount.amount), ['4000']);
  const [owing] = await run(everyOpenOn, [mine, '2026-05-31']);
  assert.deepEqual([owing!.paid, owing!.notBooked], ['4000', '0']);
  assert.deepEqual(
    await run(`SELECT p.posting_date::text AS date, p.true_date::text AS taken, i.amount::text AS amount
      FROM invoice_payments i JOIN postings p ON p.id = i.posting_id WHERE p.state = 'pending'`),
    [{ date: '2026-05-01', taken: '2026-04-02', amount: '4000' }],
  );
  const [item] = await listItems(server, mine);
  assert.deepEqual([item!.paid, item!.unbooked], ['4000', '0']);

  const second = await paid('p-2', 7000);
  const covered = (await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.find(({ posting }) => posting === second)!;
  assert.deepEqual([covered.canDeal, covered.action], [true, 'Try to book it, or mark it as dealt with if it is already entered.']);
  const over = await bookPaymentAgain(server, 4, { ...asked, posting: second, late: {} });
  assert.equal(typeof over === 'object' && over.refused[0].code, 'owes_less');
  const unbooked = async () => (await run(everyOpenOn, [mine, '2026-05-31']))[0]!.notBooked;
  assert.equal(await unbooked(), '7000');
  assert.equal(await markDealt(server, { ...asked, posting: second, note: 'entered by hand' }), 'dealt');
  assert.equal(await unbooked(), '0');
  assert.deepEqual((await listItems(server, mine))[0]!.unbooked, '0');
  const dealt = (await documentDetail(server, mine, 'invoice', invoice, () => true))!;
  assert.deepEqual(dealt.payments.filter(({ booked }) => booked === 'dealt').map(({ note }) => note), ['entered by hand']);
  assert.equal(dealt.notBooked.amount, '0');
  assert.equal((await run(everyOpenOn, [mine, '2026-05-31']))[0]!.paid, '4000');
  await run(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE external_id = sale_key('s-1') AND state = 'pending'`);
  const position = await server.withTenant(mine, (client) => heldAt(client, mine, '2026-05-31', 'XXX'));
  assert.deepEqual(position.flatMap((held) => (held.kind === 'receivable' ? [held.balance] : [])), [-4000n]);
  await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'invoice', sale_key('s-1'), '2026-04-01')`, [mine, randomUUID()]);

  const [{ id: rebooked }] = await run(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE state = 'pending' AND kind = 'payment' RETURNING id`);
  const { bookings } = await server.withTenant(mine, (client) => listRefused(client, mine));
  const whole = bookings.find(({ posting }) => posting === rebooked)!;
  assert.deepEqual([whole.canDeal, whole.action], [undefined, 'Try to book it.']);
  const owed = await markDealt(server, { ...asked, posting: rebooked, note: 'Entered by hand' });
  assert.equal(typeof owed === 'object' && owed.refused[0].code, 'still_owed');
  assert.equal(await bookPaymentAgain(server, 4, { ...asked, posting: rebooked, late: {} }), 'booked');
  const rest = await paid('p-3', 6000);
  const exact = await markDealt(server, { ...asked, posting: rest, note: 'Entered by hand' });
  assert.equal(typeof exact === 'object' && exact.refused[0].code, 'still_owed');
  assert.equal(await bookPaymentAgain(server, 4, { ...asked, posting: rest, late: {} }), 'booked');
  assert.equal(await server.withTenant(mine, (client) => countRefused(client, mine)), 0);
  assert.deepEqual(
    await run(`SELECT payment_id AS id, attempt FROM invoice_payments WHERE attempt > 1 ORDER BY payment_id, attempt`),
    [{ id: 'p-1', attempt: 2 }, { id: 'p-1', attempt: 3 }, { id: 'p-3', attempt: 2 }],
  );
});

const recorder = { by: { operator: 'tester' }, now: new Date('2025-05-01T00:00:00Z'), maxAgeDays: 4 };

async function withRefusal(state = 'refused', refusal = 'X', sale?: string) {
  const [theirs, posting, bank, upload, line] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const run = (text: string, values: unknown[] = []) =>
    server.withTenant(theirs, async (client) => (await client.query(text, values)).rows);
  await run(`INSERT INTO books VALUES ($1, $2, 'NZ', 'NZD', 'UTC')`, [theirs, theirs]);
  await run(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)`, [theirs]);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'x', 'asset')`, [theirs, bank]);
  await setTax(server, theirs, { from: '2024-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' }, recorder);
  await run(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ($1, $2, $2, 'x', 'NZD', '2024-04-01', '{}')`, [theirs, bank]);
  await run(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ($1, $2, $3, 'file', sha256('x'))`, [theirs, upload, bank]);
  await run(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id) VALUES ($1, $2, $3, $4)`, [theirs, line, bank, upload]);
  await run(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    VALUES ($1, $2, $3, 1, '2024-05-01', 100, 'NZD', 'x')`, [theirs, line, bank]);
  const attempt = async (number: number, id: string) => {
    await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'bank', $3, '2024-05-01')`,
      [theirs, id, `acc:bank/${line}/${number}`]);
    await run(`INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id) VALUES ($1, $2, $3, 1, $2)`, [theirs, id, line]);
  };
  if (sale) {
    await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'invoice', sale_key($3), '2024-05-01')`,
      [theirs, posting, sale]);
  } else await attempt(1, posting);
  if (state !== 'pending') await run('UPDATE postings SET state = $2, refusal = $3 WHERE id = $1', [posting, state, refusal]);
  const filed = async () => {
    const result = await markExternal(server, theirs, '2024-09-30', recorder);
    return 'id' in result ? 'filed' : result.refused[0]!.code;
  };
  return { run, filed, attempt, theirs, posting, line };
}

type Waiting = Awaited<ReturnType<typeof withRefusal>>;

test('a refusal that still waits for somebody, a conflict and a pending posting keep a period from being filed', async () => {
  for (const state of ['refused', 'conflicted', 'pending']) assert.equal(await (await withRefusal(state)).filed(), 'unsettled', state);
});

test('a period is filed once nobody needs to do anything about a refusal any more', async () => {
  const settled: Record<string, (waiting: Waiting) => Promise<unknown>> = {
    'marked as dealt with': async ({ run, theirs, posting }) => {
      const user = randomUUID();
      await run(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Owner', 'owner')`, [theirs, user]);
      await run(`INSERT INTO refused_dealt (tenant_id, posting_id, note, user_id, at) VALUES ($1, $2, 'entered', $3, now())`, [
        theirs, posting, user,
      ]);
    },
    'its line is excluded': ({ run, line }) => run(`UPDATE bank_lines SET excluded_reason = 'x' WHERE id = $1`, [line]),
    'its line is gone from the feed': ({ run, line }) => run('UPDATE bank_lines SET gone_at = now() WHERE id = $1', [line]),
    'its line is removed': ({ run, line }) => run('UPDATE bank_lines SET removed_at = now() WHERE id = $1', [line]),
    'its line is matched again under a later key': async ({ run, attempt }) => {
      const next = randomUUID();
      await attempt(3, next);
      await run(`UPDATE postings SET state = 'booked', entry_id = 'entry' WHERE id = $1`, [next]);
    },
    'the next attempt is booked': async ({ run, attempt }) => {
      const next = randomUUID();
      await attempt(2, next);
      await run(`UPDATE postings SET state = 'booked', entry_id = 'entry' WHERE id = $1`, [next]);
    },
  };
  for (const [way, settle] of Object.entries(settled)) {
    const waiting = await withRefusal();
    await settle(waiting);
    assert.equal(await waiting.filed(), 'filed', way);
  }
  const left = await withRefusal('refused', 'X', 'sent');
  await left.run(`INSERT INTO sent_invoices (tenant_id, source_id) VALUES ($1, 'sent')`, [left.theirs]);
  assert.equal(await left.filed(), 'unsettled');
  await left.run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id, removed_at)
    VALUES ($1, $2, 'invoice', 'INV-1', 'Example Ltd', '2024-05-01', 'NZD', 'sent', now())`, [left.theirs, randomUUID()]);
  assert.equal(await left.filed(), 'filed', 'its invoice is left out');
  for (const refusal of ['ABANDONED', 'REPLACED']) {
    assert.equal(await (await withRefusal('refused', refusal)).filed(), 'filed', refusal);
  }
});

test('a refused write-off of GST is off the list once the GST is written off again', async () => {
  const { run, filed, theirs, line } = await withRefusal();
  await run(`UPDATE bank_lines SET excluded_reason = 'x' WHERE id = $1`, [line]);
  const due = randomUUID();
  const write = async (number: number, state: string) => {
    const posting = randomUUID();
    await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ($1, $2, 'tax_writeoff', $3, '2024-05-01')`, [theirs, posting, `acc:writeoff/${due}/${number}`]);
    await run(`UPDATE postings SET state = $2, entry_id = CASE WHEN $2 = 'booked' THEN 'entry' END WHERE id = $1`, [posting, state]);
  };
  const listed = () => server.withTenant(theirs, async (client) => (await listRefused(client, theirs)).bookings.length);
  await write(1, 'refused');
  assert.deepEqual([await listed(), await filed()], [1, 'unsettled']);
  await write(2, 'booked');
  assert.deepEqual([await listed(), await filed()], [0, 'filed']);
});

test('a refused line is off the list and filing goes through once it is redone under its next or same key', async () => {
  for (const [kind, key, redone] of [
    ['opening', 'acc:opening/1', 'acc:opening/2'],
    ['reversal', 'acc:journal/x/void', 'acc:journal/x/void'],
  ] as const) {
    const { run, filed, theirs, line, posting: refusedLine } = await withRefusal();
    await run(`UPDATE bank_lines SET excluded_reason = 'x' WHERE id = $1`, [line]);
    const undone = kind === 'reversal' ? refusedLine : null;
    const listed = () => server.withTenant(theirs, async (client) => (await listRefused(client, theirs)).bookings.length);
    const insert = async (external: string, state: string) => {
      const posting = randomUUID();
      await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
        VALUES ($1, $2, $3, $4, '2024-05-01', $5)`, [theirs, posting, kind, external, undone]);
      await run(`UPDATE postings SET state = $2, entry_id = CASE WHEN $2 = 'booked' THEN 'entry' END WHERE id = $1`, [posting, state]);
    };
    await insert(key, 'refused');
    assert.equal(await listed(), 1, kind);
    await insert(redone, 'booked');
    assert.deepEqual([await listed(), await filed()], [0, 'filed'], kind);
  }
});

test('a later payment, refund or set-off on the same document leaves the refused one listed until somebody says it is dealt with', async () => {
  for (const [kind, key, later] of [
    ['paid_other', 'acc:paid/x/1', 'acc:paid/x/2'],
    ['refund', 'acc:refund/x/1', 'acc:refund/x/2'],
    ['set_off', 'acc:set-off/x/1', 'acc:set-off/x/2'],
    ['opening', 'acc:opening-added/1', 'acc:opening-added/1'],
    ['opening', 'acc:opening-added/1', undefined],
  ] as const) {
    const { run, filed, theirs, line } = await withRefusal();
    await run(`UPDATE bank_lines SET excluded_reason = 'x' WHERE id = $1`, [line]);
    const [refused, user] = [randomUUID(), randomUUID()];
    const insert = async (id: string, external: string) => {
      await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, $3, $4, '2024-05-01')`,
        [theirs, id, kind, external]);
      return id;
    };
    const settle = (id: string, state: string) =>
      run(`UPDATE postings SET state = $2, entry_id = CASE WHEN $2 = 'booked' THEN 'entry' END WHERE id = $1`, [id, state]);
    await insert(refused, key);
    await settle(refused, 'refused');
    const opening = { date: '2024-05-01', currency: 'NZD', lines: [] };
    const next = later
      ? await insert(randomUUID(), later)
      : await server.withTenant(theirs, (client) => insertOpening(client, theirs, opening, recorder.by, true));
    await settle(next, 'booked');
    if (!later) assert.deepEqual(await run('SELECT external_id AS key FROM postings WHERE id = $1', [next]), [{ key: 'acc:opening-added/2' }]);
    const listed = async () => (await server.withTenant(theirs, (client) => listRefused(client, theirs))).bookings;
    assert.deepEqual([(await listed()).map(({ canDeal, step }) => [canDeal, step]), await filed()], [[[true, undefined]], 'unsettled'], kind);
    await run(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Owner', 'owner')`, [theirs, user]);
    const asked = { tenant: theirs, posting: refused, note: 'recorded again', user, now: recorder.now };
    assert.equal(await markDealt(server, asked), 'dealt', kind);
    assert.deepEqual([await listed(), await filed()], [[], 'filed'], kind);
  }
});

test('a refused rounding cannot be marked as dealt with, and only a rounding is booked again as one', async () => {
  const { run, filed, theirs, line } = await withRefusal();
  await run(`UPDATE bank_lines SET excluded_reason = 'x' WHERE id = $1`, [line]);
  const user = randomUUID();
  await run(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Owner', 'owner')`, [theirs, user]);
  const insert = async (kind: string) => {
    const posting = randomUUID();
    await run(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, $3, $4, '2024-05-01')`,
      [theirs, posting, kind, posting]);
    await run(`UPDATE postings SET state = 'refused' WHERE id = $1`, [posting]);
    return posting;
  };
  const asked = async (kind: string) => ({ tenant: theirs, posting: await insert(kind), user, now: new Date(), note: 'entered', late: {} });
  const journal = await asked('journal');
  const booked = await bookRoundingAgain(server, journal);
  assert.equal(typeof booked !== 'string' && booked.refused[0]!.code, 'dealt_already');
  assert.equal(await markDealt(server, journal), 'dealt');
  const rounding = await asked('return');
  assert.equal(await filed(), 'unsettled');
  const dealt = await markDealt(server, rounding);
  assert.equal(typeof dealt !== 'string' && dealt.refused[0]!.code, 'book_again');
  assert.equal(await filed(), 'unsettled');
});

async function withRefusedBill() {
  const waiting = await withRefusal();
  const { run, theirs, line } = waiting;
  await run(`UPDATE bank_lines SET excluded_reason = 'x' WHERE id = $1`, [line]);
  const [document, posting, user] = [randomUUID(), randomUUID(), randomUUID()];
  await run(`INSERT INTO users (tenant_id, id, name, role) VALUES ($1, $2, 'Owner', 'owner')`, [theirs, user]);
  await run(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ($1, $2, 'bill', 'N-1', 'Example Ltd', '2024-05-01', 'NZD')`, [theirs, document]);
  await server.withTenant(theirs, async (client) => {
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'bill', $3, '2024-05-01')`,
      [theirs, posting, `acc:bill/${document}/1`]);
    await client.query(`INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      SELECT $1, $2, 1, id, 'debit', 100, 'NZD' FROM accounts WHERE tenant_id = $1 AND code = '100'`, [theirs, posting]);
  });
  await run(`UPDATE postings SET state = 'refused', refusal = 'X' WHERE id = $1`, [posting]);
  const listed = () => server.withTenant(theirs, async (client) => (await listRefused(client, theirs)).bookings);
  const asked = { tenant: theirs, posting, user, now: new Date('2024-10-01T00:00:00Z'), late: {} };
  return { ...waiting, document, posting, user, listed, asked };
}

test('a refused bill is booked again once, on the first open day when its own is closed', async () => {
  const { run, filed, theirs, posting, user, listed, asked } = await withRefusedBill();
  const [line] = await listed();
  assert.deepEqual([line!.step, line!.canDeal, await filed()], ['bill', undefined, 'unsettled']);
  const payable = async () => (await run(`SELECT FROM documents d WHERE d.tenant_id = $1 AND ${payableFromBank}`, [theirs])).length;
  assert.equal(await payable(), 0);
  const note = await markDealt(server, { tenant: theirs, posting, user, note: 'x', now: asked.now });
  assert.equal(note !== 'dealt' && note.refused[0]!.code, 'book_again');
  const stranger = await bookBillAgain(server, { ...asked, tenant: randomUUID() });
  assert.equal(stranger !== 'booked' && stranger.refused[0]!.code, 'dealt_already');
  const shut = await bookBillAgain(server, { ...asked, late: { lockedThrough: '2024-05-31' } });
  assert.deepEqual(shut !== 'booked' && [shut.refused[0]!.code, shut.refused[0]!.value], ['period_locked', '2024-06-01']);
  const late = { lockedThrough: '2024-05-31', bookOn: '2024-06-01' };
  assert.equal(await bookBillAgain(server, { ...asked, late }), 'booked');
  assert.equal(await bookBillAgain(server, asked), 'booked');
  const made = await run(`SELECT p.posting_date::text AS date, p.true_date::text AS dated, l.side, l.amount::int AS amount
    FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    WHERE p.tenant_id = $1 AND p.state = 'pending'`, [theirs]);
  assert.deepEqual(made, [{ date: '2024-06-01', dated: '2024-05-01', side: 'debit', amount: 100 }]);
  assert.deepEqual([await listed(), await filed(), await payable()], [[], 'unsettled', 1]);
  await run(`UPDATE postings SET state = 'booked', entry_id = 'entry' WHERE state = 'pending'`);
  assert.equal(await filed(), 'filed');
});

test('a refused bill that was voided is off the list and does not keep a period from being filed', async () => {
  const { run, filed, theirs, document, listed, asked } = await withRefusedBill();
  assert.equal(await filed(), 'unsettled');
  await run(`INSERT INTO document_voids (tenant_id, document_id, reason, voided_at) VALUES ($1, $2, 'x', now())`, [theirs, document]);
  await run('UPDATE documents SET removed_at = now() WHERE id = $1', [document]);
  assert.deepEqual(await listed(), []);
  const again = await bookBillAgain(server, asked);
  assert.equal(again !== 'booked' && again.refused[0]!.code, 'dealt_already');
  assert.equal(await filed(), 'filed');
});
