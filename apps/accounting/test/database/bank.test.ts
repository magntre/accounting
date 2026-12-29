import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { addBankAccount, bankAccounts, setCanOwe } from '../../src/bank/accounts.ts';
import { heldAt } from '../../src/reports/fx-position.ts';
import { bankBalances } from '../../src/bank/balances.ts';
import { decideHeld, heldCandidates } from '../../src/bank/held.ts';
import { markLine, removeUpload } from '../../src/bank/lines.ts';
import { bankUploadList } from '../../src/bank/uploads.ts';
import { placeOf } from '../../src/bank/pages.ts';
import { invoicesOpen, liveMatch, planCoding, planDigest, saveCoding } from '../../src/bank/coding.ts';
import { planConversion, saveConversion } from '../../src/bank/conversion.ts';
import { digestOf } from '../../../../libs/assistant-access/src/store.ts';
import { confirmProposal } from '../../src/assistants/deciding.ts';
import { prepareConversion, prepareProposal } from '../../src/assistants/proposals.ts';
import { assistantStore } from '../../src/assistants/store.ts';
import { waitingProposals } from '../../src/assistants/waiting.ts';
import { conversionSides, shownConversion, submitConversion } from '../../src/bank/conversion-screen.ts';
import { codingChoices } from '../../src/bank/choices.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { lineCoding, shownPlan, submitUndo } from '../../src/bank/submit-coding.ts';
import { submitOpening } from '../../src/books/submit-opening.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { openingEntry } from '../../src/books/views.ts';
import { linePage, linesById } from '../../src/bank/views.ts';
import { planAddition, saveAddition } from '../../src/books/opening-add.ts';
import { corrections, planCorrection, saveCorrection } from '../../src/books/opening-correction.ts';
import { planOpening, saveOpening, type Opening } from '../../src/books/opening-balances.ts';
import { gate } from '../../../../libs/signin/src/web/limits.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { linesNotCoded } from '../../src/reports/not-coded.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { postedByEntry } from '../../src/reports/reports.ts';
import { firstOpening } from '../../src/reports/profit-and-loss.ts';
import { fxPosition } from '../../src/reports/fx-position.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs] = [randomUUID(), randomUUID()];
const mapping = { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee'] };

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

async function command(line: string, input = '', tenant = mine): Promise<[number, string]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: async () => Buffer.from(input),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not serve')),
    stopSignal: () => AbortSignal.abort(),
  };
  const code = await run([...line.split(' '), '--tenant', tenant], {}, output, host);
  return [code, lines.join('\n')];
}

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs]) {
    await server.withTenant(tenant, async (client) => {
      await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [tenant]);
      await client.query("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'Bank', 'asset')", [
        tenant,
        randomUUID(),
      ]);
    });
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

const plain = (_: string, value: unknown) => (typeof value === 'bigint' ? String(value) : value);

