import assert from 'node:assert/strict';
import test from 'node:test';
import { status } from '@grpc/grpc-js';
import type { Entry } from '../../../../libs/ledger/src/index.ts';
import { deliverPending } from './deliver.ts';
import { answer, fake } from '../../test/outbox.ts';
import { verifyBooked } from './verify.ts';

test('the missing accounts are opened under their own keys and the entry is appended in line order', async () => {
  const { delivery, sent, lines } = fake();
  const [done] = await deliverPending(delivery);
  assert.deepEqual([done.state, done.entryId], ['booked', 'entry-1']);
  assert.equal(lines[0].ledgerAccount, 'ledger-bank');
  assert.deepEqual(sent, [
    'createAccount ["tenant-a","ledger-1","acc:acct/bank","BALANCE_RULE_NONE"]',
    'appendEntry ["tenant-a","ledger-1",{"external_id":"acc:opening/1","posting_date":"2026-04-01","lines":[' +
      '{"account_id":"ledger-bank","side":"SIDE_DEBIT","amount":"100","currency":"NZD"},' +
      '{"account_id":"ledger-opening","side":"SIDE_CREDIT","amount":"100","currency":"NZD"}]}]',
  ]);
});

test('an account named by two lines is opened once', async () => {
  const { delivery, sent, lines } = fake();
  lines.push({ ...lines[0] });
  await deliverPending(delivery);
  assert.equal(sent.filter((call) => call.startsWith('createAccount')).length, 1);
});

test('an answer that settles nothing is tried three times with growing waits, then the command stops', async () => {
  for (const code of [status.UNAVAILABLE, status.ABORTED, status.DEADLINE_EXCEEDED, status.UNKNOWN]) {
    const { delivery, sent, waits, failures, postings } = fake(['a', 'b']);
    failures.appendEntry = [answer(code), answer(code), answer(code)];
    const done = await deliverPending(delivery);
    assert.deepEqual(done.map(({ key, state }) => `${key} ${state}`), ['a pending']);
    assert.match(done[0].why!, new RegExp(status[code]));
    assert.deepEqual(waits, [500, 1000]);
    const appends = sent.filter((call) => call.startsWith('appendEntry'));
    assert.deepEqual([appends.length, new Set(appends).size], [3, 1]);
    assert.equal(postings[0].state, 'pending');
  }
});

test('a retry that is answered books the posting, and the next one follows', async () => {
  const { delivery, failures } = fake(['a', 'b']);
  failures.createAccount = [answer(status.UNAVAILABLE)];
  failures.appendEntry = [answer(status.INTERNAL)];
  const done = await deliverPending(delivery);
  assert.deepEqual(done.map(({ state }) => state), ['booked', 'booked']);
});

test('a conflict keeps the ledger entry id, and a refusal keeps its code', async () => {
  const cases: [Error, string, string | null, string | null][] = [
    [answer(status.ALREADY_EXISTS, { 'magntre-entry-id': 'theirs' }), 'conflicted', 'theirs', null],
    [
      answer(status.FAILED_PRECONDITION, {
        'magntre-refusal': 'PERIOD_LOCKED',
        'magntre-locked-through': '2026-05-31',
      }),
      'refused',
      null,
      'PERIOD_LOCKED through 2026-05-31',
    ],
    [answer(status.INVALID_ARGUMENT), 'refused', null, 'INVALID_ARGUMENT'],
  ];
  for (const [error, state, entryId, refusal] of cases) {
    const { delivery, failures, waits } = fake();
    failures.appendEntry = [error];
    const [done] = await deliverPending(delivery);
    assert.deepEqual([done.state, done.entryId, done.refusal, waits], [state, entryId, refusal, []]);
  }
});

test('a missing grant or record stops at once and leaves the posting pending', async () => {
  for (const [method, code] of [
    ['appendEntry', status.PERMISSION_DENIED],
    ['appendEntry', status.NOT_FOUND],
    ['createAccount', status.ALREADY_EXISTS],
    ['createAccount', status.INVALID_ARGUMENT],
  ] as const) {
    const { delivery, failures, waits, sent } = fake();
    failures[method] = [answer(code)];
    const [done] = await deliverPending(delivery);
    assert.deepEqual([done.state, waits], ['pending', []]);
    assert.equal(sent.filter((call) => call.startsWith(method)).length, 1);
  }
});

