import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { seenReasons } from '../../src/compare/reasons.ts';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { saveOpening, type Opening } from '../../src/books/opening-balances.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { Database } from '../../src/database/database.ts';
import { menuFigures } from '../../src/menu/figures.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Refused } from '../../src/refusal.ts';
import { patient } from '../../src/outbox/attempt.ts';
import { deliverPending } from '../../src/outbox/deliver.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { bookPayRunAgain, markDealt } from '../../src/menu/again.ts';
import { postingStore, type Posting } from '../../src/outbox/store.ts';
import { setInUse } from '../../src/books/account-use.ts';
import { payCandidates, payRoles, setPayAccount } from '../../src/pay-runs/accounts.ts';
import { readPayRun, type PayRun, type PayRunRequest } from '../../src/pay-runs/run.ts';
import { payRunDetail, payRunList } from '../../src/pay-runs/read.ts';
import { takePayRun, unbookedRuns } from '../../src/pay-runs/take.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, other, fixing, listing] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const who = { by: { operator: 'test' }, now: new Date('2026-07-20T00:00:00Z') };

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

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const tenant of [mine, theirs, other, fixing, listing]) {
    await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, tenant);
    for (const [code, type] of [
      ['477', 'expense'],
      ['478', 'expense'],
      ['814', 'liability'],
    ]) {
      await inTenant(
        `INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${tenant}', '${randomUUID()}', '${code}', 'x', '${type}')`,
        tenant,
      );
    }
  }
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

async function listed(tenant: string): Promise<[number, string[]]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const unused = () => Promise.reject(new Error('not used'));
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: unused,
    serve: unused,
    listen: unused,
    stopSignal: () => AbortSignal.abort(),
  };
  return [await run(['pay-runs', 'list', '--tenant', tenant], {}, output, host), lines];
}

function take(id: string, change: Partial<PayRunRequest> = {}, tenant = mine) {
  const run = readPayRun({
    id,
    pay_date: '2026-07-15',
    currency: 'NZD',
    lines: [
      { role: 'ROLE_WAGES', amount: '100000' },
      { role: 'ROLE_NET_PAY_PAYABLE', amount: '100000', due_date: '2026-07-15' },
    ],
    ...change,
  }) as PayRun;
  return takePayRun(server, tenant, 'payroll', run);
}

const queued = () =>
  inTenant(`SELECT p.external_id AS key, p.posting_date::text AS date, a.code, l.side, l.amount::int
    FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.kind = 'pay_run' ORDER BY p.external_id, l.position`);

test('a run is held until each of its roles has an account, then queued once when it is sent again', async () => {
  const held = { state: 'HELD', reason: 'UNMAPPED_ROLE' };
  assert.deepEqual(await take('run-1'), held);
  await setPayAccount(server, mine, { role: 'wages', code: '478' }, who);
  await setPayAccount(server, mine, { role: 'wages', code: '477' }, who);
  assert.deepEqual(await take('run-1'), held);
  await setPayAccount(server, mine, { role: 'net_pay_payable', code: '814' }, who);
  assert.deepEqual(await queued(), []);
  const holds = async (code: string) => {
    const answer = await setInUse(server, mine, { code, inUse: false, dryRun: true, ...who });
    return 'refused' in answer ? answer.refused[0].code : answer.changed;
  };
  assert.deepEqual([await holds('477'), await holds('478')], ['held_payroll', false]);
  const [bank, clearing] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ('${mine}', '${bank}', '900', 'x', 'asset', NULL),
    ('${mine}', '${clearing}', '901', 'x', 'asset', 'gateway_clearing')`);
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${mine}', '${randomUUID()}', '${bank}', 'x', 'NZD', '2026-07-16', '{}')`);
  assert.deepEqual((await payCandidates(server, mine)).map(({ code }) => code), ['477', '478', '814']);
  assert.deepEqual([await holds('900'), await holds('901')], ['held_bank', 'held_role']);
  const use478 = (inUse: boolean) => setInUse(server, mine, { code: '478', inUse, dryRun: false, ...who });
  await use478(false);
  assert.deepEqual((await payCandidates(server, mine)).map(({ code }) => code), ['477', '814']);
  await use478(true);

  assert.deepEqual(await take('run-1'), { state: 'SAVED', reason: '' });
  assert.deepEqual(await take('run-1'), { state: 'SAVED', reason: '' });
  const line = { key: 'acc:pay-run/run-1', date: '2026-07-15', amount: 100000 };
  assert.deepEqual(await queued(), [
    { ...line, code: '477', side: 'debit' },
    { ...line, code: '814', side: 'credit' },
  ]);

  const [{ id }] = await inTenant("SELECT id FROM postings WHERE kind = 'pay_run'");
  await postingStore(server, mine).settle(id, { state: 'booked', entryId: id });
  assert.deepEqual(await take('run-1'), { state: 'BOOKED', reason: '', bookedDate: '2026-07-15' });

  const opening = { date: '2026-07-15', currency: 'NZD', lines: [] } as unknown as Opening;
  assert.equal(((await saveOpening(server, mine, opening, who.by)) as Refused).refused[0]!.code, 'pay_run_date');
});

