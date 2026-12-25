import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refusedByAccount } from './feed-import.ts';
import { mayBeSame, readPull, sortPull, type FeedLine, type FeedRefusal, type ImportRequest, type Kept, type Pull } from './feed.ts';

const now = new Date('2026-07-10T00:00:00Z');
const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const given = { id: 'a', date: '2026-07-02', amount: money('-500'), description: 'Payee' };
const request = (change: Partial<ImportRequest> = {}): ImportRequest => ({
  bank_account_id: 'account',
  from_date: '2026-07-01',
  to_date: '2026-07-09',
  pulled_at: '2026-07-10T00:00:00Z',
  lines: [given],
  ...change,
});
const reason = (change: Partial<ImportRequest>) => {
  const read = readPull(request(change), now);
  return 'refusal' in read ? `${read.refusal.reason} ${read.refusal.message}` : 'read';
};
const withLine = (change: object) => reason({ lines: [{ ...given, ...change }] });

test('a request is read with its amounts as whole minor units', () => {
  const read = readPull(request({ lines: [{ ...given, previous_id: '' }] }), now) as Pull;
  assert.deepEqual(read.lines, [{ row: 0, id: 'a', previous: undefined, date: '2026-07-02', amount: -500n, description: 'Payee', currency: 'NZD' }]);
  assert.equal(read.pulledAt.toISOString(), '2026-07-10T00:00:00.000Z');
});

test('a bad line is named by its index and field, never by its value', () => {
  for (const [change, field] of [
    [{ id: '' }, 'id'],
    [{ id: 'x'.repeat(129) }, 'id'],
    [{ id: 'é' }, 'id'],
    [{ previous_id: '\n' }, 'previous_id'],
    [{ date: '2026-02-30' }, 'date'],
    [{ date: '2026-06-30' }, 'date'],
    [{ date: '2026-07-10' }, 'date'],
    [{ amount: null }, 'amount'],
    [{ amount: money('1.00') }, 'amount'],
    [{ amount: money('007') }, 'amount'],
    [{ amount: money('0') }, 'amount'],
    [{ amount: money('9223372036854775808') }, 'amount'],
    [{ description: 'a\tb' }, 'description'],
    [{ description: 'x'.repeat(501) }, 'description'],
  ] as const) {
    assert.equal(withLine(change), `BAD_LINE line 0: ${field}`);
  }
  for (const amount of ['-9223372036854775808', '9223372036854775807']) {
    assert.equal(withLine({ amount: money(amount) }), 'read');
  }
  assert.equal(withLine({ amount: money('-9223372036854775809') }), 'BAD_LINE line 0: amount');
  assert.equal(reason({ lines: [given, { ...given, id: 'b', date: '' }] }), 'BAD_LINE line 1: date');
});

test('a request is refused for its range, time, size or a repeated id', () => {
  for (const change of [{ from_date: '2026-07-10' }, { to_date: 'today' }, { pulled_at: '2026-07-10' }, { pulled_at: '2026-02-30T00:00:00Z' }]) {
    assert.match(reason(change), /^BAD_REQUEST/);
  }
  assert.equal(reason({ pulled_at: '2026-07-10T00:05:00Z' }), 'read');
  assert.match(reason({ pulled_at: '2026-07-10T12:05:01+12:00' }), /^CLOCK_AHEAD/);
  const many = Array.from({ length: 1001 }, (_, index) => ({ ...given, id: String(index) }));
  assert.match(reason({ lines: many }), /^TOO_MANY_LINES/);
  assert.equal(reason({ lines: many.slice(1) }), 'read');
  assert.equal(reason({ lines: [given, given] }), 'SAME_ID_TWICE line 1: id');
});

