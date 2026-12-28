import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import type { PoolClient } from 'pg';
import { causeLinks, comparisonAnswer } from './answer.ts';
import { saveMatching } from './matching.ts';
import type { Line } from './trial-balance.ts';

const off = (code: string, ours: bigint): Line => ({ code, name: 'x', theirs: 0n, ours, foreign: false, explained: 0n, open: [] });
const comparison = { date: '2027-05-31', currency: 'NZD', small: [off('820', 5n)], unmatched: [{ code: '999', name: 'Old', theirs: 5n }], monthColumn: true, waiting: 2 };

test('a cause answers with what it was, where it can be opened and what it takes off each account', () => {
  const answer = comparisonAnswer(
    {
      ...comparison,
      causes: [
        { what: 'missing', found: [{ key: 'd1', of: 'invoice S-1 of 2027-05-10' }], parts: [{ line: '610', amount: 11500n }, { line: '200', amount: -10000n }], perhaps: true },
        { what: 'uncoded', found: [{ of: '' }], parts: [{ line: '100', amount: -1500n }], likely: { line: '440', amount: 1500n } },
      ],
      differences: [off('300', 100n), off('400', -100n)],
    },
    new Map([['d1', { to: 'invoice', id: 'd1' }]]),
  );
  assert.deepEqual([answer.date, answer.currency, answer.decimals, answer.waiting, answer.monthColumn], ['2027-05-31', 'NZD', 2, 2, true]);
  assert.deepEqual(answer.small.map(({ code, ours }) => [code, ours]), [['820', '5']]);
  assert.deepEqual(answer.causes, [
    { what: 'missing', found: [{ of: 'invoice S-1 of 2027-05-10', link: { to: 'invoice', id: 'd1' } }], on: [{ code: '610', amount: '11500' }, { code: '200', amount: '-10000' }], likely: null, perhaps: true },
    { what: 'uncoded', found: [{ of: '', link: { to: 'lines' } }], on: [{ code: '100', amount: '-1500' }], likely: { code: '440', amount: '1500' } },
  ]);
  assert.deepEqual([answer.differences[0]!.ours, answer.unmatched[0]!.theirs], ['100', '5']);
  assert.deepEqual(answer.pairs, [['300', '400']]);
});

test('a draft is linked by its own id, with nothing to look up', async () => {
  const links = await causeLinks({} as PoolClient, 'tenant', [{ what: 'draft', found: [{ key: 'w1', of: 'draft' }], parts: [] }]);
  assert.deepEqual([...links], [['w1', { to: 'draft', id: 'w1' }]]);
  const held = comparisonAnswer({ ...comparison, causes: [{ what: 'held', found: [{ of: 'held invoice' }], parts: [] }], differences: [] }, links);
  assert.deepEqual(held.causes[0]!.found, [{ of: 'held invoice', link: { to: 'held' } }]);
});

test('a matching that cannot be read is refused before anything is asked of the database', async () => {
  const none = {} as Database;
  for (const given of [{}, { code: 'Code' }, { code: 'Code', amount: 'Value', extra: 1 }, 'x', null]) {
    const saved = await saveMatching(none, 'tenant', 'user', given, '2027-05-31');
    assert.equal(saved && 'refused' in saved && saved.refused[0]!.code, 'bad_mapping', JSON.stringify(given));
  }
});
