import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { bankReconciliation } from './reports-api.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const asked = { account: 'a', date: '2026-04-30' };
const answer = {
  date: '2026-04-30',
  account: { id: 'a', code: '1000', label: 'Everyday account' },
  currency: 'NZD',
  decimals: 2,
  books: nzd('100'),
  statement: null,
  reconciled: null,
  difference: null,
  groups: [{ why: 'uncoded', total: nzd('-5'), items: [{ date: '2026-04-29', otherDate: null, description: 'Card', amount: nzd('-5'), lineId: 'l', entryId: null }] }],
  unexplained: null,
  causes: [],
  opening: null,
  newestLine: null,
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
};
const paths: string[] = [];
const answering = (body: unknown, given: Parameters<typeof bankReconciliation>[1] = asked) =>
  bankReconciliation({ get: async (path: string) => (paths.push(path), body) } as unknown as Api, given);

test('an answer for another day or account, or with a word this page does not know, is refused', async () => {
  assert.equal((await answering(answer)).books.amount, '100');
  await answering(answer, { ...asked, statement: '-50' });
  assert.deepEqual(paths, ['/api/reports/bank-reconciliation?account=a&date=2026-04-30', '/api/reports/bank-reconciliation?account=a&date=2026-04-30&statement=-50']);
  const record = { id: 'r', date: '2026-04-30', statement: nzd('1'), books: nzd('1'), by: 'Aroha', at: '2026-05-02T00:00:00Z' };
  for (const changed of [null, { books: null, lines: true }, { books: nzd('2'), lines: false }]) {
    assert.deepEqual((await answering({ ...answer, reconciled: { ...record, changed } })).reconciled, { ...record, changed });
  }
  for (const wrong of [
    { date: '2026-04-29' },
    { account: { ...answer.account, id: 'b' } },
    { account: { id: 'a' } },
    { difference: { amount: '1.5', currency: 'NZD' } },
    { unexplained: { amount: '1', currency: 'USD' } },
    { statement: { amount: { amount: '1', currency: 'USD' }, from: 'typed' } },
    { opening: { date: '2026-04-01', amount: { amount: '1', currency: 'USD' } } },
    { groups: [{ ...answer.groups[0], total: { amount: '-5', currency: 'USD' } }] },
    { groups: [{ ...answer.groups[0], items: [{ ...answer.groups[0]!.items[0], amount: { amount: '-5', currency: 'USD' } }] }] },
    { groups: [{ ...answer.groups[0], items: [{ ...answer.groups[0]!.items[0], date: 'April' }] }] },
    { books: { amount: '100', currency: 'USD' } },
    { causes: ['weather'] },
    { reconciled: { id: 'r', date: '2026-04-30', statement: nzd('1'), books: nzd('1'), by: 'Aroha', at: '2026-05-02T00:00:00Z', changed: {} } },
    { groups: [{ ...answer.groups[0], why: 'lost' }] },
  ]) await assert.rejects(answering({ ...answer, ...wrong }), { status: 502 });
});