test('a bank account is added, listed and reads a file, for its own tenant only', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.deepEqual(await command(add, JSON.stringify(mapping)), [
    exit.done,
    'the bank account is added: lines from 2026-04-01',
  ]);
  assert.equal((await command(add, JSON.stringify(mapping)))[0], exit.refusedInput);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'bank_account_added'")).length, 1);
  assert.deepEqual(await command('bank list'), [exit.done, '100 NZD from 2026-04-01 - Cheque']);
  assert.deepEqual(await command('bank list', '', theirs), [exit.done, 'there are no bank accounts']);

  const skipping = JSON.stringify({ ...mapping, skip: 1 });
  assert.equal((await command('bank mapping --account 100', skipping))[0], exit.done);
  const file = 'Statement\nDate,Amount,Payee\n02/04/2026,-5.00,Shop';
  assert.deepEqual(await command('bank import --account 100', file), [
    exit.done,
    'row 3: new: 2026-04-02 -5.00 NZD Shop\nlines: 1; left out: 0 of zero, 0 before the first date\nnothing is written; --save stores 1 lines',
  ]);
  assert.equal((await command('bank import --account 100', file, theirs))[0], exit.refusedInput);
  assert.equal((await command('bank mapping --account 100', skipping, theirs))[0], exit.refusedInput);

  const [{ id }] = await bankAccounts(server, mine);
  const written = await inTenant(`SELECT action FROM events WHERE subject = '${id}' ORDER BY action`);
  assert.deepEqual(written.map(({ action }) => action), ['bank_account_added', 'bank_mapping_changed']);
  assert.deepEqual(await bankAccounts(server, theirs), []);
  const listed = await bankBalances(server, null, mine, new Date());
  assert.deepEqual(listed.balances, [{ id, books: null, bank: null, pulledAt: null }]);
  assert.deepEqual((await bankBalances(server, null, theirs, new Date())).balances, []);
  await assert.rejects(inTenant("UPDATE bank_accounts SET label = 'x'"), /permission denied/);
  await assert.rejects(inTenant('DELETE FROM bank_accounts'), /permission denied/);
  const [{ id: theirAccount }] = await inTenant('SELECT id FROM accounts', theirs);
  const insert = (tenant: string) =>
    inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
      VALUES ('${tenant}', gen_random_uuid(), '${theirAccount}', 'x', 'NZD', '2026-04-01', '{}')`);
  await assert.rejects(insert(theirs), /row-level security/);
  await assert.rejects(insert(mine), /foreign key/);
  const opening = (date: string) => ({ date, currency: 'NZD', lines: [] }) as unknown as Opening;
  for (const date of ['2026-04-01', '2026-03-15']) {
    const unfitting = await saveOpening(server, mine, opening(date), { operator: 'operator' });
    assert.ok(typeof unfitting !== 'string', date);
    assert.equal(unfitting.refused[0].code, 'bank_first_date');
  }
  const bytes = Buffer.from('code,debit,credit\n100,1.00,');
  const checked = await planOpening(server, mine, { date: '2026-04-01', bytes, now: new Date() });
  assert.ok('refused' in checked);
  assert.equal(checked.refused[0].code, 'bank_first_date');
  const fitting = await saveOpening(server, mine, opening('2026-03-31'), { operator: 'operator' });
  assert.ok(typeof fitting === 'string' || !('refused' in fitting), JSON.stringify(fitting));
  await connected('postgres', async (client) => {
    await assert.rejects(client.query('DELETE FROM bank_accounts'), /not allowed/);
    await assert.rejects(client.query('TRUNCATE bank_accounts CASCADE'), /not allowed/);
    for (const change of ["first_date = '2026-01-01'", "label = 'x'", 'account_id = gen_random_uuid()']) {
      await assert.rejects(client.query(`UPDATE bank_accounts SET ${change} WHERE id = $1`, [id]), /only the mapping/);
    }
  });
});

test('a foreign currency account takes its lines in that currency and carries the money at its value', async () => {
  const [tenant, account, posting, refused] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES
      ('${tenant}', '${account}', '190', 'Dollars', 'asset'), ('${tenant}', gen_random_uuid(), '191', 'Used', 'asset'),
      ('${tenant}', gen_random_uuid(), '192', 'Refused only', 'asset')`);
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${posting}', 'journal', 'acc:journal/used', '2026-04-01')`);
    await client.query(`INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      SELECT '${tenant}', '${posting}', 1, id, 'debit', 100, 'NZD' FROM accounts WHERE code = '191'`);
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${tenant}', '${refused}', 'journal', 'acc:journal/refused', '2026-04-01')`);
    await client.query(`INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
      SELECT '${tenant}', '${refused}', 1, id, 'debit', 100, 'NZD' FROM accounts WHERE code = '192'`);
    await client.query(`UPDATE postings SET state = 'refused' WHERE id = '${refused}'`);
  });
  const add = (code: string) => command(`bank add --account ${code} --label D --currency USD --first-date 2026-04-01`, JSON.stringify(mapping), tenant);
  const [refusedAdd, why] = await add('191');
  assert.deepEqual([refusedAdd, why.includes('has postings')], [exit.refusedInput, true], why);
  assert.equal((await add('190'))[0], exit.done);
  assert.equal((await add('192'))[0], exit.done);

  const file = 'Date,Amount,Payee\n02/04/2026,-5.00,Shop\n01/04/2026,8.00,Client';
  assert.equal((await command('bank import --account 190 --save', file, tenant))[0], exit.done);
  const lines = await inTenant(`SELECT line_id AS line, v.currency FROM bank_line_versions v
    JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
    WHERE b.account_id = '${account}' ORDER BY v.line_date`, tenant);
  assert.deepEqual(lines.map(({ currency }) => currency), ['USD', 'USD']);
  const [client, shop] = lines.map(({ line }) => line as string);
  const who = { by: { operator: 'tester' }, now: new Date(), maxAgeDays: 4 };
  const parts = [{ account: '400', amount: '-5.00' }];
  const spend = (seen?: string) => saveCoding(server, tenant, shop, parts, { ...who, seen });
  const settle = (id: string) => postingStore(server, tenant).settle(id, { state: 'booked', entryId: id });
  const refusalOf = (result: object) => ('refused' in result ? (result.refused as { code: string }[])[0].code : undefined);
  const movements = () => inTenant(`SELECT sum(foreign_amount)::int AS usd, sum(home_amount)::int AS nzd FROM money_movements m
    JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id WHERE p.state <> 'refused'`, tenant);

  assert.equal(refusalOf(await spend()), 'no_role');
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
    ('${tenant}', gen_random_uuid(), '400', 'Costs', 'expense', NULL), ('${tenant}', gen_random_uuid(), '200', 'Sales', 'income', NULL),
    ('${tenant}', gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing'),
    ('${tenant}', gen_random_uuid(), '840', 'Exchange', 'expense', 'fx_result')`, tenant);
  assert.equal(refusalOf(await spend()), 'no_rate');
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'tester', 'USD', '2026-04-01', 1, 1.5, 'home_per_foreign', 'typed'),
      ('${tenant}', 'tester', 'USD', '2026-04-02', 1, 1.6, 'home_per_foreign', 'typed')`, tenant);
  assert.equal(refusalOf(await spend()), 'overdrawn');
  const received = await saveCoding(server, tenant, client, [{ account: '200', amount: '8.00' }], who);
  assert.ok('id' in received, JSON.stringify(received));
  assert.equal(refusalOf(await spend()), 'unsettled');
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n01/04/2026,-2.00,Same', tenant);
  const [{ line: same }] = await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = -200`, tenant);
  const sameDay = () => planCoding(server, tenant, same as string, [{ account: '400', amount: '-2.00' }], 4);
  assert.equal(refusalOf(await sameDay()), 'unsettled');
  await settle(received.id);
  const shown = await planCoding(server, tenant, shop, parts, 4);
  assert.ok('lines' in shown);
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'tester', 'USD', '2026-04-02', 2, 1.7, 'home_per_foreign', 'typed')`, tenant);
  assert.equal(refusalOf(await spend(planDigest(shop, shown))), 'plan_changed');
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'tester', 'USD', '2026-04-02', 3, 1.6, 'home_per_foreign', 'typed')`, tenant);
  const lost = await spend();
  assert.ok('id' in lost, JSON.stringify(lost));
  await postingStore(server, tenant).settle(lost.id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const about = { contact: { name: 'Example Supplies' }, note: 'paper' };
  const named = await planCoding(server, tenant, shop, parts, 4, about);
  assert.ok('lines' in named);
  const answered = await shownPlan(server, { tenant, line: shop, parts, maxAgeDays: 4 });
  assert.ok('entry' in answered);
  assert.deepEqual(answered.rate, { quoted: '1.6', quote: 'home_per_foreign', date: '2026-04-02', source: 'typed' });
  const spent = await saveCoding(server, tenant, shop, parts, { ...who, seen: planDigest(shop, named) }, about);
  assert.ok('id' in spent, JSON.stringify(spent));
  const submitted = await submitUndo(server, { tenant, user: randomUUID(), line: client, key: received.key });
  assert.equal(refusalOf(submitted!), 'spent');
  await settle(spent.id);
  const posted = (await postedByEntry(server, tenant, [{ entry_id: spent.id }])).get(spent.id);
  assert.deepEqual([posted?.contact, posted?.note], ['Example Supplies', 'paper']);
  const booked = await inTenant(`SELECT concat_ws(' ', a.code, l.side, l.amount, l.currency) AS line FROM posting_lines l
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE l.posting_id = '${spent.id}' ORDER BY l.position`, tenant);
  assert.deepEqual(booked.map(({ line }) => line), [
    '190 credit 500 USD',
    '830 debit 500 USD',
    '830 credit 750 NZD',
    '400 debit 800 NZD',
    '840 credit 50 NZD',
  ]);
  assert.deepEqual(await movements(), [{ usd: 300, nzd: 450 }]);
  const rated = await inTenant(`SELECT concat_ws(' ', rate_quoted::float, rate_quote, rate_date, rate_source) AS rate
    FROM money_movements WHERE posting_id = '${spent.id}'`, tenant);
  assert.deepEqual(rated, [{ rate: '1.6 home_per_foreign 2026-04-02 typed' }]);
  for (const [rate, broken] of [
    [`0, 'home_per_foreign', '2026-04-02', 'typed'`, /money_movements_rate_quoted_check/],
    [`1.6, 'backwards', '2026-04-02', 'typed'`, /money_movements_rate_quote_check/],
    [`1.6, 'home_per_foreign', '2026-04-02', ''`, /money_movements_rate_source_check/],
    [`1.6, 'home_per_foreign', NULL, 'typed'`, /money_movements_rate"/],
  ] as const) {
    await assert.rejects(inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on,
        foreign_amount, home_amount, rate_quoted, rate_quote, rate_date, rate_source)
      SELECT tenant_id, '${spent.id}', id, 'USD', '2026-04-02', 1, 1, ${rate} FROM accounts WHERE code = '400'`, tenant), broken);
  }

  const backdated = await saveCoding(server, tenant, same as string, [{ account: '400', amount: '-2.00' }], who);
  assert.ok('id' in backdated, JSON.stringify(backdated));
  const [, listing] = await command('bank lines --account 190', '', tenant);
  assert.deepEqual(listing.split('\n').filter((row) => row.includes('taken out')).map((row) => row.split(' ')[0]), [same]);
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n02/04/2026,-1.00,Level', tenant);
  const [{ line: level }] = await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = -100`, tenant);
  const sameDate = await saveCoding(server, tenant, level as string, [{ account: '400', amount: '-1.00' }], who);
  assert.ok('id' in sameDate, JSON.stringify(sameDate));
  const marked = await linesById(server, tenant, [same as string, level as string, shop, client]);
  assert.deepEqual(marked.filter((line) => line.late).map((line) => line.id), [same]);
  for (const { id } of [sameDate, backdated]) await postingStore(server, tenant).settle(id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.deepEqual((await linesById(server, tenant, [same as string])).map((line) => line.late), [false]);

  const undo = async (key: string) => {
    const original = await planReversal(server, tenant, key);
    assert.ok(!('refused' in original));
    return saveReversal(server, tenant, original);
  };
  assert.equal(refusalOf((await undo(received.key)) as object), 'spent');
  const [undoRefused, spentSaid] = await command(`bank undo --line ${client} --book`, '', tenant);
  assert.deepEqual([undoRefused, spentSaid.includes('paid out')], [exit.refusedInput, true], spentSaid);
  const back = await undo(spent.key);
  assert.equal(typeof back, 'string');
  assert.deepEqual(await inTenant(`SELECT concat_ws(' ', rate_quoted::float, rate_quote, rate_date, rate_source) AS rate
    FROM money_movements WHERE posting_id = '${back}'`, tenant), rated);
  assert.equal(refusalOf((await undo(received.key)) as object), 'spent');
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n03/04/2026,-3.00,Fee', tenant);
  const [{ line: fee }] = await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = -300`, tenant);
  const feeWithin = (days: number) => planCoding(server, tenant, fee as string, [{ account: '400', amount: '-3.00' }], days);
  assert.equal(refusalOf(await feeWithin(0)), 'no_rate');
  assert.equal(refusalOf(await feeWithin(1)), 'unsettled');
  assert.ok('lines' in (await sameDay()));
  await settle(back as string);
  const afterUndo = await saveCoding(server, tenant, same as string, [{ account: '400', amount: '-2.00' }], who);
  assert.ok('id' in afterUndo, JSON.stringify(afterUndo));
  assert.deepEqual((await linesById(server, tenant, [same as string])).map((line) => line.late), [false]);
  await postingStore(server, tenant).settle(afterUndo.id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.equal(typeof (await undo(received.key)), 'string');
  assert.deepEqual(await movements(), [{ usd: 0, nzd: 0 }]);
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n02/04/2026,4.00,Clash', tenant);
  const [{ line: clash }] = await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = 400`, tenant);
  const clashed = await saveCoding(server, tenant, clash as string, [{ account: '200', amount: '4.00' }], who);
  assert.ok('id' in clashed, JSON.stringify(clashed));
  await postingStore(server, tenant).settle(clashed.id, { state: 'conflicted', entryId: 'held' });
  assert.equal(refusalOf(await feeWithin(4)), 'overdrawn');

  const uncounted = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
    VALUES ('${tenant}', '${uncounted[0]}', 'journal', 'acc:journal/held', '2026-04-03', NULL),
      ('${tenant}', '${uncounted[1]}', 'reversal', 'acc:journal/back', '2026-04-03', '${posting}')`, tenant);
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE id = '${uncounted[0]}'`, tenant);
  for (const id of uncounted) {
    await inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
      SELECT tenant_id, '${id}', id, 'USD', '2026-04-03', -1, -1 FROM accounts WHERE code = '190'`, tenant);
  }
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n02/04/2026,6.00,Later', tenant);
  const [{ line: later }] = await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = 600`, tenant);
  const counted = await saveCoding(server, tenant, later as string, [{ account: '200', amount: '6.00' }], who);
  assert.ok('id' in counted, JSON.stringify(counted));
  assert.deepEqual((await linesById(server, tenant, [later as string])).map((line) => line.late), [false]);

  const opening = { date: '2026-03-31', currency: 'NZD', lines: [{ account, side: 'debit', amount: 100n }] } as unknown as Opening;
  const refusedOpening = await saveOpening(server, tenant, opening, { operator: 'operator' });
  assert.ok(typeof refusedOpening !== 'string');
  assert.equal(refusedOpening.refused[0].code, 'currency');
});

test('an opening balance in another currency is posted with its movement, and both are reversed', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
      ('${tenant}', gen_random_uuid(), '190', 'Dollars', 'asset', NULL),
      ('${tenant}', gen_random_uuid(), '610', 'Owed', 'asset', 'receivable'),
      ('${tenant}', gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing'),
      ('${tenant}', gen_random_uuid(), '970', 'Opening', 'equity', 'opening_balances')`);
  });
  const add = 'bank add --account 190 --label D --currency USD --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), tenant))[0], exit.done);
  const bytes = Buffer.from('code,debit,credit,currency,home_value\n190,1000.00,,USD,1600.00\n610,100.00,,USD,170.00');
  const plan = await planOpening(server, tenant, { date: '2026-03-31', bytes, now: new Date() });
  assert.ok(!('refused' in plan));
  const [, said] = await command('opening-balances --date 2026-03-31', bytes.toString(), tenant);
  assert.match(said, /190: 1000\.00 USD, carried at 1600\.00 NZD/);
  const submission = { tenant, user: 'user', date: '2026-03-31', bytes, difference: undefined, dryRun: true };
  const shown = await submitOpening(server, null, submission);
  assert.ok('lines' in shown);
  assert.deepEqual(shown.lines[0], {
    code: '190', side: 'debit', amount: { amount: '100000', currency: 'USD' }, home: { amount: '160000', currency: 'NZD' },
  });
  const id = await saveOpening(server, tenant, plan, { operator: 'operator' });
  assert.ok(typeof id === 'string', JSON.stringify(id));
  assert.equal(await saveOpening(server, tenant, plan, { operator: 'operator' }), id);
  assert.deepEqual((await openingEntry(server, tenant))?.lines.map(({ home }) => home?.amount), ['160000', '17000', undefined, undefined, undefined, undefined, undefined]);
  const revalued = { ...plan, lines: plan.lines.map((line) => (line.held ? { ...line, held: { ...line.held, home: 1n } } : line)) };
  const other = await saveOpening(server, tenant, revalued, { operator: 'operator' });
  assert.equal(typeof other === 'string' ? other : other.refused[0].code, 'opening_exists');
  const held = () => inTenant(`SELECT sum(foreign_amount)::int AS usd, sum(home_amount)::int AS nzd FROM money_movements`, tenant);
  assert.deepEqual(await held(), [{ usd: 100000, nzd: 160000 }]);
  const early = await fxPosition(server, tenant, '2026-03-30', 4);
  assert.equal('refused' in early && early.refused[0].code, 'before_opening');
  const unrated = await fxPosition(server, tenant, '2026-03-31', 4);
  assert.equal('refused' in unrated && unrated.refused[0].code, 'no_rate');
  await server.withTenant(tenant, (client) => client.query(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'tester', 'USD', '2026-03-31', 1, 1.8, 'home_per_foreign', 'typed')`));
  const position = await fxPosition(server, tenant, '2026-03-31', 4);
  assert.ok(!('refused' in position), JSON.stringify(position));
  assert.deepEqual(position.rows.map(({ code, carried, difference }) => [code, carried.amount, difference.amount]), [['190', '160000', '20000']]);
  await postingStore(server, tenant).settle(id, { state: 'booked', entryId: 'opened' });
  const original = await planReversal(server, tenant, 'acc:opening/1');
  assert.ok(!('refused' in original), JSON.stringify(original));
  assert.equal(typeof (await saveReversal(server, tenant, original)), 'string');
  assert.deepEqual(await held(), [{ usd: 0, nzd: 0 }]);
});

test('foreign balances are added to books opened in home money, and the first entry stays the opening entry', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
      ('${tenant}', gen_random_uuid(), '190', 'Dollars', 'asset', NULL),
      ('${tenant}', gen_random_uuid(), '610', 'Owed', 'asset', 'receivable'),
      ('${tenant}', gen_random_uuid(), '620', 'Gateway', 'asset', 'gateway_clearing'),
      ('${tenant}', gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing'),
      ('${tenant}', gen_random_uuid(), '970', 'Opening', 'equity', 'opening_balances')`);
  });
  const added = Buffer.from('code,debit,credit,currency,home_value\n190,1000.00,,USD,1600.00\n610,100.00,,USD,170.00');
  const early = await planAddition(server, tenant, Buffer.from('code,debit,credit,currency,home_value\n610,100.00,,USD,170.00'));
  assert.equal('refused' in early && early.refused[0].code, 'no_opening');
  const bytes = Buffer.from('code,debit,credit\n610,50.00,');
  const first = await planOpening(server, tenant, { date: '2026-03-31', bytes, now: new Date() });
  assert.ok(!('refused' in first));
  const base = await saveOpening(server, tenant, first, { operator: 'operator' });
  assert.ok(typeof base === 'string');
  const add = 'bank add --account 190 --label D --currency USD --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), tenant))[0], exit.done);
  const waiting = await planAddition(server, tenant, added);
  assert.equal('refused' in waiting && waiting.refused[0].code, 'no_opening');
  await postingStore(server, tenant).settle(base, { state: 'booked', entryId: 'opened' });
  assert.match((await command('opening add', added.toString(), tenant))[1], /190: 1000\.00 USD, carried at 1600\.00 NZD/);
  assert.equal((await inTenant("SELECT FROM postings WHERE kind = 'opening'", tenant)).length, 1);
  const nothing = await planAddition(server, tenant, Buffer.from('code,debit,credit,currency,home_value\n'));
  assert.equal('refused' in nothing && nothing.refused[0].code, 'nothing_to_book');
  const addition = await planAddition(server, tenant, added);
  assert.ok(!('refused' in addition), JSON.stringify(addition, plain));
  assert.deepEqual([addition.date, addition.difference], ['2026-03-31', 177000n]);
  const redated = await saveAddition(server, tenant, { ...addition, date: '2026-03-30' }, { operator: 'operator' });
  assert.equal(typeof redated === 'string' ? redated : redated.refused[0].code, 'opening_exists');
  const id = await saveAddition(server, tenant, addition, { operator: 'operator' });
  assert.ok(typeof id === 'string', JSON.stringify(id));
  assert.equal(await saveAddition(server, tenant, addition, { operator: 'operator' }), id);
  const more = await planAddition(server, tenant, Buffer.from(added.toString().replace('1000.00', '900.00')));
  assert.deepEqual('refused' in more && more.refused.map(({ code }) => code), ['opened', 'opened']);
  const stale = await saveAddition(server, tenant, { ...addition, lines: addition.lines.slice(0, 3) }, { operator: 'operator' });
  assert.equal(typeof stale === 'string' ? stale : stale.refused[0].code, 'opened');
  assert.equal(await saveOpening(server, tenant, first, { operator: 'operator' }), base);
  assert.deepEqual((await openingEntry(server, tenant))?.lines.map(({ code }) => code), ['610', '970']);
  assert.deepEqual(await server.withTenant(tenant, (client) => firstOpening(client, tenant)), { date: '2026-03-31', profit: false });
  assert.deepEqual(await inTenant('SELECT foreign_amount::int AS usd, home_amount::int AS nzd FROM money_movements', tenant), [
    { usd: 100000, nzd: 160000 },
  ]);
  const other = await planAddition(server, tenant, Buffer.from('code,debit,credit,currency,home_value\n620,10.00,,EUR,19.00'));
  assert.ok(!('refused' in other), JSON.stringify(other, plain));
  assert.equal(typeof (await saveAddition(server, tenant, other, { operator: 'operator' })), 'string');
  await postingStore(server, tenant).settle(id, { state: 'refused', refusal: 'no' });
  const retried = await saveAddition(server, tenant, addition, { operator: 'operator' });
  assert.ok(typeof retried === 'string', JSON.stringify(retried));
  await postingStore(server, tenant).settle(retried, { state: 'booked', entryId: 'added' });
  const undone = await planReversal(server, tenant, 'acc:opening-added/3');
  assert.ok(!('refused' in undone), JSON.stringify(undone));
  const freed = await saveReversal(server, tenant, undone);
  assert.ok(typeof freed === 'string');
  await postingStore(server, tenant).settle(freed, { state: 'booked', entryId: 'freed' });
  const anew = await planAddition(server, tenant, added);
  assert.ok(!('refused' in anew), JSON.stringify(anew, plain));
  assert.equal(typeof (await saveAddition(server, tenant, anew, { operator: 'operator' })), 'string');
  const original = await planReversal(server, tenant, 'acc:opening/1');
  assert.ok(!('refused' in original), JSON.stringify(original));
  const reversal = await saveReversal(server, tenant, original);
  assert.ok(typeof reversal === 'string');
  const halfway = await planAddition(server, tenant, added);
  assert.equal('refused' in halfway && halfway.refused[0].code, 'reversal_pending');
  await postingStore(server, tenant).settle(reversal, { state: 'booked', entryId: 'reversed' });
  const again = await saveOpening(server, tenant, first, { operator: 'operator' });
  assert.equal(typeof again === 'string' ? again : again.refused[0].code, 'opening_added');
  const orphaned = await planAddition(server, tenant, added);
  assert.equal('refused' in orphaned && orphaned.refused[0].code, 'no_opening');
  assert.equal(await server.withTenant(tenant, (client) => firstOpening(client, tenant)), undefined);
});

