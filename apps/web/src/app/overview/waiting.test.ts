import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { returnRow, whatWaits } from './waiting.ts';

const accounts = ['Everyday', 'Savings'].map((label) => ({ id: label, label, currency: 'NZD', decimals: 2 }));
const invoice = { invoiceId: 'i', content: 'c', number: 'INV-1', customer: '', date: '2026-03-02', reason: 'no rate', total: null, decimals: null };
const period = { start: '2026-01-01', end: '2026-02-28', due: '2026-03-28' };

type Answer = readonly [number, unknown];

const api = (answers: Record<string, Answer>) =>
  new Api(async (path) => {
    const [status, body] = answers[path] ?? [500, { error: { code: 'internal', requestId: 'r' } }];
    return new Response(JSON.stringify(body), { status });
  });

const lines = (open: number, held: number): Answer => [200, { lines: [], next: null, open, held }];
const refused = (status: number, code: string, ...reasons: string[]): Answer => [status, { error: { code, requestId: 'r', details: reasons.map((reason) => ({ code: reason })) } }];
const quiet: Record<string, Answer> = {
  '/api/bank/accounts': [200, { accounts }],
  '/api/bank/accounts/Everyday/lines?open=true': lines(0, 0),
  '/api/bank/accounts/Savings/lines?open=true': lines(0, 0),
  '/api/invoices/held': [200, { invoices: [], next: null }],
  '/api/tax/returns': [200, { returns: [], next: null }],
};

test('only what waits is listed, each with where to go', async () => {
  const found = await whatWaits(
    api({
      ...quiet,
      '/api/bank/accounts/Savings/lines?open=true': lines(2, 1),
      '/api/invoices/held': [200, { invoices: [invoice], next: null }],
      '/api/tax/returns': [200, { returns: [], next: period }],
    }),
    'NZD',
    '2026-04-02',
  );
  assert.deepEqual(found.unread, []);
  assert.deepEqual(found.waiting.map(({ path, account, text, late }) => [path, account, text, late]), [
    ['/bank/lines', 'Savings', '2 lines to code in Savings', false],
    ['/bank/lines', 'Savings', '1 held bank line waits for a decision in Savings', false],
    ['/sales/held', undefined, '1 held invoice waits for a decision', false],
    ['/tax/return', undefined, 'GST return for 1 Jan to 28 Feb was due 28 Mar', true],
  ]);
});

test('nothing is listed when everything is zero', async () => {
  assert.deepEqual(await whatWaits(api(quiet), 'NZD', '2026-04-02'), { waiting: [], unread: [] });
});

test('when more held invoices follow the first page, the count says so', async () => {
  const { waiting } = await whatWaits(api({ ...quiet, '/api/invoices/held': [200, { invoices: [invoice, invoice], next: 'n' }] }), 'NZD', '2026-04-02');
  assert.deepEqual(waiting.map(({ text }) => text), ['More than 2 held invoices wait for a decision']);
});

test('a figure that cannot be read is named, one the user may not see or that does not apply is left out', async () => {
  const found = await whatWaits(
    api({ ...quiet, '/api/bank/accounts': refused(500, 'internal'), '/api/invoices/held': refused(403, 'forbidden'), '/api/tax/returns': refused(400, 'refused', 'not-registered') }),
    'NZD',
    '2026-04-02',
  );
  assert.deepEqual(found, { waiting: [], unread: ['the bank lines'] });
});

test('a return waits only once its period has ended, and is late only after its day', () => {
  assert.deepEqual(returnRow(period, '2026-02-28'), []);
  assert.deepEqual(returnRow(period, '2026-03-28').map(({ text, late }) => [text, late]), [['GST return for 1 Jan to 28 Feb is due 28 Mar', false]]);
});