test('an id keeps its content within its tenant', async () => {
  const held = { state: 'HELD', reason: 'UNMAPPED_ROLE' };
  const changed = {
    lines: [
      { role: 'ROLE_WAGES', amount: '100001' },
      { role: 'ROLE_NET_PAY_PAYABLE', amount: '100001' },
    ],
  };
  assert.deepEqual(await take('kept', {}, theirs), held);
  assert.deepEqual(await take('kept', changed, theirs), { refusal: 'ID_IN_USE' });
  assert.deepEqual(await take('kept', changed, other), held);
  assert.deepEqual(await take('kept', {}, theirs), held);
});

test('a run is saved only for books that can take it, and is not changed afterwards', async () => {
  await take('early', {}, other);
  assert.deepEqual(await take('run-2', {}, randomUUID()), { refusal: 'NO_BOOKS' });
  assert.deepEqual(await take('run-2', { currency: 'AUD' }, other), { refusal: 'CURRENCY_MISMATCH' });
  await inTenant(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
     VALUES ('${other}', '${randomUUID()}', 'opening', 'acc:opening/1', '2026-07-15')`,
    other,
  );
  assert.deepEqual(await take('run-2', {}, other), { refusal: 'BEFORE_OPENING' });
  assert.deepEqual(await take('early', {}, other), { state: 'HELD', reason: 'BEFORE_OPENING' });
  const none = { replaces: 'early', lines: [], pay_date: '2026-01-01' };
  assert.deepEqual(await take('none', none, other), { state: 'BOOKED', reason: '' });
  assert.deepEqual(await take('early', {}, other), { state: 'REFUSED', reason: 'REPLACED' });
  assert.deepEqual(await take('early', { lines: [], replaces: 'x' }, other), { refusal: 'ID_IN_USE' });
  assert.deepEqual(await inTenant("SELECT id FROM pay_runs WHERE id IN ('early', 'run-2')", other), [{ id: 'early' }]);
  await assert.rejects(inTenant('UPDATE pay_runs SET pay_date = now()', other), /permission denied/);
});

test('every role of the contract is saved', async () => {
  const lines = payRoles.map((role) => ({
    role: `ROLE_${role.toUpperCase()}`,
    amount: role === 'wages' ? '600' : '100',
  }));
  assert.deepEqual(await take('all-roles', { lines }, theirs), { state: 'HELD', reason: 'UNMAPPED_ROLE' });
  const saved = await inTenant("SELECT role FROM pay_run_lines WHERE run_id = 'all-roles'", theirs);
  assert.deepEqual(saved.map(({ role }) => role).sort(), [...payRoles].sort());
});

const totals = (amount: string) => [
  { role: 'ROLE_WAGES', amount },
  { role: 'ROLE_NET_PAY_PAYABLE', amount },
];
const fix = (id: string, replaces: string | null, amount?: string) =>
  take(id, { replaces, lines: amount ? totals(amount) : [] }, fixing);
const saved = { state: 'SAVED', reason: '' };
const replacedRun = { state: 'REFUSED', reason: 'REPLACED' };
const dated = '2026-07-15';

async function deliverable(lockDay = ''): Promise<string[]> {
  const store = postingStore(server, fixing);
  const keys: string[] = [];
  for (const posting of await store.postings({ state: 'pending' })) {
    if ((await store.claim(posting, async () => lockDay)) === true) keys.push(posting.key.replace('acc:pay-run/', ''));
  }
  return keys.sort();
}

async function book(key: string) {
  const store = postingStore(server, fixing);
  const posting = (await store.postings({ state: 'pending' })).find((one) => one.key === `acc:pay-run/${key}`)!;
  await store.settle(posting.id, { state: 'booked', entryId: posting.id });
}

test('a run replaced before it was sent is never sent, and only its replacement is booked', async () => {
  await setPayAccount(server, fixing, { role: 'wages', code: '477' }, who);
  await setPayAccount(server, fixing, { role: 'net_pay_payable', code: '814' }, who);
  assert.deepEqual(await fix('a', null, '100'), saved);
  assert.deepEqual(await fix('b', 'a', '200'), saved);
  assert.deepEqual(await fix('c', 'a', '300'), { refusal: 'NOT_STANDING' });
  assert.deepEqual(await fix('c', 'nothing', '300'), { refusal: 'UNKNOWN_REPLACED' });
  assert.deepEqual(await fix('c', 'run-1', '300'), { refusal: 'UNKNOWN_REPLACED' });
  assert.deepEqual(await deliverable(), ['b']);
  for (const change of ['sent_at = NULL', "sent_at = now() + interval '1 day'"]) {
    await assert.rejects(inTenant(`UPDATE postings SET ${change} WHERE sent_at IS NOT NULL`, fixing), /only the outcome/);
  }
  await assert.rejects(inTenant('UPDATE postings SET after_posting_id = NULL', fixing), /permission denied/);
  await book('b');
  assert.deepEqual(await fix('a', null, '100'), replacedRun);
  assert.deepEqual(await deliverable(), []);
});

test('a booked run is reversed before its correction is sent', async () => {
  assert.deepEqual(await fix('d', 'b', '250'), saved);
  assert.deepEqual(await deliverable(), ['b/void']);
  await book('b/void');
  assert.deepEqual(await fix('d', 'b', '250'), saved);
  assert.deepEqual(await deliverable(), ['d']);
  await book('d');
  assert.deepEqual(await fix('d', 'b', '250'), { state: 'BOOKED', reason: '', bookedDate: dated, reversalDate: dated });
  assert.deepEqual(await fix('b', 'a', '200'), { state: 'BOOKED', reason: '', bookedDate: dated });
});

test('the page of a run shows its totals, its entry and the runs around it, to its own tenant only', async () => {
  const detail = (id: string, tenant = fixing) => payRunDetail(server, tenant, id);
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const booked = (await detail('d'))!;
  assert.deepEqual(
    [booked.state, booked.bookedDate, booked.cost, booked.replaces?.id, booked.replacedBy, booked.lines.map(({ role }) => role)],
    ['booked', dated, nzd('250'), 'b', [], ['wages', 'net_pay_payable']],
  );
  assert.deepEqual(booked.entry?.map(({ code, side, amount }) => [code, side, amount.amount]), [['477', 'debit', '250'], ['814', 'credit', '250']]);
  const reversed = (await detail('b'))!;
  assert.deepEqual([reversed.state, reversed.reversedDate, reversed.replacedBy.map(({ id }) => id)], ['reversed', dated, ['d']]);
  const never = (await detail('a'))!;
  assert.deepEqual([never.state, never.entry, never.bookedDate], ['replaced', null, null]);
  assert.equal(await detail('d', mine), undefined);
  assert.equal(await detail('nothing'), undefined);
  const others = (await payRunList(server, mine)).runs.map(({ id }) => id);
  assert.ok(others.length > 0 && !others.includes('b') && !others.includes('d'));
  const list = await payRunList(server, fixing);
  assert.equal(list.total, list.runs.length);
  assert.deepEqual(list.runs.filter(({ id }) => id === 'b' || id === 'd').map(({ id, state }) => [id, state]), [['d', 'booked'], ['b', 'reversed']]);
});

test('a correction of a run already sent waits for its answer', async () => {
  assert.deepEqual(await fix('e', null, '100'), saved);
  assert.deepEqual(await deliverable(), ['e']);
  assert.deepEqual(await fix('f', 'e', '200'), saved);
  assert.deepEqual(await deliverable(), ['e']);
  await book('e');
  assert.deepEqual(await deliverable(), []);
  assert.deepEqual(await fix('f', 'e', '200'), saved);
  assert.deepEqual(await deliverable(), ['e/void']);
});

test('nothing of a correction held for an account is sent, and a reversal alone needs none', async () => {
  assert.deepEqual(await fix('g', null, '100'), saved);
  await deliverable();
  await book('g');
  const unmapped = [
    { role: 'ROLE_WAGES', amount: '100' },
    { role: 'ROLE_TAX_PAYABLE', amount: '100' },
  ];
  assert.deepEqual(await take('h', { replaces: 'g', lines: unmapped }, fixing), { state: 'HELD', reason: 'UNMAPPED_ROLE' });
  assert.ok(!(await deliverable()).includes('g/void'));
  assert.deepEqual(await fix('i', 'h'), saved);
  assert.deepEqual(await fix('j', 'i', '100'), { refusal: 'NOT_STANDING' });
  assert.ok((await deliverable()).includes('g/void'));
  await book('g/void');
  assert.deepEqual(await fix('i', 'h'), { state: 'BOOKED', reason: '', reversalDate: dated });
  assert.deepEqual(await take('h', { replaces: 'g', lines: unmapped }, fixing), replacedRun);
});

const refusedRows = async () => (await server.withTenant(fixing, (client) => listRefused(client, fixing))).bookings;
const offered = async () => (await refusedRows()).flatMap(({ what, step, canDeal }) => (step === 'pay_run' ? [{ what, canDeal }] : []));

async function bookAgain(key: string, lockedThrough: string, bookOn: string) {
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${fixing}', '${user}', 'Kim')`, fixing);
  const [{ id }] = await inTenant(
    `SELECT id FROM postings WHERE external_id = 'acc:pay-run/${key}' AND state = 'refused' ORDER BY created_at DESC LIMIT 1`,
    fixing,
  );
  const note = await markDealt(server, { tenant: fixing, posting: id, user, now: who.now, note: 'entered by hand' });
  assert.equal(typeof note !== 'string' && note.refused[0].code, 'book_again');
  return bookPayRunAgain(server, { tenant: fixing, posting: id, user, now: who.now, late: { lockedThrough, bookOn } });
}

const postingOf = (key: string) =>
  inTenant(
    `SELECT posting_date::text AS date, true_date::text AS "trueDate" FROM postings
     WHERE external_id = 'acc:pay-run/${key}' AND state <> 'refused'`,
    fixing,
  );

test('a run refused as locked waits, and a correction of it withdraws it', async () => {
  assert.deepEqual(await fix('k', null, '100'), saved);
  const early = { replaces: 'k', lines: totals('200'), pay_date: '2026-07-01' };
  assert.deepEqual(await take('l', early, fixing), saved);
  const store = postingStore(server, fixing);
  const posting = (await store.postings({ state: 'pending' })).find((one) => one.key === 'acc:pay-run/l')!;
  await store.settle(posting.id, { state: 'refused', refusal: 'PERIOD_LOCKED through 2026-07-10' });
  assert.deepEqual(await offered(), [{ what: 'Pay run paid 1 Jul 2026', canDeal: undefined }]);
  assert.deepEqual((await refusedRows()).flatMap(({ payRun }) => payRun ?? []), ['l']);
  assert.deepEqual(await take('l', early, fixing), saved);
  assert.deepEqual(await fix('m', 'k', '300'), { refusal: 'NOT_STANDING' });
  assert.deepEqual(await fix('m', 'l', '300'), saved);
  assert.deepEqual(await offered(), []);
  assert.ok(!(await unbookedRuns(server, fixing)).some(({ id }) => id === 'l'));
  assert.ok(!(await deliverable()).includes('k'));
});

test('nothing takes over while the ledger has refused the reversal it needs', async () => {
  assert.deepEqual(await fix('n', null, '100'), saved);
  await book('n');
  assert.deepEqual(await fix('o', 'n', '200'), saved);
  const store = postingStore(server, fixing);
  const reversal = (await store.postings({ state: 'pending' })).find((one) => one.key === 'acc:pay-run/n/void')!;
  await store.settle(reversal.id, { state: 'refused', refusal: 'UNKNOWN_ACCOUNT' });
  assert.ok((await server.withTenant(fixing, (client) => listRefused(client, fixing))).bookings.map(({ what }) => what).includes('Reversal of pay run paid 15 Jul 2026, 1.00 NZD'));
  assert.deepEqual(await fix('p', 'o', '300'), saved);
  assert.ok(!(await store.postings({ state: 'pending' })).some((one) => one.key === 'acc:pay-run/p'));
  const sent = await deliverable();
  assert.ok(!sent.includes('o') && !sent.includes('p'));
});

async function lock(key: string, through: string): Promise<void> {
  const store = postingStore(server, fixing);
  const posting = (await store.postings({ state: 'pending' })).find((one) => one.key === `acc:pay-run/${key}`)!;
  await store.settle(posting.id, { state: 'refused', refusal: `PERIOD_LOCKED through ${through}` });
}

test('a correction of a run locked since is booked on the first open day', async () => {
  assert.deepEqual(await fix('q', null, '100'), saved);
  await book('q');
  assert.deepEqual(await fix('r', 'q', '200'), saved);
  await lock('q/void', '2026-07-31');
  await book('q/void');
  await lock('r', '2026-07-31');
  assert.deepEqual(await fix('r', 'q', '200'), saved);
  await book('r');
  assert.deepEqual(await fix('r', 'q', '200'), {
    state: 'BOOKED',
    reason: '',
    bookedDate: '2026-08-01',
    reversalDate: '2026-08-01',
  });
  const moved = [{ date: '2026-08-01', trueDate: '2026-07-15' }];
  assert.deepEqual([await postingOf('q/void'), await postingOf('r')], [moved, moved]);
  const seen = await server.withTenant(fixing, (client) => seenReasons(client, fixing, '2026-07-31', 'NZD', '2026-04-01'));
  const ids = await inTenant(`SELECT id FROM postings WHERE external_id IN ('acc:pay-run/q/void', 'acc:pay-run/r') AND state = 'booked'`, fixing);
  const later = seen.filter(({ what, key }) => what === 'later' && ids.some(({ id }) => id === key));
  assert.deepEqual([...new Set(later.map(({ of }) => of))].sort(), ['pay_run entry of 2026-07-15', 'reversal entry of 2026-07-15']);
});

test('a correction dated in the lock, of a run dated after it, reverses nothing', async () => {
  assert.deepEqual(await fix('s', null, '100'), saved);
  await book('s');
  const early = { replaces: 's', lines: totals('200'), pay_date: '2026-07-10' };
  assert.deepEqual(await take('t', early, fixing), saved);
  const again = { ...early, replaces: 't', pay_date: '2026-07-09' };
  assert.deepEqual(await take('t2', again, fixing), saved);
  const waiting = await deliverable('2026-07-10');
  assert.ok(!['s/void', 't', 't2'].some((key) => waiting.includes(key)));
  assert.deepEqual(await take('t', early, fixing), saved);
  assert.deepEqual(await take('t2', again, fixing), saved);
  assert.deepEqual(await fix('u', 't2', '300'), saved);
  assert.ok((await deliverable('2026-07-10')).includes('s/void'));
});

test('a correction dated in the lock waits for a later one dated after it, which is booked', async () => {
  assert.deepEqual(await fix('y', null, '100'), saved);
  await book('y');
  const early = { replaces: 'y', lines: totals('200'), pay_date: '2026-07-10' };
  assert.deepEqual(await take('y2', early, fixing), saved);
  assert.deepEqual(await fix('y3', 'y2', '300'), saved);
  const sent = await deliverable('2026-07-10');
  assert.ok(sent.includes('y/void') && !sent.includes('y2') && !sent.includes('y3'));
  assert.deepEqual(await take('y2', early, fixing), saved);
});

test('a run that takes over after the reversal was queued again is not refused', async () => {
  assert.deepEqual(await fix('aa', null, '100'), saved);
  await book('aa');
  assert.deepEqual(await fix('bb', 'aa', '200'), saved);
  await lock('aa/void', '2026-07-31');
  const later = { replaces: 'bb', lines: totals('300'), pay_date: '2026-07-15' };
  assert.deepEqual(await take('cc', later, fixing), saved);
  assert.ok((await deliverable('2026-07-31')).includes('aa/void'));
  assert.deepEqual(await take('cc', later, fixing), saved);
});

test('a run booked again goes on the first open day, keeps its date and can be corrected', async () => {
  assert.deepEqual(await fix('v', null, '100'), saved);
  await lock('v', '2026-07-31');
  const shut = await bookAgain('v', '2026-07-31', '2026-07-30');
  assert.equal(typeof shut === 'object' && shut.refused[0]!.code, 'book_on');
  assert.deepEqual(await postingOf('v'), []);
  assert.equal((await bookAgain('v', '2026-07-31', '2026-08-01')), 'booked');
  assert.deepEqual(await postingOf('v'), [{ date: '2026-08-01', trueDate: '2026-07-15' }]);
  await book('v');
  assert.deepEqual(await fix('v', null, '100'), { state: 'BOOKED', reason: '', bookedDate: '2026-08-01' });
  assert.deepEqual(await fix('w', 'v', '200'), saved);
  assert.ok(!(await deliverable('2026-07-31')).includes('w'));
  assert.deepEqual(await postingOf('v/void'), []);
  assert.equal(await bookAgain('w', '2026-07-31', '2026-08-01'), 'booked');
  assert.deepEqual(await postingOf('v/void'), [{ date: '2026-08-01', trueDate: null }]);
  assert.deepEqual(await postingOf('w'), [{ date: '2026-08-01', trueDate: '2026-07-15' }]);
});

test('the runs that are held or not booked yet are listed, and no other', async () => {
  const lines = [
    { role: 'ROLE_WAGES', amount: '5' },
    { role: 'ROLE_NET_PAY_PAYABLE', amount: '5' },
  ];
  const held = { id: 'held', payDate: '2026-07-20', state: 'HELD', reason: 'UNMAPPED_ROLE' };
  const early = { ...held, id: 'early', payDate: '2026-07-10' };
  await take('held', { pay_date: held.payDate, lines }, listing);
  await take('early', { pay_date: early.payDate, lines }, listing);
  assert.deepEqual(await unbookedRuns(server, listing), [early, held]);

  await setPayAccount(server, listing, { role: 'wages', code: '477' }, who);
  await setPayAccount(server, listing, { role: 'net_pay_payable', code: '814' }, who);
  const saved = { state: 'SAVED', reason: '' };
  for (const id of ['done', 'refused', 'waiting', 'gone', 'final']) assert.deepEqual(await take(id, {}, listing), saved);
  assert.deepEqual(await take('void', { replaces: 'gone', lines: [] }, listing), { state: 'BOOKED', reason: '' });
  const posting = async (run: string) =>
    (await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:pay-run/${run}'`, listing))[0]!.id as string;
  const store = postingStore(server, listing);
  await store.settle(await posting('done'), { state: 'booked', entryId: randomUUID() });
  await store.settle(await posting('refused'), { state: 'refused', refusal: 'UNKNOWN_ACCOUNT' });
  await store.settle(await posting('final'), { state: 'refused', refusal: 'PERIOD_LOCKED through 2026-07-15' });
  const final = { id: 'final', payDate: '2026-07-15', state: 'SAVED', reason: 'NOT_POSTED PERIOD_LOCKED through 2026-07-15' };
  const waiting = { id: 'waiting', payDate: '2026-07-15', state: 'SAVED', reason: '' };
  const refused = { ...waiting, id: 'refused', reason: 'NOT_POSTED UNKNOWN_ACCOUNT' };
  assert.deepEqual(await unbookedRuns(server, listing), [early, final, refused, waiting, held]);

  const opening = { date: '2026-07-12', currency: 'NZD', lines: [] } as unknown as Opening;
  assert.equal(((await saveOpening(server, listing, opening, who.by)) as Partial<Refused>).refused, undefined);
  const before = { ...early, reason: 'BEFORE_OPENING' };
  assert.deepEqual(await unbookedRuns(server, listing), [before, final, refused, waiting, held]);
  const may = ['payroll.runs.read', 'postings.read', 'tax.returns.read'];
  const figures = () => menuFigures(server, listing, (permission) => may.includes(permission), new Date());
  assert.deepEqual(await figures(), { payRuns: { held: 2, notBooked: 1, refused: 2 }, refusedBookings: 2, gstReturn: null });
  assert.deepEqual(await listed(listing), [
    exit.done,
    [
      'early 2026-07-10 HELD BEFORE_OPENING',
      'final 2026-07-15 SAVED NOT_POSTED PERIOD_LOCKED through 2026-07-15',
      'refused 2026-07-15 SAVED NOT_POSTED UNKNOWN_ACCOUNT',
      'waiting 2026-07-15 SAVED',
      'held 2026-07-20 HELD UNMAPPED_ROLE',
    ],
  ]);
  assert.deepEqual(await listed(randomUUID()), [exit.done, ['every pay run is booked or refused']]);
  await store.settle(await posting('waiting'), { state: 'refused', refusal: 'ABANDONED' });
  assert.equal((await figures()).refusedBookings, 2);
});

async function onePass(): Promise<string[]> {
  const ledger = {
    createLedger: async () => randomUUID(),
    createAccount: async () => randomUUID(),
    appendEntry: async () => randomUUID(),
    getEntry: async () => assert.fail('nothing is read back'),
    getBalance: async () => ({ totals: [], locked_through: '', final: false }),
  };
  const store = postingStore(server, fixing);
  const delivered = await deliverPending({ tenant: fixing, store, ledger: () => ledger, clock: patient });
  return delivered.map(({ key, state }) => `${key.replace('acc:pay-run/', '')} ${state}`);
}

test('one delivery books a reversal and then the replacement saved with it', async () => {
  await onePass();
  for (const run of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']) {
    assert.deepEqual(await fix(run, null, '100'), saved);
    await onePass();
    assert.deepEqual(await fix(`${run}-again`, run, '200'), saved);
    assert.deepEqual(await onePass(), [`${run}/void booked`, `${run}-again booked`]);
  }
});

test('a run dated in closed books waits for a person, and a correction is booked on the first open day', async () => {
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${fixing}', '${user}', 'Sam')`, fixing);
  const close = (seq: number, from: string, to: string) =>
    inTenant(`INSERT INTO book_closes (tenant_id, seq, from_date, to_date, user_id) VALUES ('${fixing}', ${seq}, ${from}, ${to}, '${user}')`, fixing);
  await onePass();
  assert.deepEqual(await fix('closed', null, '100'), saved);
  await onePass();
  await close(1, 'NULL', "'2026-07-15'");

  assert.deepEqual(await fix('late', null, '100'), saved);
  assert.deepEqual(await onePass(), ['late refused']);
  assert.deepEqual(await fix('late', null, '100'), saved);

  const journal = (date: string) =>
    postingStore(server, fixing).claim({ id: randomUUID(), key: 'acc:journal/x', date } as Posting, async () => '');
  assert.deepEqual(await journal('2026-07-15'), { state: 'refused', refusal: 'PERIOD_LOCKED through 2026-07-15' });
  assert.equal(await journal('2026-07-16'), true);

  assert.deepEqual(await fix('fixed', 'closed', '200'), saved);
  assert.deepEqual(await onePass(), ['closed/void refused']);
  assert.deepEqual(await onePass(), ['closed/void booked']);
  assert.deepEqual(await onePass(), ['fixed refused']);
  assert.deepEqual(await onePass(), ['fixed booked']);
  assert.deepEqual(await fix('fixed', 'closed', '200'), {
    state: 'BOOKED',
    reason: '',
    bookedDate: '2026-07-16',
    reversalDate: '2026-07-16',
  });

  await close(2, "'2026-07-15'", 'NULL');
  assert.deepEqual(await fix('open', null, '100'), saved);
  assert.deepEqual(await onePass(), ['open booked']);
});

test('a run keeps the period it first came with, and is not refused when sent again with one', async () => {
  const period = { period_from: '2026-07-01', period_to: '2026-07-14' };
  const first = await take('without-period');
  assert.deepEqual(await take('without-period', period), first);
  const kept = await take('with-period', period);
  assert.ok('state' in kept);
  assert.deepEqual(await take('with-period'), kept);
  assert.deepEqual(await take('with-period', { period_from: '2026-07-02', period_to: '2026-07-15' }), kept);
  await take('same-period', period);
  const named = async (id: string) => {
    const { period, correction, tellingTotal } = (await payRunDetail(server, mine, id))!;
    return { period, correction, total: tellingTotal?.amount ?? null };
  };
  assert.deepEqual(
    [await named('without-period'), await named('with-period')],
    [
      { period: null, correction: false, total: '100000' },
      { period: { from: '2026-07-01', to: '2026-07-14' }, correction: false, total: '100000' },
    ],
  );
  await take('corrects', { ...period, replaces: 'with-period' });
  const [original, correction] = [await named('with-period'), await named('corrects')];
  assert.deepEqual([original.correction, original.total, correction.correction, correction.total], [false, '100000', true, null]);
});