test('opening balances are corrected in one step, and only where nothing booked since rests on what changes', async () => {
  const tenant = randomUUID();
  const user = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
      ('${tenant}', gen_random_uuid(), '100', 'Cheque', 'asset', NULL), ('${tenant}', gen_random_uuid(), '190', 'Dollars', 'asset', NULL),
      ('${tenant}', gen_random_uuid(), '200', 'Sales', 'income', NULL), ('${tenant}', gen_random_uuid(), '610', 'Owed', 'asset', 'receivable'),
      ('${tenant}', gen_random_uuid(), '620', 'Gateway', 'asset', 'gateway_clearing'),
      ('${tenant}', gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing'),
      ('${tenant}', gen_random_uuid(), '840', 'Exchange', 'expense', 'fx_result'),
      ('${tenant}', gen_random_uuid(), '970', 'Opening', 'equity', 'opening_balances')`);
    await client.query(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Owner')`);
    await client.query(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
      VALUES ('${tenant}', 'tester', 'USD', '2026-04-01', 1, 1.6, 'home_per_foreign', 'typed')`);
  });
  for (const [code, extra] of [['100', ''], ['190', ' --currency USD']] as const) {
    await command(`bank add --account ${code} --label ${code} --first-date 2026-04-01${extra}`, JSON.stringify(mapping), tenant);
  }
  const settle = (id: string) => postingStore(server, tenant).settle(id, { state: 'booked', entryId: id });
  const asked = (rows: string) => ({
    date: '2026-03-31', bytes: Buffer.from(`code,debit,credit,currency,home_value\n${rows}`), now: new Date(), late: {},
  });
  const booked = '100,50.00,,,\n190,1000.00,,USD,1600.00\n610,20.00,,,\n620,15.00,,,';
  const first = await planOpening(server, tenant, asked(booked));
  assert.ok(!('refused' in first), JSON.stringify(first, plain));
  const opening = await saveOpening(server, tenant, first, { operator: 'operator' });
  assert.ok(typeof opening === 'string');
  await settle(opening);
  await command('bank import --account 100 --save', 'Date,Amount,Payee\n05/04/2026,13.16,Payout', tenant);
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n02/04/2026,8.00,Client', tenant);
  const lineOf = async (amount: number) =>
    (await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = ${amount}`, tenant))[0].line as string;
  const who = { by: { operator: 'tester' }, now: new Date(), maxAgeDays: 4 };
  const code = async (line: number, part: Parameters<typeof saveCoding>[3][number]) => {
    const saved = await saveCoding(server, tenant, await lineOf(line), [part], who);
    assert.ok('id' in saved, JSON.stringify(saved));
    await settle(saved.id);
    return saved;
  };
  const dayBefore = { ...asked(booked), date: '2026-03-30' };
  const early = await planCorrection(server, tenant, dayBefore);
  assert.equal('refused' in early && early.refused[0].code, 'bank_first_date');
  await code(800, { account: '200', amount: '8.00' });
  const redated = await planCorrection(server, tenant, dayBefore);
  assert.equal('refused' in redated && redated.refused[0].code, 'date_booked_since');
  const payout = await code(1316, { account: '620', amount: '13.16' });

  const dollars = await planCorrection(server, tenant, asked(booked.replace('1000.00', '900.00')));
  assert.deepEqual('refused' in dollars && dollars.refused.map(({ code, value }) => [code, value]), [['rests_on_it', '190 bank line']]);
  const inDollars = asked(booked.replace('620,15.00,,,', '620,10.00,,USD,15.00'));
  const rested = await planCorrection(server, tenant, inDollars);
  assert.deepEqual('refused' in rested && rested.refused.map(({ code, value, on }) => [code, value, on]), [
    ['rests_on_it', '620 bank line', '2026-04-05'],
  ]);
  const undone = await planReversal(server, tenant, payout.key);
  assert.ok(!('refused' in undone));
  await settle((await saveReversal(server, tenant, undone)) as string);
  const plan = await planCorrection(server, tenant, inDollars);
  assert.ok(!('refused' in plan), JSON.stringify(plan));
  assert.deepEqual(plan.changes.map(({ code, after }) => [code, after.amount, after.currency]), [
    ['620', '0', 'NZD'], ['620', '1000', 'USD'],
  ]);

  const later = () => inTenant(`SELECT m.foreign_amount::int AS usd, m.home_amount::int AS nzd FROM money_movements m
    JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id WHERE p.kind = 'bank' ORDER BY 1`, tenant);
  const before = await later();
  const correction = { ...inDollars, reason: 'the gateway held dollars', user };
  const stale = await saveCorrection(server, tenant, { ...correction, replaces: randomUUID() });
  assert.equal(typeof stale === 'string' ? stale : stale.refused[0].code, 'opening_changed');
  await inTenant(`INSERT INTO book_closes (tenant_id, seq, from_date, to_date, user_id) VALUES ('${tenant}', 1, NULL, '2026-03-31', '${user}')`, tenant);
  const shut = await saveCorrection(server, tenant, { ...correction, replaces: plan.replaces });
  assert.equal(typeof shut === 'string' ? shut : shut.refused[0].code, 'period_locked');
  await inTenant(`INSERT INTO book_closes (tenant_id, seq, from_date, to_date, user_id) VALUES ('${tenant}', 2, '2026-03-31', NULL, '${user}')`, tenant);
  const corrected = await saveCorrection(server, tenant, { ...correction, replaces: plan.replaces });
  assert.ok(typeof corrected === 'string', JSON.stringify(corrected));
  assert.deepEqual(await later(), before);
  const waiting = await planCorrection(server, tenant, inDollars);
  assert.equal('refused' in waiting && waiting.refused[0].code, 'reversal_pending');
  const entries = await inTenant("SELECT id, external_id, state FROM postings WHERE external_id LIKE 'acc:opening/%' ORDER BY external_id", tenant);
  assert.deepEqual(entries.map(({ external_id, state }) => [external_id, state]), [
    ['acc:opening/1', 'booked'], ['acc:opening/1/void', 'pending'], ['acc:opening/2', 'pending'],
  ]);
  const written = await inTenant(
    `SELECT p.external_id AS key, a.code, sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::int AS net
     FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
     JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE p.external_id LIKE 'acc:opening/%' AND l.currency = 'NZD' GROUP BY 1, 2 ORDER BY 1, 2`, tenant);
  const of = (key: string) => written.filter((row) => row.key === key).map(({ code, net }) => [code, net]);
  assert.deepEqual(of('acc:opening/1/void'), of('acc:opening/1').map(([account, net]) => [account, -net]));
  assert.deepEqual(of('acc:opening/2'), [['100', 5000], ['610', 2000], ['830', 161500], ['970', -168500]]);
  for (const { id, state } of entries) if (state === 'pending') await settle(id as string);
  assert.deepEqual((await corrections(server, tenant)).map(({ by, reason }) => [by, reason]), [['Owner', 'the gateway held dollars']]);
  const taken = await code(1316, { account: '620', amount: '13.16', currency: 'USD', taken: '10.00' });
  const back = await planReversal(server, tenant, taken.key);
  assert.ok(!('refused' in back), JSON.stringify(back, plain));
  await settle((await saveReversal(server, tenant, back)) as string);
  const chosen = await codingChoices(server, tenant, await lineOf(1316));
  assert.ok(chosen && !('refused' in chosen));
  assert.deepEqual(chosen.earlier, { payee: null, note: null });
});

