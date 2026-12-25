import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refusedByAccount } from './feed-import.ts';
import { readPull, sortPull, type FeedLine, type ImportRequest, type Pull } from './feed.ts';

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
const filed = { date: '2026-07-02', amount: -500n, description: 'From a file', source: 'file', fileRow: null } as const;
const sorted = (lines: FeedLine[], ids: [string, string][] = [], candidates = [] as (typeof filed)[]) => {
  const { counts, add, aliases } = sortPull(lines, { ids: new Map(ids), candidates }, '2026-07-01');
  const { added, known, held, before_start } = counts;
  return { counts: [added, known, held, before_start], add: add.map((one) => `${one.id}${one.held ? ' held' : ''}`), aliases };
};

test('new lines are added, even two alike, and known ids are left', () => {
  const result = sorted([line('a'), line('b'), line('c')], [['a', 'stored']]);
  assert.deepEqual(result, { counts: [2, 1, 0, 0], add: ['b', 'c'], aliases: [] });
});

test('a previous id names a stored line once, and not one the request has already', () => {
  const ids: [string, string][] = [['old', 'first'], ['kept', 'second']];
  const result = sorted([line('n1', { previous: 'old' }), line('n2', { previous: 'old' }), line('kept'), line('n3', { previous: 'kept' })], ids);
  assert.deepEqual(result, { counts: [2, 2, 0, 0], add: ['n2', 'n3'], aliases: [{ id: 'n1', line: 'first' }] });
});

test('a line before the first date is counted and not stored', () => {
  assert.deepEqual(sorted([line('a', { date: '2026-06-30' })]).counts, [0, 0, 0, 1]);
});

test('as many lines are held as file lines could be them, in date and id order', () => {
  const lines = [line('c'), line('a'), line('b'), line('d', { amount: 1n })];
  const result = sorted(lines, [], [filed, filed]);
  assert.deepEqual(result, { counts: [2, 0, 2, 0], add: ['a held', 'b held', 'c', 'd'], aliases: [] });
});
