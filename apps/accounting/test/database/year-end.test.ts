import type { NewFixedAsset, YearEnd } from '../../../../libs/api/src/routes.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { ir10 } from '../../src/countries/nz/ir10.ts';
import { reportLines } from '../../src/countries/nz/report-lines.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { assetColumns, importAssets } from '../../src/assets/import.ts';
import { addAsset, fixedAssets, removeAsset, setBusinessUse } from '../../src/assets/register.ts';
import { bookAssetYear, type YearAsked } from '../../src/assets/book-year.ts';
import { bookJournal } from '../../src/books/journal.ts';
import { insertReversal } from '../../src/books/reversal.ts';
import { setInUse } from '../../src/books/account-use.ts';
import { balanceDateChoice } from '../../src/books/balance-date-choice.ts';
import { movementsOf, type Chart } from '../../src/reports/year-end-moved.ts';
import { addTypedLine, mostLines, removeTypedLine, typedLines } from '../../src/reports/year-end-typed.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [tenant, account, depreciation, bank] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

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

async function posted(kind: string, date: string, amounts: number | number[], { reverses = null as string | null, state = 'pending', against = [] as [string, number][] } = {}) {
  const id = randomUUID();
  await server.withTenant(tenant, async (client) => {
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
      VALUES ($1, $2, $3, $4, $5, $6)`, [tenant, id, kind, `acc:test/${id}`, date, reverses]);
    const lines = [...[amounts].flat().map((amount) => [account, amount] as const), ...against];
    for (const [position, [on, amount]] of lines.entries()) {
      await client.query(`INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
        VALUES ($1, $2, $3, $4, $5, $6, 'NZD')`,
        [tenant, id, position + 1, on, amount < 0 ? 'credit' : 'debit', Math.abs(amount)]);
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

test('only an entry whose every debit is on a depreciation account counts as written down', async () => {
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type, report_line) VALUES ($1, $2, '600', 'd', 'expense', 'depreciation'), ($1, $3, '100', 'b', 'asset', NULL)`,
    [depreciation, bank]);
  await posted('journal', '2028-05-01', -10, { against: [[depreciation, 10]] });
  await posted('journal', '2028-05-02', -20, { against: [[bank, 20]] });
  await posted('journal', '2028-05-03', -30, { against: [[depreciation, 25], [bank, 5]] });
  const chart = [
    { id: account, code: '150', name: 'x', type: 'asset', role: null, bank: false, reportLine: 'vehicles' },
    { id: depreciation, code: '600', name: 'd', type: 'expense', role: null, bank: false, reportLine: 'depreciation' },
  ] as Chart;
  const year = { from: '2028-04-01', to: '2029-03-31' };
  const rows = await server.withTenant(tenant, (client) => movementsOf(client, tenant, year, ir10, reportLines, chart));
  assert.deepEqual(rows.map(({ net, writeDown, depreciates }) => `${net} ${writeDown} ${depreciates}`).sort(),
    ['-10 true true', '-20 false false', '-30 false true']);
});