test('a conversion codes one line of each account with one posting, and both are freed together', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
      ('${tenant}', gen_random_uuid(), '100', 'Cheque', 'asset', NULL), ('${tenant}', gen_random_uuid(), '190', 'Dollars', 'asset', NULL),
      ('${tenant}', gen_random_uuid(), '200', 'Sales', 'income', NULL),
      ('${tenant}', gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing'),
      ('${tenant}', gen_random_uuid(), '840', 'Exchange', 'expense', 'fx_result')`);
    await client.query(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
      VALUES ('${tenant}', 'tester', 'USD', '2026-04-01', 1, 1.6, 'home_per_foreign', 'typed'),
      ('${tenant}', 'tester', 'EUR', '2026-04-01', 1, 1.9, 'home_per_foreign', 'typed')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', gen_random_uuid(), '192', 'Euros', 'asset')`);
  });
  const add = (code: string, extra = '') =>
    command(`bank add --account ${code} --label ${code} --first-date 2026-04-01${extra}`, JSON.stringify(mapping), tenant);
  assert.equal((await add('100'))[0], exit.done);
  assert.equal((await add('190', ' --currency USD'))[0], exit.done);
  assert.equal((await add('192', ' --currency EUR'))[0], exit.done);
  await command('bank import --account 192 --save', 'Date,Amount,Payee\n03/04/2026,4.00,Euros', tenant);
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n01/04/2026,8.00,Client\n03/04/2026,-5.00,Sold', tenant);
  await command('bank import --account 100 --save', 'Date,Amount,Payee\n04/04/2026,8.50,Bought', tenant);
  const lineOf = async (amount: number) =>
    (await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE amount = ${amount}`, tenant))[0].line as string;
  const [client, sold, bought] = [await lineOf(800), await lineOf(-500), await lineOf(850)];
  const who = { by: { operator: 'tester' }, now: new Date(), maxAgeDays: 4 };
  const settle = (id: string, state: 'booked' | 'refused' = 'booked') =>
    postingStore(server, tenant).settle(id, state === 'booked' ? { state, entryId: id } : { state, refusal: 'PERIOD_LOCKED' });
  const refusalOfSale = async () => {
    const planned = await planConversion(server, tenant, { out: sold, in: bought }, who);
    return 'refused' in planned ? planned.refused[0].code : undefined;
  };
  assert.equal(await refusalOfSale(), 'overdrawn');
  const receipt = await saveCoding(server, tenant, client, [{ account: '200', amount: '8.00' }], who);
  assert.ok('id' in receipt, JSON.stringify(receipt));
  assert.equal(await refusalOfSale(), 'unsettled');
  await settle(receipt.id);
  const late = { lockedThrough: '2026-04-04', bookOn: '2026-04-05' };
  const dearer = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${dearer}', 'journal', 'acc:journal/dearer', '2026-04-05')`, tenant);
  const heldBefore = () => server.withTenant(tenant, (client) => heldAt(client, tenant, '2026-04-04', 'NZD'));
  const before = await heldBefore();
  const hold = (posting: string, foreign: number, home: number, moved = '2026-04-05', code = '190') =>
    inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
      SELECT '${tenant}', '${posting}', id, 'USD', '${moved}', ${foreign}, ${home} FROM accounts WHERE code = '${code}'`, tenant);
  await hold(dearer, 1000, 3000);
  await hold(dearer, 100, 150, '2026-04-04', '620');
  await settle(dearer);
  assert.deepEqual(await heldBefore(), before);
  const paidOut = await planCoding(server, tenant, sold, [{ account: '200', amount: '-5.00' }], who.maxAgeDays, {}, late);
  assert.ok(!('refused' in paidOut), JSON.stringify(paidOut, plain));
  assert.deepEqual([paidOut.booked, paidOut.result, paidOut.valued?.carried], ['2026-04-05', true, -1189n]);
  const someOwed = () => server.withTenant(tenant, (client) => invoicesOpen(client, tenant));
  assert.equal(await someOwed(), false);
  const owed = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${tenant}', '${owed}', 'invoice', 'owed', 'x', '2026-04-01', 'NZD')`, tenant);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${tenant}', '${owed}', 1, id, 100, 0, 100 FROM accounts WHERE tenant_id = '${tenant}' AND code = '200'`, tenant);
  assert.equal(await someOwed(), true);
  await inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${owed}'`, tenant);
  assert.equal(await someOwed(), false);
  const locked = await planConversion(server, tenant, { out: sold, in: bought }, { ...who, late: { lockedThrough: late.lockedThrough } });
  assert.equal('refused' in locked && locked.refused[0].code, 'period_locked');
  const swapped = await planConversion(server, tenant, { out: sold, in: bought }, { ...who, late });
  assert.ok(!('refused' in swapped), JSON.stringify(swapped, plain));
  assert.deepEqual([swapped.booked, swapped.result, swapped.movements[0]?.home], ['2026-04-05', true, -1189n]);
  const evened = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${evened}', 'journal', 'acc:journal/evened', '2026-04-05')`, tenant);
  await hold(evened, -1000, -3000);
  await settle(evened);
  const forEuros = await planConversion(server, tenant, { out: sold, in: await lineOf(400) }, who);
  assert.ok(!('refused' in forEuros), JSON.stringify(forEuros, (_, value) => String(value)));
  assert.deepEqual(
    forEuros.movements.map(({ currency, foreign, home }) => [currency, foreign, home]),
    [['USD', -500n, -800n], ['EUR', 400n, 760n]],
  );
  const stranger = await planConversion(server, theirs, { out: sold, in: bought }, who);
  assert.equal('refused' in stranger && stranger.refused[0].code, 'no_line');

  const [code, said] = await command(`bank convert --line ${sold} --with ${bought}`, '', tenant);
  assert.deepEqual([code, said.includes('credit 840 0.50 NZD'), said.includes('nothing is written')], [exit.done, true, true], said);
  const convert = async () => {
    const saved = await saveConversion(server, tenant, { out: sold, in: bought }, who);
    assert.ok('id' in saved, JSON.stringify(saved));
    return saved;
  };
  const keys = () => Promise.all([sold, bought].map((line) =>
    server.withTenant(tenant, async (session) => (await liveMatch(session, tenant, line))?.key)));
  const lateOne = await saveConversion(server, tenant, { out: sold, in: bought }, { ...who, late });
  assert.ok('id' in lateOne, JSON.stringify(lateOne));
  assert.deepEqual(
    await inTenant(`SELECT DISTINCT p.posting_date::text AS booked, p.true_date::text AS dated, m.moved_on::text AS moved
      FROM postings p JOIN money_movements m ON m.tenant_id = p.tenant_id AND m.posting_id = p.id
      WHERE p.id = '${lateOne.id}'`, tenant),
    [{ booked: '2026-04-05', dated: '2026-04-04', moved: '2026-04-05' }],
  );
  await settle(lateOne.id, 'refused');
  assert.deepEqual(await keys(), [undefined, undefined]);
  const listed = await server.withTenant(tenant, (session) => listRefused(session, tenant));
  assert.equal(listed.bookings.length, 1);
  const converted = await convert();
  assert.deepEqual(await keys(), [converted.key, converted.key]);
  await settle(converted.id);
  assert.deepEqual(
    await inTenant(`SELECT foreign_amount::int AS usd, home_amount::int AS nzd FROM money_movements WHERE posting_id = '${converted.id}'`, tenant),
    [{ usd: -500, nzd: -800 }],
  );
  const dated = await inTenant(`SELECT posting_date::text AS date FROM postings WHERE id = '${converted.id}'`, tenant);
  assert.deepEqual(dated, [{ date: '2026-04-04' }]);
  const spare = await lineOf(400);
  const another = (leg: number) =>
    inTenant(`INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id, leg)
      VALUES ('${tenant}', gen_random_uuid(), '${spare}', 1, '${converted.id}', ${leg})`, tenant);
  await assert.rejects(another(2), /bank_matches_tenant_id_posting_id_leg_key/);
  await assert.rejects(another(3), /bank_matches_leg_check/);
  const posted = await postedByEntry(server, tenant, [{ entry_id: converted.id }]);
  assert.equal(posted.get(converted.id)?.bankLineId, sold);
  await command('bank import --account 100 --save', 'Date,Amount,Payee\n05/04/2026,3.00,Bought', tenant);
  const choices = await codingChoices(server, tenant, await lineOf(300));
  assert.ok(choices && 'last' in choices);
  assert.equal(choices.last, null);
  const original = await planReversal(server, tenant, converted.key);
  assert.ok(!('refused' in original));
  await settle((await saveReversal(server, tenant, original)) as string);
  assert.deepEqual(await keys(), [undefined, undefined]);
  assert.deepEqual(await inTenant('SELECT sum(foreign_amount)::int AS usd, sum(home_amount)::int AS nzd FROM money_movements m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id WHERE p.state <> \'refused\'', tenant), [{ usd: 800, nzd: 1280 }]);

  const otherSides = await conversionSides(server, { tenant, line: sold, account: '100', maxAgeDays: 4 });
  assert.deepEqual('sides' in otherSides && otherSides.sides.map(({ line, amount, text }) => [line, amount.amount, text]), [[bought, '850', 'Bought'], [await lineOf(300), '300', 'Bought']]);
  const refusalOfSides = async (line: string, account: string) => {
    const found = await conversionSides(server, { tenant, line, account, maxAgeDays: 4 });
    return 'refused' in found ? found.refused[0].code : undefined;
  };
  assert.deepEqual(
    [await refusalOfSides(sold, '190'), await refusalOfSides(sold, '200'), await refusalOfSides('nothing', '100')],
    ['same_currency', 'unknown_account', 'no_line'],
  );
  await command('bank import --account 100 --save', 'Date,Amount,Payee\n09/04/2026,8.40,Slow', tenant);
  const slow = await conversionSides(server, { tenant, line: sold, account: '100', maxAgeDays: 4 });
  assert.deepEqual('sides' in slow && slow.sides.map(({ text, apart }) => [text, apart]), [['Bought', undefined], ['Bought', undefined], ['Slow', 6]]);
  const asked = { tenant, line: bought, other: sold, maxAgeDays: 4 };
  const shown = await shownConversion(server, asked);
  assert.ok('plan' in shown, JSON.stringify(shown));
  assert.deepEqual([shown.sold, shown.bought, shown.home], [{ amount: '500', currency: 'USD' }, { amount: '850', currency: 'NZD' }, 'NZD']);
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${tenant}', '${user}', 'Sam')`, tenant);
  const stale = await submitConversion(server, { ...asked, user, seen: 'earlier' });
  assert.equal('refused' in stale && stale.refused[0].code, 'plan_changed');
  const sent = await submitConversion(server, { ...asked, user, seen: shown.plan });
  assert.ok('coding' in sent, JSON.stringify(sent));
  const posting = async (where: string) => (await inTenant(`SELECT id FROM postings WHERE ${where}`, tenant))[0].id as string;
  await settle(await posting(`external_id = '${sent.coding.key}'`));
  const coded = await lineCoding(server, tenant, bought);
  assert.deepEqual(coded?.coding?.converted, { name: 'Dollars', date: '2026-04-03', amount: { amount: '-500', currency: 'USD' } });
  await submitUndo(server, { tenant, user, line: bought, key: sent.coding.key });
  await settle(await posting(`reverses_posting_id = (SELECT id FROM postings WHERE external_id = '${sent.coding.key}')`));
  assert.deepEqual(await keys(), [undefined, undefined]);

  const grant = digestOf('conversions');
  const tokens = assistantStore(server, () => who.now, gate(1, 1, 1000));
  await tokens.keep('Grant', grant, { account: `${tenant}.${user}`, grant, data: { clientId: 'c' }, expiresIn: 3600 });
  const used = { account: `${tenant}.${user}`, grant, data: {}, expiresIn: 3600 };
  await tokens.keep('AccessToken', digestOf('conversions used'), used);
  const assistant = { client: 'c', connection: grant.toString('hex') };
  const prepare = async () => {
    const prepared = await prepareConversion(server, { tenant, user, assistant, line: bought, other: sold, maxAgeDays: 4, now: who.now });
    assert.ok('entry' in prepared, JSON.stringify(prepared));
    const open = await inTenant(`SELECT id, plan, line_id AS line, other_line_id AS other FROM assistant_proposals WHERE posting_id IS NULL`, tenant);
    assert.deepEqual(open.map(({ line, other }) => [line, other]), [[sold, bought]]);
    return { proposal: open[0].id as string, seen: open[0].plan as string };
  };
  const waiting = async (late = {}) => {
    const [first] = await waitingProposals(server, { tenant, user, maxAgeDays: 4, now: who.now, late, permits: () => true });
    return first!;
  };
  const forOne = { tenant, user, assistant, line: bought, parts: [{ account: '200', amount: '8.50' }], about: {}, maxAgeDays: 4, now: who.now };
  const prepareOne = async () => assert.ok('entry' in (await prepareProposal(server, forOne)));
  const openFor = async () => (await inTenant('SELECT line_id AS line FROM assistant_proposals WHERE posting_id IS NULL', tenant)).map(({ line }) => line);
  const refusalOf = async (line: string, other: string) => {
    const refused = await prepareConversion(server, { tenant, user, assistant, line, other, maxAgeDays: 4, now: who.now });
    return 'refused' in refused ? refused.refused[0].code : undefined;
  };
  assert.deepEqual(
    [await refusalOf(sold, sold), await refusalOf(bought, 'nothing'), await refusalOf(bought, randomUUID())],
    ['direction', 'no_line', 'no_line'],
  );
  await prepareOne();
  await prepare();
  await prepareOne();
  assert.deepEqual(await openFor(), [bought]);
  await prepare();
  const byHand = await saveCoding(server, tenant, bought, [{ account: '200', amount: '8.50' }], who);
  assert.ok('id' in byHand, JSON.stringify(byHand));
  assert.deepEqual((await waiting()).problems.map(({ code }) => code), ['coded']);
  await settle(byHand.id, 'refused');
  await prepare();
  const otherByHand = await saveCoding(server, tenant, sold, [{ account: '200', amount: '-5.00' }], who);
  assert.ok('id' in otherByHand, JSON.stringify(otherByHand));
  assert.deepEqual((await waiting()).problems.map(({ code }) => code), ['coded']);
  await settle(otherByHand.id, 'refused');
  const proposed = await prepare();
  assert.deepEqual(await prepare(), proposed);
  const closed = { lockedThrough: late.lockedThrough };
  const held = await waiting(closed);
  assert.deepEqual([held.problems, held.plan, held.conversion?.plan?.moved?.bookedOn], [[], proposed.seen, late.bookOn]);
  const confirm = (seen: string) =>
    confirmProposal(server, { tenant, user, proposal: proposed.proposal, seen, maxAgeDays: 4, now: who.now, late, permits: () => true });
  const unmoved = await confirmProposal(server, { tenant, user, proposal: proposed.proposal, seen: proposed.seen, maxAgeDays: 4, now: who.now, late: closed, permits: () => true });
  assert.equal('refused' in unmoved && unmoved.refused[0].code, 'period_locked');
  const changed = await confirm('earlier');
  assert.equal('refused' in changed && changed.refused[0].code, 'plan_changed');
  const confirmed = await confirm(proposed.seen);
  assert.ok('coding' in confirmed, JSON.stringify(confirmed));
  assert.deepEqual(await inTenant(`SELECT count(*)::int AS n FROM assistant_proposals p JOIN postings b ON b.tenant_id = p.tenant_id AND b.id = p.posting_id
    WHERE p.id = '${proposed.proposal}' AND b.posting_date = '${late.bookOn}'`, tenant), [{ n: 1 }]);
  await settle(await posting(`external_id = '${confirmed.coding.key}'`), 'refused');

  const paidIn = randomUUID();
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${tenant}', gen_random_uuid(), '620', 'Gateway', 'asset', 'gateway_clearing')`, tenant);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${paidIn}', 'journal', 'acc:journal/paid-in', '2026-04-02')`, tenant);
  await inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
    SELECT '${tenant}', '${paidIn}', id, 'USD', '2026-04-02', 1000, 1500 FROM accounts WHERE code = '620'`, tenant);
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n05/04/2026,9.50,Payout', tenant);
  const fee = [{ account: '620', amount: '10.00' }, { account: '200', amount: '-0.50' }];
  const refusalOfPayout = async (parts: typeof fee) => {
    const planned = await planCoding(server, tenant, await lineOf(950), parts, 4);
    return 'refused' in planned ? planned.refused[0].code : undefined;
  };
  assert.equal(await refusalOfPayout(fee), 'unsettled');
  await settle(paidIn);
  const paidLater = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${paidLater}', 'journal', 'acc:journal/paid-later', '2026-04-20')`, tenant);
  await inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
    SELECT '${tenant}', '${paidLater}', id, 'USD', '2026-04-20', 100, 160 FROM accounts WHERE code = '620'`, tenant);
  assert.equal(await refusalOfPayout(fee), 'unsettled');
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${paidLater}'`, tenant);
  const warned = async (line: number, parts: Parameters<typeof planCoding>[3]) => {
    const planned = await planCoding(server, tenant, await lineOf(line), parts, 4);
    assert.ok(!('refused' in planned), 'refused' in planned ? planned.refused[0].message : '');
    return planned.warnings.some((warning) => warning.includes('goes below zero'));
  };
  assert.equal(await warned(950, [{ account: '620', amount: '20.00' }, { account: '200', amount: '-10.50' }]), true);
  assert.equal(await warned(950, fee), false);
  const payout = await saveCoding(server, tenant, await lineOf(950), fee, who);
  assert.ok('id' in payout, JSON.stringify(payout));
  await settle(payout.id);
  const moved = () => inTenant(`SELECT concat_ws(' ', a.code, sum(m.foreign_amount), sum(m.home_amount)) AS held FROM money_movements m
    JOIN accounts a ON a.tenant_id = m.tenant_id AND a.id = m.account_id
    JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
    WHERE p.state <> 'refused' AND a.code IN ('190', '620') GROUP BY a.code ORDER BY a.code`, tenant);
  assert.deepEqual(await moved(), [{ held: '190 1750 2705' }, { held: '620 0 0' }]);
  const undone = await planReversal(server, tenant, payout.key);
  assert.ok(!('refused' in undone));
  await settle((await saveReversal(server, tenant, undone)) as string);
  assert.deepEqual(await moved(), [{ held: '190 800 1280' }, { held: '620 1000 1500' }]);

  await command('bank import --account 100 --save', 'Date,Amount,Payee\n05/04/2026,13.16,Payout', tenant);
  const home = [{ account: '620', amount: '13.16', currency: 'USD', taken: '10.00', fee: '0.60', feeAccount: '200' }];
  const offered = await codingChoices(server, tenant, await lineOf(1316));
  assert.ok(offered && 'accounts' in offered);
  assert.deepEqual(offered.accounts.find(({ code }) => code === '620')!.holds, ['USD']);
  assert.equal(await warned(1316, [{ ...home[0]!, taken: '10.01' }]), true);
  const arrived = await saveCoding(server, tenant, await lineOf(1316), home, who);
  assert.ok('id' in arrived, JSON.stringify(arrived));
  await settle(arrived.id);
  assert.deepEqual(await moved(), [{ held: '190 800 1280' }, { held: '620 0 0' }]);
  const back = await planReversal(server, tenant, arrived.key);
  assert.ok(!('refused' in back));
  await settle((await saveReversal(server, tenant, back)) as string);
  assert.deepEqual(await moved(), [{ held: '190 800 1280' }, { held: '620 1000 1500' }]);

  const short = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${short}', 'journal', 'acc:journal/short', '2026-04-05')`, tenant);
  await inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
    SELECT '${tenant}', '${short}', id, 'USD', '2026-04-05', -1200, -1860 FROM accounts WHERE code = '620'`, tenant);
  await settle(short);
  await command('bank import --account 190 --save', 'Date,Amount,Payee\n05/04/2026,-4.00,Top up', tenant);
  const split = [{ account: '620', amount: '-3.00' }, { account: '200', amount: '-1.00' }];
  const refusedSplit = await planCoding(server, tenant, await lineOf(-400), split, 4);
  assert.equal('refused' in refusedSplit && refusedSplit.refused[0].code, 'not-built');
  const later = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${tenant}', '${later}', 'journal', 'acc:journal/later', '2026-04-20')`, tenant);
  await inTenant(`INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
    SELECT '${tenant}', '${later}', id, 'USD', '2026-04-20', 100, 160 FROM accounts WHERE code = '620'`, tenant);
  const early = await planCoding(server, tenant, await lineOf(-400), [{ account: '620', amount: '-4.00' }], 4);
  assert.equal('refused' in early && early.refused[0].code, 'unsettled');
  await inTenant(`UPDATE postings SET state = 'refused' WHERE id = '${later}'`, tenant);
  const funded = await saveCoding(server, tenant, await lineOf(-400), [{ account: '620', amount: '-4.00' }], who);
  assert.ok('id' in funded, JSON.stringify(funded));
  await settle(funded.id);
  assert.deepEqual(await moved(), [{ held: '190 400 640' }, { held: '620 200 320' }]);
  const covering = await planReversal(server, tenant, funded.key);
  assert.ok(!('refused' in covering));
  const kept = await saveReversal(server, tenant, covering);
  assert.equal(typeof kept !== 'string' && kept.refused[0].code, 'spent');

  await command('bank import --account 190 --save', 'Date,Amount,Payee\n05/04/2026,-1.00,Again', tenant);
  const again = await saveCoding(server, tenant, await lineOf(-100), [{ account: '620', amount: '-1.00' }], who);
  assert.ok('id' in again, JSON.stringify(again));
  await settle(again.id);
  assert.deepEqual(await moved(), [{ held: '190 300 480' }, { held: '620 300 480' }]);
  const returned = await planReversal(server, tenant, again.key);
  assert.ok(!('refused' in returned));
  await settle((await saveReversal(server, tenant, returned)) as string);
  assert.deepEqual(await moved(), [{ held: '190 400 640' }, { held: '620 200 320' }]);
});