test('invoices whose sale the ledger refused are held once the postings have been sent', async () => {
  const { delivery, postings } = fake();
  const seen: string[] = [];
  delivery.store.holdUnbooked = async () => {
    seen.push(...postings.map(({ state }) => state));
  };
  await deliverPending(delivery);
  assert.deepEqual(seen, ['booked']);
});

test('verify tells an entry that differs in any field', async () => {
  const changes: ((entry: Entry) => void)[] = [
    (entry) => (entry.external_id = 'other'),
    (entry) => (entry.posting_date = '2026-04-02'),
    (entry) => (entry.lines[0].account_id = 'other'),
    (entry) => (entry.lines[0].side = 'SIDE_CREDIT'),
    (entry) => (entry.lines[0].currency = 'AUD'),
    (entry) => entry.lines.reverse(),
    (entry) => (entry.lines[1].amount = '101'),
    (entry) => (entry.reverses_entry_id = 'other'),
  ];
  for (const change of changes) {
    const { delivery, entries } = fake();
    await deliverPending(delivery);
    change(entries.get('entry-1')!);
    assert.equal((await verifyBooked(delivery).next()).value?.found, 'different');
  }
});

test('verify tells a booked entry that is there from one that is missing or differs', async () => {
  const { delivery, entries, failures } = fake(['a', 'b', 'c']);
  await deliverPending(delivery);
  entries.delete('entry-2');
  entries.get('entry-3')!.lines[0].amount = '101';
  const found = [];
  for await (const one of verifyBooked(delivery)) found.push(one);
  assert.deepEqual(found.map((one) => `${one.key} ${one.found}`), ['a same', 'b missing', 'c different']);
  const reading = verifyBooked(delivery);
  assert.equal((await reading.next()).value?.key, 'a');
  failures.getEntry = [1, 2, 3].map(() => answer(status.UNAVAILABLE));
  await assert.rejects(reading.next(), /UNAVAILABLE/);
});

test('a reversal names the entry it reverses, and one reversed by another entry is refused once', async () => {
  const { delivery, sent, failures, postings } = fake(['acc:opening/1/void']);
  postings[0].reverses = 'entry-0';
  const trailers = { 'magntre-refusal': 'ALREADY_REVERSED', 'magntre-reversed-by-entry-id': 'theirs' };
  failures.appendEntry = [answer(status.FAILED_PRECONDITION, trailers)];
  const [done] = await deliverPending(delivery);
  assert.deepEqual([done.state, done.refusal], ['refused', 'ALREADY_REVERSED by theirs']);
  const appends = sent.filter((call) => call.startsWith('appendEntry'));
  assert.equal(appends.length, 1);
  assert.match(appends[0], /"reverses_entry_id":"entry-0"/);
});

test('a posting that may not be sent yet is passed over, and the next one goes', async () => {
  const { delivery, postings } = fake(['a', 'b']);
  delivery.store.claim = async ({ key }) => key !== 'a';
  const done = await deliverPending(delivery);
  assert.deepEqual([done.map(({ key }) => key), postings[0]!.state], [['b'], 'pending']);
});

test('a claim reads the locked day of the ledger, and one that fails passes its posting over', async () => {
  const { delivery, sent, postings } = fake(['a', 'b']);
  const read: string[] = [];
  delivery.store.claim = async ({ key }, lockedThrough) => {
    if (key !== 'a') return true;
    read.push(await lockedThrough());
    throw new Error('the database is away');
  };
  const [done, ...others] = await deliverPending(delivery);
  assert.deepEqual([done!.why, others.map(({ key }) => key), read], ['the database is away', ['b'], ['2026-07-31']]);
  assert.ok(sent[0]!.startsWith(`getBalance ["${delivery.tenant}","${postings[0]!.ledger}",`), sent[0]);
  assert.equal(postings[0]!.state, 'pending');
});