test('a typed line is kept, removed once by another row, never changed, and seen by its tenant only', async () => {
  const line = (label: string, to = '2027-03-31', id = randomUUID()) => ({ id, to, box: '28', label, amount: '-40000' });
  const who = { by: { operator: 'test' }, now: new Date() };
  const held = { code: '400', name: 'Sales', box: '2', amount: { amount: '5000', currency: 'NZD' } };
  const listed: { id: string }[] = [];
  const pack = async () => ({ boxes: [{ box: '26', typed: true }, { box: '57' }], exceptional: { box: '26', accounts: [held] }, typed: listed }) as unknown as YearEnd;
  const add = (typed: ReturnType<typeof line> & { account?: string }) => addTypedLine(server, tenant, typed, { ...who, pack });
  const refusal = async (typed: Parameters<typeof add>[0]) => {
    const answer = await add(typed);
    return 'refused' in answer ? answer.refused[0]!.code : undefined;
  };
  assert.equal(await refusal(line('x')), 'no_balance_date');
  await run(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '2000-01-01', 3)`, []);
  assert.equal(await refusal(line('x', '2026-12-31')), 'not_year_end');
  const sent = line(' Entertainment, half ');
  const [first, second] = [await add(sent), await add(line('Rebate'))];
  assert.deepEqual(await add(sent), first);
  for (const other of [{ amount: '1' }, { label: 'Other' }, { box: '26', amount: '1', account: '400' }, { to: '2028-03-31' }]) assert.equal(await refusal({ ...sent, ...other }), 'id_used');
  assert.ok(!('refused' in first) && !('refused' in second));
  assert.deepEqual([first.label, first.amount], ['Entertainment, half', { amount: '-40000', currency: 'NZD' }]);
  assert.deepEqual(await removeTypedLine(server, tenant, first.id, who), { changed: true });
  assert.deepEqual(await removeTypedLine(server, tenant, first.id, who), { changed: false });
  assert.equal(await refusal(sent), 'id_used');
  assert.deepEqual((await typedLines(server, tenant, '2027-03-31')).map(({ label }) => label), ['Rebate']);
  assert.deepEqual(await typedLines(server, tenant, '2028-03-31'), []);
  assert.deepEqual(await typedLines(server, randomUUID(), '2027-03-31'), []);
  assert.ok('refused' in (await removeTypedLine(server, randomUUID(), second.id, who)));
  await assert.rejects(run(`UPDATE year_end_lines SET amount = 1 WHERE tenant_id = $1`, []), /permission denied/);
  await assert.rejects(run(`DELETE FROM year_end_removals WHERE tenant_id = $1`, []), /permission denied/);
  const events = await run(`SELECT action FROM events WHERE tenant_id = $1 ORDER BY action`, []);
  assert.deepEqual(events.rows.map(({ action }) => action), ['year_end_line_added', 'year_end_line_added', 'year_end_line_removed']);
  await run(`INSERT INTO year_end_lines (tenant_id, id, year_to, box, label, amount, currency, added_at)
    SELECT $1, gen_random_uuid(), '2027-03-31', '28', 'x', 0, 'NZD', now() FROM generate_series(1, $2)`, [mostLines - 5]);
  assert.equal(await refusal({ ...line('drawings'), box: '57', amount: '1' }), 'box_filled');
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, gen_random_uuid(), '400', 'Sales', 'income')`, []);
  const exceptional = { ...line('Sale of the business'), box: '26', amount: '5000', account: '400' };
  assert.equal(await refusal({ ...exceptional, amount: '5001' }), 'over');
  const taken = await add(exceptional);
  assert.deepEqual(taken, { id: exceptional.id, box: '26', label: 'Sale of the business', amount: { amount: '5000', currency: 'NZD' }, account: { code: '400', name: 'Sales' } });
  assert.deepEqual(await add(exceptional), taken);
  assert.equal(await refusal({ ...exceptional, account: '401' }), 'id_used');
  assert.equal(await refusal({ ...exceptional, id: randomUUID(), amount: '1' }), 'over');
  listed.push({ id: exceptional.id });
  assert.equal('refused' in (await add({ ...exceptional, id: randomUUID(), amount: '1' })), false);
  assert.deepEqual((await typedLines(server, tenant, '2027-03-31')).flatMap(({ account }) => account?.code ?? []), ['400', '400']);
  const stop = async () => {
    const answer = await setInUse(server, tenant, { code: '400', inUse: false, dryRun: true, ...who });
    return 'refused' in answer ? answer.refused[0]!.code : undefined;
  };
  assert.equal(await stop(), 'held_year_end');
  for (const { id, account } of await typedLines(server, tenant, '2027-03-31')) if (account) await removeTypedLine(server, tenant, id, who);
  assert.equal(await stop(), undefined);
  const last = line('the last one');
  assert.equal(await refusal(last), undefined);
  assert.equal(await refusal(last), undefined);
  assert.equal(await refusal(line('one too many')), 'too_many_lines');
});

