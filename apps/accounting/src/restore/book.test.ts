import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryLedger } from '../../test/memory-ledger.ts';
import { bookAgain } from './book.ts';
import { differing, withoutWaiting } from './compare.ts';
import type { Booked, ToBook } from './load.ts';

const clock = { wait: async () => {}, random: () => 0 };

function posting(id: string, reverses: string | null = null): Booked {
  const lines = [
    { account: 'bank', side: reverses ? ('credit' as const) : ('debit' as const), amount: '9007199254740993', currency: 'NZD' },
    { account: 'sales', side: reverses ? ('debit' as const) : ('credit' as const), amount: '9007199254740993', currency: 'NZD' },
  ];
  return { id, key: `acc:${id}`, date: '2027-04-01', reverses, lines };
}

const plan = (entries: Booked[]): ToBook => ({
  books: { timeZone: 'UTC' },
  accounts: ['bank', 'sales'],
  chart: [],
  history: [],
  entries,
  conflicted: [],
  waiting: [],
});

test('a reversal is booked after what it reverses and names the new entry', async () => {
  const ledger = memoryLedger();
  const ids = await bookAgain(ledger, 'tenant', plan([posting('undo', 'first'), posting('first')]), clock);
  const held = ledger.entriesOf(ids.books);
  assert.deepEqual(held.map(({ external_id }) => external_id), ['acc:first', 'acc:undo']);
  assert.equal(held[1]!.reverses_entry_id, ids.entries.get('first'));
  assert.deepEqual(held[0]!.lines.map(({ account_id }) => account_id), [ids.accounts.get('bank'), ids.accounts.get('sales')]);
  assert.deepEqual(await bookAgain(ledger, 'tenant', plan([posting('first'), posting('undo', 'first')]), clock), ids);
  assert.equal(ledger.entriesOf(ids.books).length, 2);
});

test('other content under a key, and a reversal of nothing booked, stop the booking by name', async () => {
  const ledger = memoryLedger();
  await bookAgain(ledger, 'tenant', plan([posting('first')]), clock);
  const other = { ...posting('first'), date: '2027-04-02' };
  await assert.rejects(bookAgain(ledger, 'tenant', plan([other]), clock), /booking acc:first: .*restore into a new tenant/);
  await assert.rejects(bookAgain(ledger, 'tenant', plan([posting('undo', 'gone')]), clock), /acc:undo reverses one that is not booked/);
});

test('each balance that is not the same is named, one side or both', () => {
  const before = new Map([['d, account 1, NZD', 'debit 5.00'], ['d, account 2, NZD', 'credit 5.00']]);
  const now = new Map([['d, account 1, NZD', 'debit 5.00'], ['d, account 3, NZD', 'credit 5.00']]);
  assert.deepEqual(differing(before, now), [
    'd, account 2, NZD: credit 5.00 in the export, nothing in the ledger now',
    'd, account 3, NZD: nothing in the export, credit 5.00 in the ledger now',
  ]);
});

test('a pending posting the ledger already holds is left out only when it says the same', () => {
  const accounts = new Map([['bank', 'L1'], ['sales', 'L2']]);
  const line = (key: string, account: string, side: 'SIDE_DEBIT' | 'SIDE_CREDIT', amount: string, date = '2027-04-01') =>
    ({ entry_id: key, entry_external_id: key, posting_date: date, side, amount, currency: 'NZD', account_id: account });
  const both = (key: string, amount: string, date?: string) =>
    [line(key, 'L1', 'SIDE_DEBIT', amount, date), line(key, 'L2', 'SIDE_CREDIT', amount, date)];
  const unlike = ['other', 'moved', 'swapped', 'account', 'currency', 'half', 'more'];
  const waiting = ['same', ...unlike, 'absent'].map((id) => ({ ...posting(id), key: id }));
  const [{ lines: [{ amount }] }] = waiting as [Booked];
  const changed = (key: string, change: object) => both(key, amount).map((held, at) => (at ? held : { ...held, ...change }));
  const held = [
    ...both('booked', '7'),
    ...both('same', amount).toReversed(),
    ...both('other', `${amount}0`),
    ...both('moved', amount, '2027-04-02'),
    ...both('swapped', amount).map((held) => ({ ...held, side: held.side === 'SIDE_DEBIT' ? 'SIDE_CREDIT' : 'SIDE_DEBIT' }) as const),
    ...changed('account', { account_id: 'L3' }),
    ...changed('currency', { currency: 'AUD' }),
    ...both('half', amount).slice(1),
    ...both('more', amount),
    line('more', 'L1', 'SIDE_DEBIT', amount),
  ];
  const rest = withoutWaiting(held, waiting, accounts);
  assert.equal(rest.held, 1);
  assert.deepEqual([...new Set(rest.lines.map(({ entry_external_id }) => entry_external_id))], ['booked', ...unlike]);
});