test('pending lines and the balance are read, and refused by their place', () => {
  const card = { date: '2026-08-01', amount: money('-5'), description: 'Card' };
  const balance = { amount: money('0'), as_of: '2026-07-10T00:05:00Z' };
  const read = readPull(request({ pending: { lines: [card] }, balance }), now);
  assert.ok(!('refusal' in read));
  assert.deepEqual(read.pending, [{ row: 0, date: '2026-08-01', amount: -5n, description: 'Card', currency: 'NZD' }]);
  const nothing = readPull(request({ pending: { lines: [{ ...card, amount: money('0') }] } }), now) as Pull;
  assert.equal(nothing.pending?.[0].amount, 0n);
  assert.deepEqual(read.balance, { amount: 0n, currency: 'NZD', at: new Date('2026-07-10T00:05:00Z') });
  const refused = (change: Partial<ImportRequest>) => {
    const { refusal } = readPull(request(change), now) as FeedRefusal;
    return [refusal.reason, refusal.at?.line, refusal.at?.field];
  };
  for (const [change, field] of [[{ date: 'Card' }, 'date'], [{ amount: null }, 'amount'], [{ amount: money('1.5') }, 'amount'], [{ description: 'a\nb' }, 'description']] as const) {
    assert.deepEqual(refused({ pending: { lines: [card, { ...card, ...change }] } }), ['BAD_PENDING_LINE', 1, field]);
  }
  assert.deepEqual(refused({ pending: { lines: Array(501).fill(card) } }), ['TOO_MANY_PENDING', undefined, undefined]);
  assert.deepEqual(refused({ balance: { ...balance, amount: money('1.5') } }), ['BAD_BALANCE', undefined, 'amount']);
  for (const as_of of ['2026-07-10', '2026-07-10T00:05:01Z']) {
    assert.deepEqual(refused({ balance: { ...balance, as_of } }), ['BAD_BALANCE', undefined, 'as_of']);
  }
});

test('a feed writes only to the account bound to it, in its currency and in order', () => {
  const pull = readPull(request(), now) as Pull;
  const account = { currency: 'NZD', firstDate: '2026-07-01', subject: 'feed', pulledAt: pull.pulledAt };
  const why = (change: object | undefined) =>
    refusedByAccount(pull, change && { ...account, ...change }, 'feed')?.refusal.reason;
  assert.equal(why({}), undefined);
  assert.equal(why(undefined), 'UNKNOWN_ACCOUNT');
  assert.equal(why({ subject: null }), 'NOT_BOUND');
  assert.equal(why({ subject: 'other' }), 'NOT_BOUND');
  assert.equal(why({ currency: 'AUD' }), 'CURRENCY_MISMATCH');
  const foreign = refusedByAccount(pull, { ...account, currency: 'AUD' }, 'feed')?.refusal;
  assert.deepEqual([foreign?.message, foreign?.at], ['line 0: currency', { line: 0, field: 'currency' }]);
  assert.equal(why({ pulledAt: new Date(pull.pulledAt.getTime() + 1) }), 'STALE_PULL');
  const card = { row: 0, date: '2026-07-02', amount: -5n, description: 'Card', currency: 'AUD' };
  const held = refusedByAccount({ ...pull, pending: [card] }, account, 'feed')?.refusal;
  assert.deepEqual([held?.reason, held?.at], ['CURRENCY_MISMATCH', { line: 0, field: 'currency' }]);
});

const line = (id: string, more: Partial<FeedLine> = {}): FeedLine => ({
  row: 0,
  id,
  date: '2026-07-02',
  amount: -500n,
  description: 'Payee',
  currency: 'NZD',
  ...more,
});
const kept = (key: string, more: Partial<Kept> = {}): Kept => ({
  line: key,
  version: 1,
  date: '2026-07-02',
  amount: -500n,
  description: 'Payee',
  own: true,
  held: false,
  gone: false,
  matched: false,
  fileOnly: false,
  ...more,
});
const filed = (key: string, more: Partial<Kept> = {}) => kept(key, { own: false, ...more });
const sorting = (lines: FeedLine[], ids: [string, string][] = [], stored: Kept[] = []) =>
  sortPull({ from: '2026-07-01', to: '2026-07-09', lines }, { ids: new Map(ids), lines: stored }, '2026-07-01');
const sorted = (lines: FeedLine[], ids: [string, string][] = [], stored: Kept[] = []) => {
  const { counts, add, aliases } = sorting(lines, ids, stored);
  const { added, known, held, before_start } = counts;
  return { counts: [added, known, held, before_start], add: add.map((one) => `${one.id}${one.held ? ' held' : ''}`), aliases };
};

