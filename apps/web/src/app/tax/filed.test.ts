import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { filedProblem, filedView } from './filed-view.ts';
import { boxNumbers, taxReturn, taxReturnExportPath } from './return-api.ts';
import type { TaxReturn, TaxReturnItem } from '../../../../../libs/api/src/routes.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });
const item = (id: string, code: string): TaxReturnItem => ({ id, date: '2026-01-20', code, net: money('10000'), tax: money('1500'), gross: money('11500'), bankLineId: null, description: id, document: null });

const record: TaxReturn = {
  id: 'r',
  period: { start: '2026-01-01', end: '2026-02-28' },
  version: 1,
  state: 'filed',
  boxes: Object.fromEntries(boxNumbers.map((box) => [box, money(box === '15' ? '-1500' : '0')])),
  changeOnly: false,
  filedOn: '2026-03-05',
  requestedOn: null,
  decidedOn: null,
  reference: null,
  note: null,
  lines: [item('now', 'standard_sale')],
  late: [{ period: { start: '2025-11-01', end: '2025-12-31' }, items: [{ ...item('late', 'standard_sale'), reason: 'mistake', reasonBy: 'Example Owner' }] }],
};

const answering = (status: number, body: unknown) => new Api(async () => new Response(JSON.stringify(body), { status }));

test('a recorded return shows its boxes with the late entries that counted', async () => {
  const view = filedView(await taxReturn(answering(200, record), 'r', 'NZD'), 2);
  assert.match(view.title, /Filed 5 Mar 2026\.$/);
  assert.equal(view.result, 'Refund: 15.00 NZD');
  const sales = view.boxes!.find((box) => box.number === '7')!;
  assert.deepEqual(sales.entries!.map((entry) => entry.what), ['now', 'late']);
  assert.match(sales.entries![1]!.kind, /Late, from the period ending 31 Dec 2025/);
  assert.equal(view.reasons[0]!.words, '20 Jan 2026, late: GST 15.00. We forgot it, or made a clear mistake. Given by Example Owner.');
});

test('a return filed elsewhere has no figures', () => {
  const view = filedView({ ...record, state: 'external', boxes: null, lines: [], late: [] }, 2);
  assert.equal(view.boxes, null);
  assert.equal(view.result, '');
});

test('an answer for another return, another currency or with entries missing or incomplete is not shown', async () => {
  for (const body of [{ ...record, id: 'other' }, { ...record, lines: undefined }, { ...record, late: undefined }, { ...record, late: [{ period: record.late[0]!.period }] }, { ...record, late: [{ period: record.late[0]!.period, items: [item('late', 'standard_sale')] }] }]) {
    await assert.rejects(taxReturn(answering(200, body), 'r', 'NZD'), ApiError);
  }
  await assert.rejects(taxReturn(answering(200, record), 'r', 'AUD'), ApiError);
});

test('a recorded return in the currency of the books is shown, and a figure that is a number is not', async () => {
  const australian: unknown = JSON.parse(JSON.stringify(record).replaceAll('"NZD"', '"AUD"'));
  assert.deepEqual(await taxReturn(answering(200, australian), 'r', 'AUD'), australian);
  const numbered: unknown = JSON.parse(JSON.stringify(record).replace(/"amount":"(-?\d+)"/, '"amount":$1'));
  assert.notDeepEqual(numbered, record);
  await assert.rejects(taxReturn(answering(200, numbered), 'r', 'NZD'), ApiError);
});

test('a missing return says so and the file is asked by its id', async () => {
  await assert.rejects(taxReturn(answering(404, {}), 'r', 'NZD'), (error: ApiError) => filedProblem(error) === 'There is no such recorded return.');
  assert.equal(taxReturnExportPath('a/b'), '/api/tax/returns/a%2Fb/export');
});
