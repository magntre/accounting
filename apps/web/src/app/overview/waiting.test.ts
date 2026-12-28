import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { menuFigures, refusedBookings } from './figures-api.ts';
import { waitingRows } from './waiting.ts';

const period = { start: '2026-01-01', end: '2026-02-28', due: '2026-03-28' };
const account = (label: string, toCode: number, held: number) => ({ id: label, label, toCode, held, ...(held > 0 && { heldLine: `held in ${label}` }) });
const rows = (...asked: Parameters<typeof waitingRows>) => waitingRows(...asked).map(({ label, detail, count, late, path, query }) => [label, detail, count, late, path, query]);

test('each kind that waits is one row with its count and where to go', () => {
  const figures = {
    bankAccounts: [account('Everyday', 0, 1), account('Savings', 3, 0), account('Card', 2, 0)],
    heldInvoices: 2,
    draftBills: 1,
    refusedBookings: 1,
    payRuns: { held: 1, notBooked: 2 },
    gstReturn: { ...period, days: -5 },
  };
  assert.deepEqual(rows(figures, '2026-04-02'), [
    ['GST return, 1 Jan to 28 Feb', 'Late: was due 28 Mar', 1, true, '/tax/return', { periodEnd: '2026-02-28' }],
    ['Bank lines to code', '3 in Savings, 2 in Card', 5, false, '/bank/lines', { account: 'Savings' }],
    ['Held bank line', 'In Everyday', 1, false, '/bank/lines', { account: 'Everyday', line: 'held in Everyday' }],
    ['Held invoices', 'Waiting for your decision', 2, false, '/sales/held', undefined],
    ['Draft bill to approve', 'Not in the books yet', 1, false, '/purchases/bills', { show: 'drafts' }],
    ['Refused booking', 'Why, and what to do', 1, false, '/overview/refused', undefined],
    ['Pay runs not booked', '1 held until its set-up is fixed, 2 not yet booked', 3, false, undefined, undefined],
  ]);
});

test('a return for a period from before the books says how to get past it', () => {
  const [row] = waitingRows({ gstReturn: { ...period, days: -5, beforeBooks: true } }, '2026-04-02');
  assert.deepEqual([row?.detail, row?.late, row?.path], ['Late: was due 28 Mar, and starts before these books. Once it is filed, open this and record it under Returns filed in the old system.', true, '/tax/return']);
});

test('more than one refused booking is said in the plural', () => {
  assert.equal(waitingRows({ refusedBookings: 2 }, '2026-04-02')[0]!.label, 'Refused bookings');
});

test('each account of a row that spans several has its own way to its lines', () => {
  const [row] = waitingRows({ bankAccounts: [account('Savings', 3, 0), account('Card', 2, 0)] }, '2026-04-02');
  assert.deepEqual(row!.parts, [
    { account: 'Savings', query: { account: 'Savings' }, text: '3 in Savings' },
    { account: 'Card', query: { account: 'Card' }, text: '2 in Card' },
  ]);
  const [held] = waitingRows({ bankAccounts: [account('Savings', 0, 1), account('Card', 0, 2)] }, '2026-04-02');
  assert.deepEqual(held!.parts!.map(({ query }) => query), [{ account: 'Savings', line: 'held in Savings' }, { account: 'Card', line: 'held in Card' }]);
  const both = waitingRows({ bankAccounts: [account('Savings', 3, 1)] }, '2026-04-02');
  assert.deepEqual(both.map(({ query }) => query), [{ account: 'Savings' }, { account: 'Savings', line: 'held in Savings' }]);
});

test('pay runs refused and waiting lead to the list that books them', () => {
  assert.deepEqual(rows({ payRuns: { held: 0, notBooked: 1, refused: 2 } }, '2026-04-02'), [
    ['Pay runs not booked', '2 refused and waiting for you, 1 not yet booked', 3, false, '/overview/refused', undefined],
  ]);
});

test('nothing waits when every figure is zero, absent or not yet due to be looked at', () => {
  assert.deepEqual(rows({}, '2026-04-02'), []);
  assert.deepEqual(rows({ bankAccounts: [account('Everyday', 0, 0)], heldInvoices: 0, refusedBookings: 0, payRuns: { held: 0, notBooked: 0 }, gstReturn: null }, '2026-04-02'), []);
  assert.deepEqual(rows({ gstReturn: { ...period, days: 28 } }, '2026-02-28'), []);
});

test('a return is late only after its day, in words', () => {
  const said = (days: number) => waitingRows({ gstReturn: { ...period, days } }, '2026-03-27').map(({ detail, late }) => [detail, late]);
  assert.deepEqual(said(1), [['Due 28 Mar, in 1 day', false]]);
  assert.deepEqual(said(0), [['Due today, 28 Mar', false]]);
  assert.deepEqual(said(-1), [['Late: was due 28 Mar', true]]);
});

test('figures and refused bookings of another shape are not shown', async () => {
  const answering = (body: unknown) => new Api(async () => new Response(JSON.stringify(body)));
  assert.deepEqual(await menuFigures(answering({ heldInvoices: 1 })), { heldInvoices: 1 });
  await assert.rejects(menuFigures(answering({ heldInvoices: '1' })), { code: 'bad_answer' });
  await assert.rejects(menuFigures(answering({ refusedBookings: -1 })), { code: 'bad_answer' });
  await assert.rejects(menuFigures(answering({ openingGst: 'yes' })), { code: 'bad_answer' });
  await assert.rejects(menuFigures(answering({ bankAccounts: [{ id: 'a' }] })), { code: 'bad_answer' });
  await assert.rejects(menuFigures(answering({ bankAccounts: [{ ...account('a', 0, 1), heldLine: 7 }] })), { code: 'bad_answer' });
  await assert.rejects(menuFigures(answering({ gstReturn: { ...period, days: 1.5 } })), { code: 'bad_answer' });
  const booking = { posting: 'p', key: 'k', date: '2026-02-20', what: 'Invoice', reason: 'r', action: 'a', state: 'refused' };
  const listed = (amount: string, currency?: string) => answering({ total: 1, bookings: [{ ...booking, amounts: [{ total: { amount, currency }, decimals: 2 }] }] });
  assert.equal((await refusedBookings(listed('23000', 'NZD'))).total, 1);
  await assert.rejects(refusedBookings(listed('1.5', 'NZD')), { code: 'bad_answer' });
  await assert.rejects(refusedBookings(answering({ total: 1, bookings: [{ ...booking, amounts: [], step: 'bank' }] })), { code: 'bad_answer' });
  await assert.rejects(refusedBookings(listed('23000')), { code: 'bad_answer' });
  await assert.rejects(refusedBookings(answering({ total: 1, bookings: [{ key: 'k' }] })), { code: 'bad_answer' });
});

test('unsettled GST on unpaid items comes first and leads to the opening page', () => {
  const [row] = rows({ openingGst: true, draftBills: 1 }, '2026-04-02');
  assert.deepEqual(row, ['GST on unpaid items not settled', 'Paying or crediting them waits for this', 1, false, '/settings/opening', undefined]);
  assert.deepEqual(rows({ openingGst: false }, '2026-04-02'), []);
});
