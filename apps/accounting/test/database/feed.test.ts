import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { planCoding, saveCoding } from '../../src/bank/coding.ts';
import { importPull } from '../../src/bank/feed-import.ts';
import { bankService } from '../../src/bank/service.ts';
import { linePage } from '../../src/bank/views.ts';
import { lineCoding, submitUndo } from '../../src/bank/submit-coding.ts';
import { readPull, type Pull } from '../../src/bank/feed.ts';
import { bankReconciliation } from '../../src/reports/reconciliation.ts';
import type { Reads } from '../../src/reports/trial-balance.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, coded, decided, noted, ordered, apart] = Array.from({ length: 7 }, () => randomUUID());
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
  for (const tenant of [mine, theirs, coded, decided, noted, ordered, apart]) {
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

const line = (id: string, amount = '-500', more: { previous_id?: string } = {}) => ({
  id,
  date: '2026-04-02',
  amount: { amount, currency: 'NZD' },
  description: 'Payee',
  ...more,
});

function pull(
  account: string,
  lines: ReturnType<typeof line>[],
  pulled_at = '2026-05-01T00:00:00Z',
  [from_date, to_date] = ['2026-04-01', '2026-04-30'],
): Pull {
  const read = readPull({ bank_account_id: account, from_date, to_date, pulled_at, lines }, new Date());
  assert.ok(!('refusal' in read));
  return read;
}

test('a bound feed adds each line once, for its own tenant only', async () => {
  for (const tenant of [mine, theirs]) {
    const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
    assert.equal((await command(add, JSON.stringify(mapping), tenant))[0], exit.done);
  }
  const file = 'Date,Amount,Payee\n02/04/2026,-7.00,From a file';
  assert.equal((await command('bank import --account 100 --save', file))[0], exit.done);
  const [{ id }] = await inTenant('SELECT id FROM bank_accounts');
  const feed = (lines: ReturnType<typeof line>[], tenant = mine, sub = 'feed') =>
    importPull(server, { tenant, sub }, pull(id, lines));
  const refusal = async (result: ReturnType<typeof feed>) => {
    const got = await result;
    return 'refusal' in got ? got.refusal.reason : 'applied';
  };
  const stored = async () => (await inTenant('SELECT FROM bank_lines')).length;

  assert.equal(await refusal(feed([line('a')])), 'NOT_BOUND');
  assert.equal((await command('bank feed --account 100 --sub feed --by me'))[0], exit.done);
  assert.equal(await refusal(feed([line('a')], theirs)), 'UNKNOWN_ACCOUNT');
  assert.equal(await refusal(feed([line('a')], mine, 'another')), 'NOT_BOUND');
  assert.equal(await stored(), 1);
  assert.match((await command('bank feed --account 100 --sub another'))[1], /unbind it first/);
  for (const wrong of ['', ' --sub feed --unbind']) {
    assert.equal((await command(`bank feed --account 100${wrong}`))[0], exit.refusedInput);
  }

  const lines = [line('a'), line('b'), line('h', '-700')];
  const both = await Promise.all([feed(lines), feed(lines.toReversed())]);
  const counts = { changed: 0, before_start: 0, gone: 0 };
  assert.deepEqual(
    both.sort((x, y) => Number('known' in x && x.known) - Number('known' in y && y.known)),
    [
      { ...counts, added: 2, known: 0, held: 1 },
      { ...counts, added: 0, known: 3, held: 0 },
    ],
  );
  assert.equal(await stored(), 4);
  assert.deepEqual(await feed([line('a2', '-500', { previous_id: 'a' }), line('h2', '-700')]), {
    ...counts,
    added: 0,
    known: 1,
    held: 1,
    gone: 2,
  });
  assert.deepEqual(await feed([line('a2')]), { ...counts, added: 0, known: 1, held: 0, gone: 1 });
  assert.match((await command('bank lines --account 100'))[1], /\[gone at the bank\]/);
  const amounts = () => inTenant('SELECT number, amount::text FROM bank_line_versions WHERE line_id = (SELECT line_id FROM bank_line_ids WHERE external_id = \'a\') ORDER BY number');
  assert.deepEqual(await feed([line('a2', '-550'), line('b')]), { ...counts, added: 0, known: 1, held: 0, changed: 1 });
  assert.deepEqual(await amounts(), [{ number: 1, amount: '-500' }, { number: 2, amount: '-550' }]);
  assert.equal((await inTenant('SELECT FROM bank_lines WHERE gone_at IS NOT NULL')).length, 2);
  assert.deepEqual(await feed([line('a2', '-550')]), { ...counts, added: 0, known: 1, held: 0, gone: 1 });
  assert.equal(await stored(), 5);
  const logged: unknown[] = [];
  const { handlers } = bankService(server, (event, fields) => logged.push([event, fields]));
  const sent = { from_date: '2026-04-01', to_date: '2026-04-30', pulled_at: '2026-05-01T00:00:00Z', lines: [line('a2', '-550')] };
  const known = { ...counts, added: 0, known: 1, held: 0 };
  const answer = await handlers.ImportLines({ bank_account_id: id, ...sent }, { tenant: mine, sub: 'feed' } as never, () => {});
  assert.deepEqual(answer, known);
  assert.deepEqual(logged, [['bank lines taken', { tenant: mine, sub: 'feed', account: id, ...known }]]);
  const older = pull(id, [line('z')], '2026-04-30T23:59:59.999Z');
  assert.equal(await refusal(importPull(server, { tenant: mine, sub: 'feed' }, older)), 'STALE_PULL');
  assert.equal(await stored(), 5);
  assert.match((await command('bank lines --account 100'))[1], /-7\.00 Payee \[held\]/);
  const [{ upload_id: upload }] = await inTenant('SELECT upload_id FROM bank_lines WHERE held');
  assert.match((await command(`bank remove-upload --upload ${upload}`))[1], /no such upload of a file/);

  assert.equal((await command('bank feed --account 100 --unbind'))[0], exit.done);
  assert.equal(await refusal(feed([line('c')])), 'NOT_BOUND');
  assert.deepEqual(await inTenant('SELECT subject, pulled_at FROM bank_feeds'), [{ subject: null, pulled_at: null }]);
  assert.deepEqual(await inTenant('SELECT FROM bank_feeds', theirs), []);
  assert.equal((await command('bank feed --account 100 --sub another'))[0], exit.done);
  const successor = () => feed([line('a', '-550'), line('new', '-900')], mine, 'another');
  assert.deepEqual(await successor(), { ...counts, added: 1, known: 0, held: 1 });
  assert.deepEqual(await successor(), { ...counts, added: 0, known: 2, held: 0 });
  await assert.rejects(inTenant('DELETE FROM bank_feeds'), /permission denied/);
  await connected('postgres', async (client) => {
    await assert.rejects(client.query('DELETE FROM bank_feeds'), /not allowed/);
    await assert.rejects(client.query('TRUNCATE bank_feeds'), /not allowed/);
  });
});

test('a coded line that is gone or changed stays coded and is marked', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), coded))[0], exit.done);
  await inTenant(
    `INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${coded}', '${randomUUID()}', '400', 'Costs', 'expense')`,
    coded,
  );
  assert.equal((await command('bank feed --account 100 --sub feed', '', coded))[0], exit.done);
  const [{ id }] = await inTenant('SELECT id FROM bank_accounts', coded);
  const feed = (lines: ReturnType<typeof line>[]) => importPull(server, { tenant: coded, sub: 'feed' }, pull(id, lines));
  const listed = async () => (await command('bank lines --account 100', '', coded))[1];
  await feed([line('a'), line('b', '-800')]);
  const lineOf = async (external: string) =>
    (await inTenant(`SELECT line_id AS id FROM bank_line_ids WHERE external_id = '${external}'`, coded))[0].id;
  const [a, b] = [await lineOf('a'), await lineOf('b')];
  const saved = await saveCoding(server, coded, a, [{ account: '400', amount: '-5.00' }], { by: { operator: 'me' }, now: new Date(), maxAgeDays: 4 });
  assert.ok(!('refused' in saved), JSON.stringify(saved));

  assert.deepEqual(await feed([]), { added: 0, known: 0, changed: 0, held: 0, before_start: 0, gone: 2 });
  assert.match(await listed(), /\[gone at the bank\] \[coded: /);
  assert.doesNotMatch(await listed(), /changed at the bank/);
  const marks = async () => {
    const page = (await linePage(server, coded, id, undefined))!;
    return Object.fromEntries(page.lines.map((each) => [each.id, [each.gone, each.changed]]));
  };
  assert.deepEqual(await marks(), { [a]: [true, false], [b]: [true, false] });
  assert.match(JSON.stringify(await planCoding(server, coded, b, [], 4)), /"code":"gone"/);
  const file = 'Date,Amount,Payee\n02/04/2026,-8.00,Payee';
  assert.match((await command('bank import --account 100', file, coded))[1], /possible duplicate/);
  const ranged = (lines: ReturnType<typeof line>[], from: string, to: string) =>
    importPull(server, { tenant: coded, sub: 'feed' }, pull(id, lines, undefined, [from, to]));
  const moved = { ...line('moved'), date: '2026-04-05' };
  assert.equal((await ranged([moved], moved.date, moved.date) as { held: number }).held, 1);
  const later = { ...line('later'), date: '2026-04-01' };
  assert.equal((await ranged([later], later.date, later.date) as { added: number }).added, 1);

  await feed([line('a', '-550')]);
  assert.doesNotMatch(await listed(), /-5\.50 Payee [^\n]*\[gone at the bank\]/);
  assert.match(await listed(), /-5\.50 Payee \[coded: [^\]]*\] \[changed at the bank\]/);
  assert.deepEqual((await marks())[a], [false, true]);
  await inTenant("UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED'", coded);
  await feed([]);
  assert.equal((await feed([line('again', '-550')]) as { added: number }).added, 1);
  const early = { ...line('a', '-550'), date: '2026-03-31' };
  await ranged([early], '2026-03-01', '2026-03-31');
  assert.match(JSON.stringify(await planCoding(server, coded, a, [], 4)), /"code":"before_start"/);

  await feed([line('s', '-900')]);
  const spent = await lineOf('s');
  await saveCoding(server, coded, spent, [{ account: '400', amount: '-9.00' }], { by: { operator: 'me' }, now: new Date(), maxAgeDays: 4 });
  await feed([{ ...line('r', '-900'), date: '2026-04-05' }]);
  assert.equal((await command(`bank same --line ${await lineOf('r')} --as ${spent}`, '', coded))[0], exit.done);
  assert.equal(await lineOf('r'), spent);
  assert.match(await listed(), /2026-04-05 -9\.00 Payee \[coded: [^\]]*\] \[changed at the bank\]/);
  assert.deepEqual((await marks())[spent], [false, true]);

  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${coded}', '${user}', 'Robin')`, coded);
  const book = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = 'entry-' || id WHERE state = 'pending'`, coded);
  const code = (id: string, amount: string) =>
    saveCoding(server, coded, id, [{ account: '400', amount }], { by: { operator: 'me' }, now: new Date(), maxAgeDays: 4 });
  const takeBack = async (id: string) => {
    await book();
    const { key } = (await lineCoding(server, coded, id))!.coding!;
    assert.deepEqual(await submitUndo(server, { tenant: coded, user, line: id, key }), { undo: { state: 'pending' } });
    await book();
  };
  await feed([line('t', '-600')]);
  const taken = await lineOf('t');
  await code(taken, '-6.00');
  assert.equal((await lineCoding(server, coded, taken))!.coding!.was, undefined);
  await feed([line('t', '-650')]);
  assert.deepEqual((await lineCoding(server, coded, taken))!.coding!.was, { date: '2026-04-02', amount: { amount: '-600', currency: 'NZD' } });
  await takeBack(taken);
  const again = await code(taken, '-6.50');
  assert.ok('id' in again, JSON.stringify(again));
  await feed([line('t', '-700')]);
  await feed([]);
  const withdrawn = (await lineCoding(server, coded, taken))!.coding!;
  assert.deepEqual([withdrawn.gone, withdrawn.was], [true, undefined]);
  await book();
  await inTenant("UPDATE accounts SET ledger_account_id = gen_random_uuid() WHERE code = '100'", coded);
  const [{ entry }] = await inTenant(`SELECT p.entry_id AS entry FROM bank_matches m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id WHERE m.line_id = '${taken}' AND m.released_at IS NULL`, coded);
  const lines = [{ entry_id: entry, entry_external_id: 'k', posting_date: '2026-04-02', side: 'SIDE_CREDIT', amount: '650', currency: 'NZD' }];
  const ledger = { listAccountLines: async () => ({ lines, next_page_token: '' }) } as unknown as Reads;
  const reconciled = await bankReconciliation(server, ledger, coded, { account: id, date: '2026-04-30', statement: undefined });
  assert.ok(!('refused' in reconciled), JSON.stringify(reconciled));
  assert.deepEqual(reconciled.groups.flatMap((group) => group.items.filter((item) => item.entryId === entry).map((item) => item.description)), ['Payee']);
  await takeBack(taken);
  assert.deepEqual(await lineCoding(server, coded, taken), { coding: null });
  assert.match(JSON.stringify(await code(taken, '-6.50')), /"code":"gone"/);
});

test('a held line is one already stored, or its own, as a person says', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), decided))[0], exit.done);
  const file = 'Date,Amount,Payee\n02/04/2026,-7.00,From a file\n02/04/2026,-7.00,Another';
  assert.equal((await command('bank import --account 100 --save', file, decided))[0], exit.done);
  assert.equal((await command('bank feed --account 100 --sub feed', '', decided))[0], exit.done);
  const [{ id }] = await inTenant('SELECT id FROM bank_accounts', decided);
  const [{ id: filed, upload }] = await inTenant('SELECT id, upload_id AS upload FROM bank_lines WHERE file_row = 2', decided);
  const feed = () =>
    importPull(server, { tenant: decided, sub: 'feed' }, pull(id, [line('a', '-700'), line('b', '-700'), line('c', '-800')]));
  await feed();
  const lineOf = async (external: string) =>
    (await inTenant(`SELECT line_id AS id FROM bank_line_ids WHERE external_id = '${external}'`, decided))[0].id;
  const [held, other] = [await lineOf('a'), await lineOf('b')];

  const refusedAs = async (words: string) => (await command(words, '', decided))[1];
  assert.match(await refusedAs(`bank same --line ${held} --as ${await lineOf('c')}`), /can be a filed line/);
  assert.match(await refusedAs(`bank different --line ${filed}`), /not held/);
  assert.match(await refusedAs(`bank same --line ${held} --as ${held}`), /can be a filed line/);
  assert.equal((await command(`bank different --line ${held}`, '', theirs))[0], exit.refusedInput);

  await importPull(server, { tenant: decided, sub: 'feed' }, pull(id, [line('b', '-700'), line('c', '-800')]));
  assert.match(await refusedAs(`bank different --line ${held}`), /gone at the bank/);
  await feed();

  assert.equal((await command(`bank same --line ${held} --as ${filed} --by me`, '', decided))[0], exit.done);
  assert.equal(await lineOf('a'), filed);
  assert.deepEqual(await inTenant(`SELECT same_as, removed_at IS NOT NULL AS removed FROM bank_lines WHERE id = '${held}'`, decided), [
    { same_as: filed, removed: true },
  ]);
  assert.match(await refusedAs(`bank same --line ${other} --as ${filed}`), /can be a filed line/);
  assert.equal((await command(`bank different --line ${other}`, '', decided))[0], exit.done);
  assert.deepEqual(await feed(), { added: 0, known: 3, changed: 0, held: 0, before_start: 0, gone: 0 });
  const listed = await refusedAs('bank lines --account 100');
  assert.doesNotMatch(listed, /\[held\]/);
  assert.equal(listed.match(/-7\.00 /g)?.length, 3);
  assert.match(await refusedAs(`bank remove-upload --upload ${upload}`), /a feed sends too/);
  const events = await inTenant("SELECT action, subject, operator FROM events WHERE action LIKE 'line_%' ORDER BY at", decided);
  assert.deepEqual(events, [
    { action: 'line_same', subject: held, operator: 'me' },
    { action: 'line_different', subject: other, operator: 'operator' },
  ]);
  await assert.rejects(inTenant(`UPDATE bank_line_ids SET line_id = '${other}'`, decided), /only moves away from a held line/);
  await assert.rejects(inTenant(`UPDATE bank_lines SET held = true WHERE id = '${other}'`, decided), /only excluded/);
});

test('a file and a feed that date a payment days apart count it once', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), apart))[0], exit.done);
  const file = 'Date,Amount,Payee\n05/04/2026,-7.00,From a file';
  assert.equal((await command('bank import --account 100 --save', file, apart))[0], exit.done);
  assert.equal((await command('bank feed --account 100 --sub feed', '', apart))[0], exit.done);
  const [{ id }] = await inTenant('SELECT id FROM bank_accounts', apart);
  const [{ id: filed }] = await inTenant('SELECT id FROM bank_lines', apart);
  const feed = (from: string, to: string) =>
    importPull(server, { tenant: apart, sub: 'feed' }, pull(id, [line('a', '-700'), line('b', '-800')], undefined, [from, to]));
  const counts = { added: 1, known: 0, changed: 0, held: 1, before_start: 0, gone: 0 };
  assert.deepEqual(await feed('2026-04-02', '2026-04-02'), counts);

  const near = async (date: string, amount: string) => {
    const [code, said] = await command('bank import --account 100', `Date,Amount,Payee\n${date},${amount},Near`, apart);
    assert.equal(code, exit.done);
    return said;
  };
  assert.match(await near('03/04/2026', '-7.00'), /row 2: possible duplicate:/);
  const [{ held }] = await inTenant("SELECT line_id AS held FROM bank_line_ids WHERE external_id = 'a'", apart);
  assert.equal((await command(`bank same --line ${held} --as ${filed}`, '', apart))[0], exit.done);
  const rows = `${file}\n05/04/2026,-8.00,Also from a file`;
  assert.match((await command('bank import --account 100', file, apart))[1], /stored from this file[^\n]*From a file/);
  const [, later] = await command('bank import --account 100', rows, apart);
  assert.match(later, /known[^\n]*From a file[\s\S]*possible duplicate[^\n]*Also from a file/);

  const corrected = pull(id, [line('a', '-750'), line('b', '-800')], undefined, ['2026-04-02', '2026-04-02']);
  await importPull(server, { tenant: apart, sub: 'feed' }, corrected);
  assert.match(await near('03/04/2026', '-7.50'), /possible duplicate/);
  assert.match((await command('bank import --account 100', rows, apart))[1], /known[^\n]*From a file/);

  assert.equal((await command('bank feed --account 100 --unbind', '', apart))[0], exit.done);
  assert.equal((await command('bank feed --account 100 --sub another', '', apart))[0], exit.done);
  const days: [string, string] = ['2026-04-04', '2026-04-04'];
  const other = pull(id, [{ ...line('n', '-800'), date: '2026-04-04' }], '2026-05-02T00:00:00Z', days);
  assert.deepEqual(await importPull(server, { tenant: apart, sub: 'another' }, other), { ...counts, held: 0 });
  await importPull(server, { tenant: apart, sub: 'another' }, pull(id, [], '2026-05-03T00:00:00Z', days));
  assert.match(await near('07/04/2026', '-8.00'), /row 2: new:/);
});

test('pending lines are replaced and the newest balance is kept, until the feed is unbound', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), noted))[0], exit.done);
  const [{ id: account }] = await inTenant('SELECT id FROM bank_accounts', noted);
  assert.equal((await command('bank feed --account 100 --sub feed', '', noted))[0], exit.done);

  const card = (description: string, currency = 'NZD') => ({ date: '2026-05-01', amount: { amount: '-5', currency }, description });
  const balance = (amount: string, as_of: string, currency = 'NZD') => ({ amount: { amount, currency }, as_of });
  const send = async (more: object) => {
    const request = { bank_account_id: account, from_date: '2026-04-01', to_date: '2026-04-30', pulled_at: '2026-05-01T00:00:00Z', lines: [] };
    const read = readPull({ ...request, ...more }, new Date());
    assert.ok(!('refusal' in read));
    return importPull(server, { tenant: noted, sub: 'feed' }, read);
  };
  const notes = async () => (await command('bank lines --account 100', '', noted))[1];

  await send({ pending: { lines: [card('First'), card('Second')] }, balance: balance('100', '2026-05-01T00:00:00Z') });
  await send({ pending: { lines: [card('Third'), { ...card('Nothing'), amount: { amount: '0', currency: 'NZD' } }] }, balance: balance('200', '2026-04-30T00:00:00Z') });
  await send({});
  assert.match(await notes(), /pending 2026-05-01 -0\.05 Third\n.*pending 2026-05-01 0\.00 Nothing\nbalance at the bank 1\.00,/);
  await send({ balance: balance('300', '2026-05-01T00:00:00Z') });
  for (const [more, reason] of [
    [{ pending: { lines: [card('Other', 'AUD')] } }, 'CURRENCY_MISMATCH'],
    [{ balance: balance('1', '2026-05-01T00:00:00Z', 'AUD') }, 'CURRENCY_MISMATCH'],
  ] as const) {
    const refused = (await send(more)) as { refusal: { reason: string } };
    assert.equal(refused.refusal.reason, reason);
  }
  assert.match(await notes(), /Nothing\nbalance at the bank 3\.00,/);
  await send({ pending: { lines: [] } });
  assert.doesNotMatch(await notes(), /pending/);

  await send({ pending: { lines: [card('Fourth')] } });
  assert.equal((await command('bank feed --account 100 --unbind', '', noted))[0], exit.done);
  assert.doesNotMatch(await notes(), /pending|balance|pulled/);
});

test('the lines of one day from a feed are listed in the order of the request, the last first', async () => {
  const add = 'bank add --account 100 --label Cheque --first-date 2026-04-01';
  assert.equal((await command(add, JSON.stringify(mapping), ordered))[0], exit.done);
  assert.equal((await command('bank feed --account 100 --sub feed --by me', '', ordered))[0], exit.done);
  const [{ id }] = await inTenant('SELECT id FROM bank_accounts', ordered);
  const lines = ['-100', '-200', '-300', '-400', '-500'].map((amount) => line(`f${amount}`, amount));
  await importPull(server, { tenant: ordered, sub: 'feed' }, pull(id, lines));
  const listed = (await linePage(server, ordered, id, undefined))!.lines.map(({ amount }) => amount);
  assert.deepEqual(listed, ['-500', '-400', '-300', '-200', '-100']);
});