test('lines start the day after the opening entry, and no opening entry is booked over them', async () => {
    const id = randomUUID();
  await inTenant(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
     VALUES ('${theirs}', '${id}', 'opening', 'acc:opening/1', '2026-03-31')`,
    theirs,
  );
  const [, waiting] = await command(
    'bank add --account 100 --label Cheque --first-date 2026-05-01',
    JSON.stringify(mapping),
    theirs,
  );
  assert.match(waiting, /bank lines start on 2026-04-01/);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'e' WHERE id = '${id}'`, theirs);
  assert.deepEqual(await command('bank add --account 100 --label Cheque', JSON.stringify(mapping), theirs), [
    exit.done,
    'the bank account is added: lines from 2026-04-01',
  ]);

  const reversal = randomUUID();
  await inTenant(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
     VALUES ('${theirs}', '${reversal}', 'reversal', 'acc:opening/1/void', '2026-03-31', '${id}')`,
    theirs,
  );
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'r' WHERE id = '${reversal}'`, theirs);
  await inTenant(
    `INSERT INTO accounts (tenant_id, id, code, name, type)
     VALUES ('${theirs}', gen_random_uuid(), '101', 'Card', 'liability')`,
    theirs,
  );
  const [code, said] = await command(
    'bank add --account 101 --label Card --first-date 2026-05-01',
    JSON.stringify(mapping),
    theirs,
  );
  assert.equal(code, exit.refusedInput);
  assert.match(said, /bank lines start on 2026-04-01/);
});

