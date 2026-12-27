import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../../api.ts';
import { owedRows, owedSide } from './owed-summary.ts';

const answering = (body: unknown) => ({ get: async () => body }) as unknown as Api;
const total = (currency: string, count: number, overdueCount: number) => ({
  currency,
  decimals: 2,
  owing: { amount: '1478500', currency },
  count,
  overdue: { amount: overdueCount ? '322000' : '0', currency },
  overdueCount,
});

test('each currency gives what is owed and what is overdue', () => {
  assert.deepEqual(owedRows({ totals: [total('NZD', 4, 2), total('USD', 1, 0)] }, 'receivable', 'NZD'), [
    { currency: 'NZD', count: '4 open invoices', owing: '14,785.00', late: '3,220.00 overdue on 2 invoices' },
    { currency: 'USD', count: '1 open invoice', owing: '14,785.00 USD', late: '' },
  ]);
  assert.equal(owedRows({ totals: [total('NZD', 1, 1)] }, 'payable', 'NZD')[0]?.count, '1 open bill');
});

test('a side the person may not see is none, and a reply that is not a summary is refused', async () => {
  assert.equal(await owedSide(answering({ date: '2026-09-12' }), 'payable'), null);
  assert.deepEqual(await owedSide(answering({ date: '2026-09-12', payable: { totals: [] } }), 'payable'), { totals: [] });
  const split = { ...total('NZD', 1, 0), owing: { amount: '1.5', currency: 'NZD' } };
  for (const body of [{}, { payable: {} }, { payable: { totals: [{ currency: 'NZD' }] } }, { payable: { totals: [split] } }]) {
    await assert.rejects(owedSide(answering(body), 'payable'), { code: 'bad_answer' });
  }
});

test('the two parts ask once between them, and a later look asks again', async () => {
  let asks = 0;
  const api = { get: async () => (asks++, { date: '2026-09-12' }) } as unknown as Api;
  await Promise.all([owedSide(api, 'receivable'), owedSide(api, 'payable')]);
  assert.equal(asks, 1);
  await owedSide(api, 'payable');
  assert.equal(asks, 2);
});

test('a failed request fails both parts, and a later look asks again', async () => {
  let asks = 0;
  const api = { get: async () => (asks++ ? { date: '2026-09-12' } : Promise.reject(new Error('down'))) } as unknown as Api;
  const both = await Promise.allSettled([owedSide(api, 'receivable'), owedSide(api, 'payable')]);
  assert.deepEqual(both.map(({ status }) => status), ['rejected', 'rejected']);
  assert.equal(await owedSide(api, 'payable'), null);
});