test('new lines are added, even two alike, and known ids are left', () => {
  const result = sorted([line('a'), line('b'), line('c')], [['a', 'stored']], [kept('stored')]);
  assert.deepEqual(result, { counts: [2, 1, 0, 0], add: ['b', 'c'], aliases: [] });
});

test('a previous id names a stored line once, and not one the request has already', () => {
  const ids: [string, string][] = [['old', 'first'], ['kept', 'second']];
  const lines = [line('n1', { previous: 'old' }), line('n2', { previous: 'old' }), line('kept'), line('n3', { previous: 'kept' })];
  const result = sorted(lines, ids, [kept('first'), kept('second')]);
  assert.deepEqual(result, { counts: [2, 2, 0, 0], add: ['n2', 'n3'], aliases: [{ id: 'n1', line: 'first' }] });
});

test('a line before the first date is counted and not stored', () => {
  assert.deepEqual(sorted([line('a', { date: '2026-06-30' })]).counts, [0, 0, 0, 1]);
});

test('as many lines are held as file lines could be them, in date and id order', () => {
  const lines = [line('c'), line('a'), line('b'), line('d', { amount: 1n })];
  const result = sorted(lines, [], [filed('one'), filed('two')]);
  assert.deepEqual(result, { counts: [2, 0, 2, 0], add: ['a held', 'b held', 'c', 'd'], aliases: [] });
});

test('a held file line and a gone uncoded one hold nothing back', () => {
  for (const state of [{ held: true }, { gone: true }]) {
    assert.deepEqual(sorted([line('a')], [], [filed('one', state)]).add, ['a']);
  }
  assert.deepEqual(sorted([line('a')], [], [filed('one', { gone: true, matched: true })]).add, ['a held']);
});

test('a held line already waiting uses up the line it may be', () => {
  const waiting = kept('waiting', { held: true });
  assert.deepEqual(sorted([line('x'), line('a')], [['x', 'waiting']], [waiting, filed('one')]).add, ['a']);
  assert.deepEqual(sorted([line('x'), line('a')], [['x', 'waiting']], [waiting, filed('one'), filed('two')]).add, ['a held']);
});

test('other values under a known id add a version, decided by the first id in date and id order', () => {
  const ids: [string, string][] = [['b', 'stored'], ['a', 'stored']];
  const { counts, versions } = sorting(
    [line('b', { amount: -900n }), line('a', { amount: -600n })],
    ids,
    [kept('stored', { version: 2 })],
  );
  assert.deepEqual(versions, [{ line: 'stored', number: 3, date: '2026-07-02', amount: -600n, description: 'Payee' }]);
  assert.deepEqual([counts.known, counts.changed, counts.gone], [1, 1, 0]);
  for (const change of [{ date: '2026-07-03' }, { description: 'Other' }]) {
    const version = { line: 'stored', number: 2, date: '2026-07-02', amount: -500n, description: 'Payee', ...change };
    assert.deepEqual(sorting([line('a', change)], ids, [kept('stored')]).versions, [version]);
  }
});

test('a line of this feed in the range with none of its ids in the request is gone, until one returns', () => {
  const stored = [
    kept('absent'),
    kept('outside', { date: '2026-07-10' }),
    kept('already', { gone: true }),
    filed('file', { amount: 1n }),
    kept('returned', { gone: true }),
  ];
  const result = sorting([line('r')], [['r', 'returned']], stored);
  assert.deepEqual([result.gone, result.back, result.counts.gone], [['absent'], ['returned'], 1]);
});

test('a line dated on an end of the range is gone when absent', () => {
  const stored = [kept('first', { date: '2026-07-01' }), kept('last', { date: '2026-07-09' }), kept('before', { date: '2026-06-30' })];
  assert.deepEqual(sorting([], [], stored).gone, ['first', 'last']);
});

test('as many new and waiting lines as can be are near a gone one each', () => {
  const moved = (key: string, date: string) => kept(key, { date, matched: true, gone: true });
  const waiting = kept('waiting', { date: '2026-07-06', held: true });
  const stored = [moved('early', '2026-07-04'), moved('late', '2026-07-07'), waiting];
  assert.deepEqual(sorted([line('w'), line('new', { date: '2026-07-01' })], [['w', 'waiting']], stored).add, ['new held']);
  const one = [moved('only', '2026-07-04'), waiting];
  assert.deepEqual(sorted([line('w'), line('new', { date: '2026-07-01' })], [['w', 'waiting']], one).add, ['new']);
});