test('a reversed opening entry gives no first day', async () => {
  const [tenant, opening, reversal] = [randomUUID(), randomUUID(), randomUUID()];
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
    await client.query(`INSERT INTO accounts (tenant_id, id, code, name, type)
      VALUES ('${tenant}', gen_random_uuid(), '100', 'Bank', 'asset')`);
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      VALUES ('${tenant}', '${opening}', 'opening', 'acc:opening/1', '2026-03-31', NULL),
             ('${tenant}', '${reversal}', 'reversal', 'acc:opening/1/void', '2026-03-31', '${opening}')`);
    await client.query("UPDATE postings SET state = 'booked', entry_id = 'e' WHERE id = $1", [opening]);
    await client.query("UPDATE postings SET state = 'booked', entry_id = 'r' WHERE id = $1", [reversal]);
  });
  const [code, said] = await command('bank add --account 100 --label Cheque', JSON.stringify(mapping), tenant);
  assert.equal(code, exit.refusedInput);
  assert.match(said, /no opening entry that stands/);
});

test('lines are stored once, marked and never deleted, and only for their tenant', async () => {
  const header = 'Date,Amount,Payee';
  const file = [header, '02/04/2026,-12.50,Rent', '02/04/2026,-12.50,Rent', '03/04/2026,100.00,Sale'].join('\n');
  const run = (more = '', input = file) => command(`bank import --account 100${more}`, input);
  assert.equal((await command('bank mapping --account 100', JSON.stringify(mapping)))[0], exit.done);

  assert.match((await run())[1], /nothing is written; --save stores 3 lines/);
  const [first, second] = await Promise.all([run(' --save'), run(' --save')]);
  const said = [first[1], second[1]].sort();
  assert.match(said[0] + said[1], /stored: 3 lines, as upload/);
  assert.match(said[0] + said[1], /row 2: stored from this file[^]*there is nothing to store/);
  assert.equal((await inTenant('SELECT FROM bank_lines')).length, 3);

  const longer = [header, '02/04/2026,-12.50,RENT', '02/04/2026,-12.50,Rates', '02/04/2026,-12.50,Power'].join('\n');
  const [, preview] = await run('', longer);
  assert.match(preview, /row 2: known[^]*row 3: possible duplicate[^]*row 4: new/);
  assert.equal((await run(' --add 4', longer))[0], exit.refusedInput);
  assert.equal((await run(' --add 2,,3', longer))[0], exit.refusedInput);
  assert.match((await run(' --save --add 3', longer))[1], /stored: 2 lines/);
  assert.match((await run(' --save --add 3', longer))[1], /there is nothing to store/);

  const [, listed] = await command('bank lines --account 100');
  const [line, , upload] = listed.split('\n')[0].split(/:? /);
  assert.match(listed, /2026-04-02 -12.50 Rent/);
  assert.equal((await command(`bank exclude --line ${line} --reason twice`, '', theirs))[0], exit.refusedInput);
  assert.equal((await command(`bank remove-upload --upload ${upload}`, '', theirs))[0], exit.refusedInput);
  assert.equal((await command(`bank include --line ${line}`, '', theirs))[0], exit.refusedInput);
  assert.deepEqual(await command('bank lines --account 100', '', theirs), [exit.done, 'there are no lines']);
  assert.equal((await command(`bank exclude --line ${line} --reason ${'x'.repeat(201)}`))[0], exit.refusedInput);
  assert.equal((await command(`bank exclude --line ${line} --reason twice`))[0], exit.done);
  assert.match((await command('bank lines --account 100'))[1], /\[excluded: twice\]/);
  assert.match((await run(''))[1], /row 2: stored from this file/);
  assert.equal((await command(`bank include --line ${line}`))[0], exit.done);

  const [{ upload_id: id }] = await inTenant(`SELECT upload_id FROM bank_lines WHERE id = '${line}'`);
  assert.match((await command(`bank remove-upload --upload ${id}`))[1], /removed, with its 3 lines/);
  assert.equal((await command(`bank remove-upload --upload ${id}`))[0], exit.refusedInput);
  assert.equal((await command(`bank include --line ${line}`))[0], exit.refusedInput);
  assert.match((await run(' --save'))[1], /row 4: new[^]*stored: 1 lines/);
  await connected('postgres', async (client) => {
    const gone = client.query('UPDATE bank_lines SET gone_at = now() WHERE removed_at IS NOT NULL');
    await assert.rejects(gone, /only excluded, included, marked gone, decided or removed/);
  });

  await assert.rejects(inTenant('UPDATE bank_line_versions SET amount = 1'), /permission denied/);
  await connected('postgres', async (client) => {
    await assert.rejects(client.query('UPDATE bank_uploads SET removed_at = NULL'), /only removed, once/);
    await assert.rejects(client.query('UPDATE bank_lines SET file_row = 9'), /only excluded, included, marked gone, decided or removed/);
    for (const table of ['bank_uploads', 'bank_lines', 'bank_line_versions']) {
      await assert.rejects(client.query(`DELETE FROM ${table}`), /not allowed/);
    }
    for (const table of ['bank_uploads', 'bank_lines', 'bank_line_versions', 'bank_line_ids']) {
      await assert.rejects(client.query(`TRUNCATE ${table} CASCADE`), /not allowed/);
    }
  });
});

test('lines are paged newest first, without removed uploads, for their own tenant', async () => {
  const rows = (date: string, count: number) => Array.from({ length: count }, (_, row) => `${date},1.00,Sale ${row}`);
  const upload = async (...lines: string[]) => {
    const input = ['Date,Amount,Payee', ...lines].join('\n');
    const [, said] = await command('bank import --account 100 --save', input, theirs);
    return /as upload (\S+)/.exec(said)![1];
  };
  await upload(...rows('03/04/2026', 60), ...rows('02/04/2026', 41));
  const removed = await upload(...rows('04/04/2026', 1));
  assert.equal((await command(`bank remove-upload --upload ${removed}`, '', theirs))[0], exit.done);
  const [{ id }] = await bankAccounts(server, theirs, '100');
  const [{ line }] = await inTenant(`SELECT line_id AS line FROM bank_line_versions WHERE line_date = '2026-04-02' LIMIT 1`, theirs);
  assert.equal((await command(`bank exclude --line ${line} --reason twice`, '', theirs))[0], exit.done);
  await inTenant(
    `INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
     SELECT tenant_id, line_id, bank_account_id, 2, '2026-04-05', amount, currency, description
     FROM bank_line_versions WHERE line_id = '${line}'`,
    theirs,
  );

  await connected('postgres', async (client) => {
    await client.query('SET session_replication_role = replica');
    await client.query('UPDATE bank_lines SET held = true WHERE id = $1', [line]);
  });

  const first = (await linePage(server, theirs, id, undefined))!;
  const second = (await linePage(server, theirs, id, placeOf(first.next!)))!;
  const dates = [...first.lines, ...second.lines].map((line) => line.date);
  assert.deepEqual([first.lines.length, second.lines.length, second.next], [100, 1, null]);
  assert.deepEqual(dates, ['2026-04-05', ...Array(60).fill('2026-04-03'), ...Array(40).fill('2026-04-02')]);
  assert.deepEqual([first.lines[0].id, first.lines[0].excluded, first.lines[0].held], [line, 'twice', true]);
  assert.equal(first.lines[1].held, false);
  assert.equal(new Set([...first.lines, ...second.lines].map((line) => line.id)).size, 101);
  const sales = [...first.lines, ...second.lines].slice(1, 61).map((line) => line.description);
  assert.deepEqual(sales, Array.from({ length: 60 }, (_, row) => `Sale ${row}`));
  await upload('03/04/2026,2.00,Later upload');
  assert.equal((await linePage(server, theirs, id, undefined))!.lines[1].description, 'Later upload');
  assert.equal(await linePage(server, mine, id, undefined), undefined);
  const elsewhere = { date: '2026-04-03', id: randomUUID() };
  assert.deepEqual(await linePage(server, theirs, id, elsewhere), { lines: [], next: null, open: null, held: null, newer: false });
  const last = second.lines[0].id;
  const holds = (await linePage(server, theirs, id, undefined, false, last))!;
  assert.deepEqual([holds.newer, holds.lines.at(-1)!.id, holds.lines.length], [true, last, 2]);
  assert.equal((await linePage(server, theirs, id, undefined, false, first.lines[5].id))!.newer, false);
  assert.equal(await linePage(server, theirs, id, undefined, false, randomUUID()), undefined);
  assert.equal(await linePage(server, mine, id, undefined, false, last), undefined);
  const [own] = await bankAccounts(server, mine, '100');
  assert.equal(await linePage(server, mine, own.id, undefined, false, last), undefined);
  const toCode = (await linePage(server, theirs, id, undefined, true))!;
  assert.deepEqual([first.open, second.open, toCode.open], [null, null, 101]);
  const followed = (await linePage(server, theirs, id, undefined, true, last))!;
  assert.deepEqual([followed.newer, followed.lines.map((line) => line.id), followed.open], [true, [last], 101]);

  const [excluded, held, gone, early] = second.lines.concat(first.lines.slice(-3)).map((line) => line.id);
  assert.equal((await command(`bank exclude --line ${excluded} --reason private`, '', theirs))[0], exit.done);
  await connected('postgres', async (client) => {
    await client.query('SET session_replication_role = replica');
    await client.query('UPDATE bank_lines SET held = true WHERE id = ANY($1)', [[excluded, held, gone, early]]);
    await client.query('UPDATE bank_lines SET gone_at = now() WHERE id = $1', [gone]);
    await client.query(
      `INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
       SELECT tenant_id, line_id, bank_account_id, 2, '2000-01-01', amount, currency, description
       FROM bank_line_versions WHERE line_id = $1`,
      [early],
    );
  });
  const waiting = (await linePage(server, theirs, id, undefined, true))!;
  assert.deepEqual([waiting.open, waiting.held], [97, 1]);
  const shown = new Set(waiting.lines.map((line) => line.id));
  assert.deepEqual([excluded, held, gone, early].map((line) => shown.has(line)), [false, true, false, false]);
  const notCoded = async (from: string | null, to: string, currency: string | null = 'NZD') =>
    (await server.withTenant(theirs, (client) => client.query(linesNotCoded, [theirs, to, from, currency]))).rows[0].lines;
  assert.deepEqual([await notCoded('1999-01-01', '2026-12-31'), await notCoded('1999-01-01', '2026-04-01'), await notCoded('1999-01-01', '2026-12-31', 'AUD')], [waiting.open! + waiting.held!, 0, 0]);
  assert.equal(await notCoded(null, '2026-12-31', null), waiting.open! + waiting.held!);
  const [onSecond, onThird] = [await notCoded('2026-04-02', '2026-04-02'), await notCoded('2026-04-03', '2026-04-03')];
  assert.ok(onSecond > 0 && onThird > 0);
  assert.equal(onSecond + onThird, waiting.open! + waiting.held!);
});

test('a held line is offered the lines it may be, and each decision and mark is recorded with its user', async () => {
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${theirs}', '${user}', 'Sam')`, theirs);
  const by = { user };
  const file = ['Date,Amount,Payee', '20/05/2026,-7.77,Filed', '20/05/2026,-7.77,Again', '19/05/2026,-7.77,Day before', '20/05/2026,-7.77,Twin', '20/05/2026,-7.78,A cent off', '28/05/2026,-7.77,Too late'];
  const imports = `SELECT count(*)::int AS count FROM events WHERE action = 'file_imported'`;
  const [before] = await inTenant(imports, theirs);
  assert.equal((await command('bank import --account 100', file.join('\n'), theirs))[0], exit.done);
  assert.deepEqual(await inTenant(imports, theirs), [before]);
  const [, said] = await command('bank import --account 100 --save', file.join('\n'), theirs);
  const upload = /as upload (\S+)/.exec(said)![1];
  const rows = await inTenant(
    `SELECT line_id AS id, description FROM bank_line_versions WHERE description IN ('Filed', 'Again', 'Twin')`,
    theirs,
  );
  const [filed, again, twin] = ['Filed', 'Again', 'Twin'].map((name) => rows.find((row) => row.description === name).id);
  await connected('postgres', async (client) => {
    await client.query('SET session_replication_role = replica');
    await client.query('UPDATE bank_lines SET held = true WHERE id = $1', [again]);
  });

  const unheld = await heldCandidates(server, theirs, filed);
  assert.equal('refused' in unheld && unheld.refused[0].code, 'not_held');
  const foreign = await heldCandidates(server, mine, again);
  assert.equal('refused' in foreign && foreign.refused[0].code, 'no_line');
  const found = await heldCandidates(server, theirs, again);
  assert.ok(Array.isArray(found));
  const [{ id: dayBefore }] = await inTenant(`SELECT line_id AS id FROM bank_line_versions WHERE description = 'Day before'`, theirs);
  assert.deepEqual([found.slice(0, 2).sort(), found.slice(2)], [[filed, twin].sort(), [dayBefore]]);
  const code = (result: unknown) => (result as { refused: { code: string }[] }).refused[0].code;
  assert.equal(code(await decideHeld(server, theirs, filed, null, by)), 'not_held');
  assert.deepEqual((await linesById(server, theirs, [filed])).map((line) => line.description), ['Filed']);
  assert.equal(await decideHeld(server, theirs, again, filed, by), undefined);
  assert.equal(code(await decideHeld(server, theirs, again, filed, by)), 'not_held');

  assert.equal(await markLine(server, theirs, filed, 'private', by), undefined);
  assert.equal(await markLine(server, theirs, filed, null, by), undefined);
  const [theirBank] = await bankAccounts(server, theirs);
  const listed = async () => (await bankUploadList(server, theirs, theirBank.id)).uploads.find((entry) => entry.id === upload)!;
  const { at, ...brought } = await listed();
  assert.deepEqual(brought, {
    id: upload, source: 'file', removedAt: null, lines: 5, excluded: 0, coded: 0, from: '2026-05-19', to: '2026-05-28',
  });
  assert.deepEqual((await bankUploadList(server, mine, theirBank.id)).uploads, []);
  const first = await bankUploadList(server, theirs, theirBank.id, undefined, 1);
  const second = await bankUploadList(server, theirs, theirBank.id, first.next!, 1);
  assert.deepEqual([first.uploads[0].id, first.next, second.uploads.length], [upload, upload, 1]);
  assert.notEqual(second.uploads[0].id, upload);
  assert.equal((await markLine(server, mine, filed, 'twice', by))?.refused[0].code, 'no_line');
  assert.equal(code(await removeUpload(server, mine, upload, by)), 'no_upload');
  await markLine(server, theirs, filed, 'twice', by);
  assert.equal((await listed()).excluded, 1);
  await markLine(server, theirs, filed, null, by);
  assert.equal(typeof (await removeUpload(server, theirs, upload, by)), 'number');
  const gone = await listed();
  assert.deepEqual([gone.at, gone.removedAt !== null, gone.lines], [at, true, 5]);
  assert.equal(code(await removeUpload(server, theirs, upload, by)), 'no_upload');
  assert.equal(code(await markLine(server, theirs, filed, 'gone', by)), 'no_line');
  const events = await inTenant(
    `SELECT action, subject FROM events WHERE user_id = '${user}' ORDER BY action`,
    theirs,
  );
  assert.deepEqual(events, [
    { action: 'line_excluded', subject: filed },
    { action: 'line_excluded', subject: filed },
    { action: 'line_included', subject: filed },
    { action: 'line_included', subject: filed },
    { action: 'line_same', subject: again },
    { action: 'upload_removed', subject: upload },
  ]);
  const imported = await inTenant(`SELECT operator FROM events WHERE action = 'file_imported' AND subject = '${upload}'`, theirs);
  assert.deepEqual(imported, [{ operator: 'operator' }]);
});