test('the register keeps an asset once, holds its account in use and never changes it', async () => {
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '160', 'Plant', 'asset')`, [randomUUID()]);
  await run(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)`, []);
  const id = randomUUID();
  const asset: NewFixedAsset = { id, name: 'Saw', account: '160', building: false, bought: '2027-05-10', available: '2027-05-10', cost: '250000',
    method: 'diminishing_value', rate: '13.5', start: { claimBoost: true } };
  const asked = { by: { operator: 'test' }, now: new Date() };
  const add = (sent = asset) => addAsset(server, tenant, sent, asked);
  const [first, again] = [await add(), await add({ ...asset, cost: '0250000' })];
  assert.ok('id' in first);
  assert.deepEqual(first, again);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '161', 'Plant worn', 'asset'), ($1, $3, '101', 'Cheque', 'asset')`,
    [randomUUID(), randomUUID()]);
  await run(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ($1, gen_random_uuid(), (SELECT id FROM accounts WHERE tenant_id = $1 AND code = '101'), 'Cheque', 'NZD', '2026-04-01', '{}')`, []);
  await run(`INSERT INTO accounts (tenant_id, id, code, name, type, role, stopped_at) VALUES ($1, gen_random_uuid(), '162', 'Plant gone', 'asset', NULL, now()),
    ($1, gen_random_uuid(), '163', 'Clearing', 'asset', 'gateway_clearing', NULL)`, []);
  for (const unfit of ['101', '162', '163', '600', '999']) {
    const done = await add({ ...asset, id: randomUUID(), account: unfit });
    assert.equal('refused' in done && done.refused[0]!.code, 'account_unfit', unfit);
  }
  const badWorn = await add({ ...asset, id: randomUUID(), accumulated: '101' });
  assert.equal('refused' in badWorn && badWorn.refused[0]!.code, 'account_unfit');
  const start = { at: '2028-03-31', taxValue: '100000', boostToDate: '50000' };
  const brought = { ...asset, id: randomUUID(), accumulated: '161', start };
  const carried = await add(brought);
  assert.ok('id' in carried);
  assert.deepEqual(carried.start, { at: start.at, taxValue: { amount: '100000', currency: 'NZD' }, boostToDate: { amount: '50000', currency: 'NZD' } });
  assert.deepEqual(await add(brought), carried);
  const partly = { ...brought, id: randomUUID(), start: { ...start, claimedToDate: '30000' } };
  const claimed = await add(partly);
  assert.ok('id' in claimed && 'at' in claimed.start);
  assert.deepEqual(claimed.start.claimedToDate, { amount: '30000', currency: 'NZD' });
  assert.deepEqual(await add(partly), claimed);
  const changed = await add({ ...partly, start: { ...start, claimedToDate: '20000' } });
  assert.equal('refused' in changed && changed.refused[0]!.code, 'id_used');
  assert.deepEqual(await removeAsset(server, tenant, partly.id, asked), { changed: true });
  const midYear = await add({ ...brought, id: randomUUID(), start: { ...start, at: '2028-03-30' } });
  assert.equal('refused' in midYear && midYear.refused[0]!.code, 'not_a_year_end');
  for (const [change, code, column] of [
    [{ cost: '0' }, 'invalid_amount', 'cost'],
    [{ start: { ...start, taxValue: '200001' } }, 'invalid_amount', 'start.taxValue'],
  ] as const) {
    const done = await add({ ...brought, id: randomUUID(), ...change });
    assert.deepEqual('refused' in done && [done.refused[0]!.code, done.refused[0]!.column], [code, column]);
  }
  const worn = await setInUse(server, tenant, { code: '161', inUse: false, dryRun: true, ...asked });
  assert.equal('refused' in worn && worn.refused[0]!.code, 'held_asset');
  assert.deepEqual(await removeAsset(server, tenant, brought.id, asked), { changed: true });
  assert.deepEqual(await removeAsset(server, tenant, brought.id, asked), { changed: false });
  const freed = await setInUse(server, tenant, { code: '161', inUse: false, dryRun: true, ...asked });
  assert.ok(!('refused' in freed));
  const rows = (...lines: string[]) => Buffer.from([assetColumns.join(), ...lines].join('\n'));
  const lathe = 'Lathe,160,161,,2025-05-01,2025-05-01,900.00,straight_line,10,2026-03-31,810.00,';
  const load = (file: Buffer, dryRun = false) => importAssets(server, tenant, file, { ...asked, dryRun });
  const codes = async (file: Buffer) => {
    const done = await load(file);
    return 'refused' in done ? done.refused.map(({ code, row }) => `${row} ${code}`) : done;
  };
  assert.deepEqual(await codes(rows(lathe, lathe.replace(',160,', ',999,'))), ['3 account_unfit']);
  assert.deepEqual(await codes(rows(lathe, lathe)), ['3 listed_twice']);
  const early = await load(rows(lathe.replace('2026-03-31', '2026-03-30')));
  assert.equal('refused' in early && early.refused[0]!.column, 'at');
  const two = rows(lathe, lathe.replace('Lathe', 'Press'));
  assert.deepEqual(await load(two, true), { added: 2 });
  assert.deepEqual(await load(rows(lathe)), { added: 1 });
  assert.deepEqual(await codes(rows(lathe)), ['2 already_registered']);
  const loaded = (await fixedAssets(server, tenant)).assets.find(({ name }) => name === 'Lathe')!;
  assert.deepEqual([loaded.cost.amount, loaded.accumulated?.code], ['90000', '161']);
  assert.deepEqual(await removeAsset(server, tenant, loaded.id, asked), { changed: true });
  assert.deepEqual(await load(two, true), { added: 2 });
  const other = await add({ ...asset, name: 'Drill' });
  assert.equal('refused' in other && other.refused[0]!.code, 'id_used');
  assert.deepEqual((await fixedAssets(server, randomUUID())).assets, []);
  assert.ok('refused' in (await removeAsset(server, randomUUID(), id, asked)));
  assert.deepEqual((await fixedAssets(server, tenant)).assets, [first]);
  const later = { ...asked, now: new Date('2029-06-01') };
  const use = (share: string, yearEnd = '2029-03-31') => setBusinessUse(server, tenant, { id, yearEnd, share }, later);
  const refusedUse = async (share: string, yearEnd?: string) => {
    const done = await use(share, yearEnd);
    return 'refused' in done && done.refused[0]!.code;
  };
  assert.ok('refused' in (await setBusinessUse(server, randomUUID(), { id, yearEnd: '2029-03-31', share: '60' }, later)));
  for (const end of ['2027-03-31', '2029-03-30', '2031-03-31']) assert.equal(await refusedUse('60', end), 'not_a_year_of_the_asset', end);
  assert.equal(await refusedUse('0', '2028-03-31'), 'boost_not_in_business');
  for (const share of ['60', '75.5', '75.50']) await use(share);
  const used = await use('100', '2028-03-31');
  assert.ok('id' in used);
  assert.deepEqual(used.businessUse, { '2029-03-31': '75.5' });
  const kept = await run('SELECT share FROM fixed_asset_uses WHERE tenant_id = $1 ORDER BY version', []);
  assert.deepEqual(kept.rows.map(({ share }) => share), [6000, 7550]);
  const current = await use('50', '2030-03-31');
  assert.ok('id' in current);
  await use('100', '2030-03-31');
  const sentAgain = await add();
  assert.ok('id' in sentAgain);
  assert.deepEqual(sentAgain.businessUse, { '2029-03-31': '75.5', '2030-03-31': '100' });
  const stop = async () => {
    const done = await setInUse(server, tenant, { code: '160', inUse: false, dryRun: true, ...asked });
    return 'refused' in done ? done.refused[0]!.code : 'free';
  };
  assert.equal(await stop(), 'held_asset');
  await assert.rejects(run('UPDATE fixed_assets SET cost = 1 WHERE tenant_id = $1', []), /permission denied/);
  assert.deepEqual(await removeAsset(server, tenant, id, asked), { changed: true });
  assert.deepEqual([(await fixedAssets(server, tenant)).assets, await stop()], [[], 'free']);
  const sentAfter = await add();
  assert.equal('refused' in sentAfter && sentAfter.refused[0]!.code, 'id_used');
  await run(`INSERT INTO fixed_assets (tenant_id, id, name, account_id, building, bought, available, cost, currency, method, rate, claim_boost, added_at)
    SELECT tenant_id, gen_random_uuid(), name, account_id, building, bought, available, cost, currency, method, rate, claim_boost, added_at
    FROM fixed_assets, generate_series(1, 1998) WHERE tenant_id = $1 AND id = '${id}'`, []);
  const tooMany = await add({ ...asset, id: randomUUID() });
  assert.equal('refused' in tooMany && tooMany.refused[0]!.code, 'too_many_assets');
  assert.deepEqual(await codes(rows(lathe)), ['undefined too_many_assets']);
});