test('a new id near a matched gone line of its amount is held, once for each', () => {
  const moved = (date: string, more: Partial<Kept> = {}) => kept('old', { date, matched: true, ...more });
  const held = (stored: Kept) => sorting([line('new'), line('second')], [], [stored]).add.map((one) => one.held);
  assert.deepEqual(held(moved('2026-07-05')), [true, false]);
  assert.deepEqual(held(moved('2026-06-29', { gone: true })), [true, false]);
  assert.deepEqual(held(moved('2026-07-06')), [false, false]);
  assert.deepEqual(held(moved('2026-07-02', { amount: -501n })), [false, false]);
  assert.deepEqual(held(moved('2026-07-02', { matched: false })), [false, false]);
});

test('a held line can be joined only to a filed line of its day or a coded gone line nearby', () => {
  const wanted = { date: '2026-07-05', amount: -500n };
  const stored: Kept = { line: 'l', version: 1, description: 'Payee', ...wanted, own: false, held: false, gone: false, matched: false, fileOnly: false };
  const fits = (change: Partial<Kept>) => mayBeSame(wanted, { ...stored, ...change });
  const moved = { own: true, gone: true, matched: true };
  assert.equal(fits({}), true);
  assert.equal(fits({ gone: true, matched: true }), true);
  assert.equal(fits({ ...moved, date: '2026-07-02' }), true);
  assert.equal(fits({ ...moved, date: '2026-07-08' }), true);
  for (const change of [
    { date: '2026-07-04' },
    { amount: -501n },
    { held: true },
    { gone: true },
    { own: true },
    { ...moved, matched: false },
    { ...moved, gone: false },
    { ...moved, held: true },
    { ...moved, date: '2026-07-09' },
    { ...moved, amount: -501n },
    { fileOnly: true, date: '2026-07-09' },
    { fileOnly: true, date: '2026-07-04', amount: -501n },
  ]) {
    assert.equal(fits(change), false, Object.keys(change).join());
  }
  assert.equal(fits({ fileOnly: true, date: '2026-07-02' }), true);
  assert.equal(fits({ fileOnly: true, date: '2026-07-08' }), true);
});

test('a feed line up to 3 days from a file line of its amount is held, one for each file line', () => {
  const file = (key: string, date: string) => filed(key, { date, fileOnly: true });
  const held = (dates: string[], stored: Kept[]) =>
    sorting(dates.map((date, index) => line(String(index), { date })), [], stored).add.map((one) => one.held);
  assert.deepEqual(held(['2026-07-05'], [file('a', '2026-07-02')]), [true]);
  assert.deepEqual(held(['2026-07-06'], [file('a', '2026-07-02')]), [false]);
  assert.deepEqual(held(['2026-07-03', '2026-07-04'], [file('a', '2026-07-02')]), [true, false]);
  assert.deepEqual(held(['2026-07-03', '2026-07-04'], [file('a', '2026-07-04')]), [false, true]);
  assert.deepEqual(held(['2026-07-03', '2026-07-05'], [file('a', '2026-07-02'), file('b', '2026-07-06')]), [true, true]);
  assert.deepEqual(held(['2026-07-03'], [filed('earlier feed', { date: '2026-07-02' })]), [false]);
});

test('a line of the same date as a gone coded one takes it before an earlier near one', () => {
  const gone = kept('gone', { date: '2026-07-05', gone: true, matched: true });
  const fresh = [line('early', { date: '2026-07-04' }), line('same', { date: '2026-07-05' })];
  assert.deepEqual(sorting(fresh, [], [gone]).add.map((one) => one.held), [false, true]);
});

test('a held line waiting near a file line uses it up', () => {
  const file = filed('one', { date: '2026-07-04', fileOnly: true });
  const waiting = kept('waiting', { held: true });
  assert.deepEqual(sorted([line('x'), line('a', { date: '2026-07-03' })], [['x', 'waiting']], [waiting, file]).add, ['a']);
});