test('the mark of an account that can owe money is set and taken off again by the server’s own role', async () => {
  const tenant = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [tenant]);
    await client.query("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '300', 'Card', 'liability')", [tenant, randomUUID()]);
  });
  const card = { code: '300', label: 'Card', currency: 'USD', firstDate: '2026-04-01', canOwe: true, mapping: mapping as never };
  const added = await addBankAccount(server, tenant, card, { operator: 'operator' });
  assert.ok('id' in added);
  const marked = async () => (await bankAccounts(server, tenant)).map(({ canOwe }) => canOwe);
  assert.deepEqual(await marked(), [true]);
  assert.equal(await setCanOwe(server, tenant, added.id, false, { operator: 'operator' }), undefined);
  assert.deepEqual(await marked(), [false]);
  assert.equal((await command('bank owing --account 300', '', tenant))[0], exit.done);
  assert.deepEqual(await marked(), [true]);
  assert.equal((await command('bank owing --account 300 --off', '', tenant))[0], exit.done);
  assert.deepEqual(await marked(), [false]);

  await server.withTenant(tenant, async (client) => {
    for (const [day, foreign, home] of [['2026-04-02', -100, -170], ['2026-04-03', 300, 510]] as const) {
      const posting = randomUUID();
      await client.query("INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'bank', $3, $4)", [tenant, posting, day, day]);
      await client.query(
        `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
         SELECT $1, $2, account_id, currency, $3, $4, $5 FROM bank_accounts WHERE tenant_id = $1`,
        [tenant, posting, day, foreign, home],
      );
    }
  });
  assert.equal(await setCanOwe(server, tenant, added.id, true, { operator: 'operator' }), undefined);
  const kept = await setCanOwe(server, tenant, added.id, false, { operator: 'operator' });
  assert.deepEqual(kept?.refused.map(({ code }) => code), ['has_owed']);
  assert.deepEqual(await marked(), [true]);

  const [{ id: inHomeMoney }] = await bankAccounts(server, mine);
  const home = await setCanOwe(server, mine, inHomeMoney, true, { operator: 'operator' });
  assert.deepEqual(home?.refused.map(({ code }) => code), ['can_owe']);
});