test('an asset in the register is something booked, so the first balance date is no longer chosen freely', async () => {
  const fresh = randomUUID();
  const within = (text: string) => server.withTenant(fresh, (client) => client.query(text, [fresh]));
  await within(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`);
  await within(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, gen_random_uuid(), '160', 'Plant', 'asset')`);
  await within(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)`);
  const isFirst = async () => {
    const found = await balanceDateChoice(server, fresh, new Date());
    return 'refused' in found ? found.refused[0]!.code : found.first;
  };
  assert.equal(await isFirst(), true);
  const added = await addAsset(server, fresh, { id: randomUUID(), name: 'Saw', account: '160', building: false, bought: '2027-05-10',
    available: '2027-05-10', cost: '250000', method: 'diminishing_value', rate: '13.5', start: { claimBoost: false } }, { by: { operator: 'test' }, now: new Date() });
  assert.ok('id' in added);
  assert.equal(await isFirst(), false);
});

test('a year of depreciation is booked once, keeps its accounts, holds its assets and is free again when undone', async () => {
  const fresh = randomUUID();
  const within = (text: string, values: unknown[] = []) => server.withTenant(fresh, (client) => client.query(text, [fresh, ...values]));
  await within(`INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')`);
  await within(`INSERT INTO accounts (tenant_id, id, code, name, type) SELECT $1, gen_random_uuid(), code, code, type
    FROM (VALUES ('160', 'asset'), ('161', 'asset'), ('600', 'expense'), ('601', 'expense')) AS chart (code, type)`);
  await within(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)`);
  const who = { by: { operator: 'test' }, now: new Date('2026-05-01') };
  const asset = { account: '160', accumulated: '161', building: false, method: 'diminishing_value' as const, rate: '30' };
  const old = { ...asset, id: randomUUID(), name: 'Bench', bought: '2024-05-01', available: '2024-05-01', cost: '1200000',
    start: { at: '2025-03-31', taxValue: '588235', boostToDate: '0' } };
  const added = [old, { ...asset, id: randomUUID(), name: 'Press', bought: '2025-08-10', available: '2025-08-10', cost: '2000000', start: { claimBoost: true } }];
  for (const each of added) assert.ok('id' in (await addAsset(server, fresh, each, who)));
  const book = (accounts: YearAsked['accounts'], id: string = randomUUID(), late = {}) =>
    bookAssetYear(server, fresh, { id, yearEnd: '2026-03-31', accounts }, { ...who, late });
  const codes = async (done: ReturnType<typeof book>) => {
    const got = await done;
    return 'refused' in got ? got.refused.map(({ code, column }) => [code, column].filter(Boolean).join(' ')) : got.assets;
  };
  const accounts = { depreciation: '600', boost: '601' };
  assert.deepEqual(await codes(book({})), ['account_needed depreciation', 'account_needed boost']);
  assert.deepEqual(await codes(book(accounts, undefined, { lockedThrough: '2026-03-31' })), ['year_closed']);
  const id = randomUUID();
  const first = await book(accounts, id);
  assert.ok('posting' in first);
  assert.equal(first.assets, 2);
  assert.deepEqual(await book(accounts, id), first);
  for (const other of [{ depreciation: '601', boost: '600' }, { depreciation: '600' }]) {
    assert.deepEqual(await codes(book(other, id)), ['journal_exists']);
  }
  const later = await bookAssetYear(server, fresh, { id, yearEnd: '2027-03-31', accounts }, who);
  assert.equal('refused' in later && later.refused[0]!.code, 'journal_exists');
  assert.deepEqual((await within('SELECT count(*)::int AS rows FROM asset_year_bookings WHERE tenant_id = $1')).rows, [{ rows: 2 }]);
  const midYear = await bookAssetYear(server, fresh, { id: randomUUID(), yearEnd: '2026-03-30', accounts }, who);
  assert.equal('refused' in midYear && midYear.refused[0]!.code, 'not_a_year_end');
  const noDate = await bookAssetYear(server, fresh, { id: randomUUID(), yearEnd: '2026-02-30', accounts }, who);
  assert.equal('refused' in noDate && noDate.refused[0]!.code, 'invalid_date');
  const lines = await within(`SELECT a.code, l.side, l.amount::text FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY a.code`, [first.posting]);
  assert.deepEqual(lines.rows.map(Object.values), [['161', 'credit', '896470'], ['600', 'debit', '496470'], ['601', 'debit', '400000']]);
  assert.deepEqual(await codes(book({})), ['nothing_to_book']);
  const removed = await removeAsset(server, fresh, old.id, who);
  assert.equal('refused' in removed && removed.refused[0]!.value, '2026-03-31');
  const shared = await setBusinessUse(server, fresh, { id: old.id, yearEnd: '2026-03-31', share: '60' }, who);
  assert.equal('refused' in shared && shared.refused[0]!.code, 'year_booked');
  await server.withTenant(fresh, async (client) => {
    const { rows } = await client.query<{ key: string; date: string }>('SELECT external_id AS key, posting_date::text AS date FROM postings WHERE tenant_id = $1 AND id = $2', [fresh, first.posting]);
    await insertReversal(client, fresh, { id: first.posting, ...rows[0]! });
  });
  assert.deepEqual(await codes(book({})), ['nothing_to_book']);
  await within(`UPDATE postings SET state = 'booked', entry_id = 'r' WHERE tenant_id = $1 AND reverses_posting_id = $2`, [first.posting]);
  assert.deepEqual(await codes(book(accounts, id)), ['journal_exists']);
  const again = await book({ depreciation: '601' });
  assert.ok('posting' in again);
  await within(`UPDATE postings SET state = 'refused' WHERE tenant_id = $1 AND id = $2`, [again.posting]);
  const user = randomUUID();
  await within(`INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'x')`, [user]);
  const enter = (amount: string, date = '2026-03-31') => bookJournal(server, { tenant: fresh, by: { user }, now: who.now, save: true, replaces: { posting: again.posting, user },
    journal: { id: randomUUID(), date, reason: 'again', lines: [{ account: '601', side: 'debit', amount }, { account: '161', side: 'credit', amount }] } });
  const other = await enter('1.00');
  assert.equal('refused' in other && other.refused[0]!.code, 'depreciation_journal');
  const moved = await enter('8964.70', '2026-04-01');
  assert.equal('refused' in moved && moved.refused[0]!.code, 'depreciation_journal');
  const anew = await enter('8964.70');
  assert.ok('posting' in anew, JSON.stringify(anew));
  const carried = await within(`SELECT depreciation + boost AS amount FROM asset_year_bookings WHERE tenant_id = $1 AND posting_id = $2 ORDER BY amount`, [anew.posting]);
  assert.deepEqual(carried.rows, [{ amount: '176470' }, { amount: '720000' }]);
  await within(`UPDATE postings SET state = 'conflicted' WHERE tenant_id = $1 AND id = $2`, [anew.posting]);
  assert.deepEqual(await codes(book({})), ['nothing_to_book']);
  const kept = await within(`SELECT k.purpose, k.version, a.code FROM asset_accounts k JOIN accounts a ON a.tenant_id = k.tenant_id AND a.id = k.account_id
    WHERE k.tenant_id = $1 ORDER BY k.purpose, k.version`);
  assert.deepEqual(kept.rows.map((row) => Object.values(row).join(' ')), ['boost 1 601', 'depreciation 1 600', 'depreciation 2 601']);
  await assert.rejects(within(`INSERT INTO asset_year_bookings
    SELECT tenant_id, posting_id, gen_random_uuid(), year_end, depreciation + 1, boost, private, recovered, loss, gain, asset, accumulated, asked
    FROM asset_year_bookings WHERE tenant_id = $1 LIMIT 1`), /violates check constraint/);
  await assert.rejects(within('UPDATE asset_year_bookings SET boost = 0 WHERE tenant_id = $1'), /permission denied/);
  const saw = { ...asset, id: randomUUID(), name: 'Saw', bought: '2025-08-10', available: '2025-08-10', cost: '300000', start: { claimBoost: false } };
  assert.ok('id' in (await addAsset(server, fresh, saw, who)));
  const next = { ...who, now: new Date('2027-05-01') };
  assert.ok('posting' in (await bookAssetYear(server, fresh, { id: randomUUID(), yearEnd: '2027-03-31', accounts }, next)));
  const use = async (share: string) => {
    const done = await setBusinessUse(server, fresh, { id: saw.id, yearEnd: '2026-03-31', share }, next);
    return 'refused' in done ? done.refused[0]!.value : 'set';
  };
  assert.deepEqual([await use('50'), await use('0')], ['set', '2027-03-31']);
});