test('a marked card goes below zero, is repaid from home money and from dollars, and an early repayment can be undone', async () => {
  const tenant = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, tenant);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES
    ('${tenant}', gen_random_uuid(), '010', 'Everyday', 'asset', NULL), ('${tenant}', gen_random_uuid(), '190', 'Dollars', 'asset', NULL),
    ('${tenant}', gen_random_uuid(), '120', 'Card', 'liability', NULL), ('${tenant}', gen_random_uuid(), '200', 'Sales', 'income', NULL),
    ('${tenant}', gen_random_uuid(), '400', 'Costs', 'expense', NULL), ('${tenant}', gen_random_uuid(), '840', 'Exchange', 'expense', 'fx_result'),
    ('${tenant}', gen_random_uuid(), '830', 'FX clearing', 'liability', 'fx_clearing'),
    ('${tenant}', gen_random_uuid(), '850', 'Transfers', 'asset', 'transfers')`, tenant);
  await inTenant(`INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
    VALUES ('${tenant}', 'tester', 'USD', '2026-04-10', 1, 0.59, 'foreign_per_home', 'typed'),
      ('${tenant}', 'tester', 'USD', '2026-05-02', 1, 0.58, 'foreign_per_home', 'typed')`, tenant);
  const lines = async (code: string, extra: string, ...rows: string[]) => {
    const add = `bank add --account ${code} --label L --first-date 2026-04-01${extra}`;
    assert.equal((await command(add, JSON.stringify(mapping), tenant))[0], exit.done);
    const file = ['Date,Amount,Payee', ...rows].join('\n');
    assert.equal((await command(`bank import --account ${code} --save`, file, tenant))[0], exit.done);
    const found = await inTenant(`SELECT v.line_id AS line FROM bank_line_versions v
      JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
      JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
      WHERE a.code = '${code}' ORDER BY v.line_date, v.amount`, tenant);
    return found.map(({ line }) => line as string);
  };
  const [paid] = await lines('010', '', '20/04/2026,-862.07,Card');
  const usd = ' --currency USD';
  const [sale, moved] = await lines('190', usd, '10/04/2026,300.00,Client', '02/05/2026,-100.00,Card');
  const [bought, repaid, arrived, again] = await lines('120', `${usd} --can-owe`,
    '10/04/2026,-200.00,Shop', '20/04/2026,500.00,Repaid', '02/05/2026,-500.00,Shop', '02/05/2026,100.00,Repaid');
  const who = { by: { operator: 'tester' }, now: new Date(), maxAgeDays: 40 };
  const settled = async (saved: Awaited<ReturnType<typeof saveCoding>>) => {
    assert.ok('id' in saved, JSON.stringify(saved));
    await postingStore(server, tenant).settle(saved.id, { state: 'booked', entryId: saved.id });
    return saved;
  };
  const code = async (line: string, account: string, amount: string) =>
    settled(await saveCoding(server, tenant, line, [{ account, amount }], who));
  const card = async () => (await inTenant(`SELECT concat_ws(' ', sum(m.foreign_amount), sum(m.home_amount)) AS held
    FROM money_movements m JOIN accounts a ON a.tenant_id = m.tenant_id AND a.id = m.account_id WHERE a.code = '120'`, tenant))[0].held;
  const result = async (id: string) => (await inTenant(`SELECT concat_ws(' ', l.side, l.amount) AS line FROM posting_lines l
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE l.posting_id = '${id}' AND a.code = '840'`, tenant))
    .map(({ line }) => line);

  await code(bought, '400', '-200.00');
  assert.equal(await card(), '-20000 -33898');
  const repayment = await settled(await saveConversion(server, tenant, { out: paid, in: repaid }, who));
  assert.deepEqual([await card(), await result(repayment.id)], ['30000 51724', ['debit 585']]);
  await code(arrived, '400', '-500.00');
  assert.equal(await card(), '-20000 -34483');
  await code(sale, '200', '300.00');
  await code(moved, '120', '-100.00');
  const transfer = await code(again, '190', '100.00');
  assert.deepEqual([await card(), await result(transfer.id)], ['-10000 -17242', ['credit 292']]);
  const original = await planReversal(server, tenant, repayment.key);
  assert.ok(!('refused' in original), JSON.stringify(original));
  assert.equal(typeof (await saveReversal(server, tenant, original)), 'string');
  assert.equal(await card(), '-60000 -102864');
});
