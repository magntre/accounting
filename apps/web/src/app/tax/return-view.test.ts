import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { boxNumbers, returnPreview } from './return-api.ts';
import { alreadyRecorded, entryOf, returnProblem, returnView } from './return-view.ts';
import type { TaxReturnItem, TaxReturnPreview, TaxReturnRecord } from '../../../../../libs/api/src/routes.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });

const item = (id: string, code: string, gross: string, tax: string, more: Partial<TaxReturnItem> = {}): TaxReturnItem => ({
  id,
  date: '2026-02-10',
  code,
  net: money(String(BigInt(gross) - BigInt(tax))),
  tax: money(tax),
  gross: money(gross),
  bankLineId: null,
  description: 'HARBOUR HARDWARE',
  document: null,
  ...more,
});

function preview(more: Partial<TaxReturnPreview> = {}): TaxReturnPreview {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    period: { start: '2026-01-01', end: '2026-02-28', due: '2026-03-28' },
    currency: 'NZD',
    boxes: Object.fromEntries(boxNumbers.map((box) => [box, money('0')])),
    toPay: money('0'),
    rounding: money('0'),
    lines: [],
    late: [],
    lateReasons: [],
    unfiled: { count: 0, items: [] },
    unclaimed: [],
    uncodedLines: 0,
    warnings: [],
    unsettled: { count: 0, postings: [] },
    holding: [],
    ...more,
  };
}

const view = (more: Partial<TaxReturnPreview> = {}, today = '2026-03-02') => returnView(preview(more), 2, today);

test('a box holds the entries of its codes, and box 13 shows their tax', () => {
  const shown = view({
    lines: [
      item('a', 'standard_sale', '11500', '1500', { document: { id: 'd', kind: 'invoice', number: 'INV-1', party: 'Kowhai Cafe' } }),
      item('b', 'zero_sale', '5000', '0'),
      item('c', 'import_tax', '900', '900'),
      item('e', 'exempt', '700', '0'),
    ],
  });
  const ids = (number: string) => shown.boxes.find((box) => box.number === number)!.entries?.map(({ id }) => id);
  assert.deepEqual([ids('5'), ids('6'), ids('7'), ids('11'), ids('13'), ids('8')], [['a', 'b'], ['b'], ['a'], [], ['c'], undefined]);
  assert.equal(shown.boxes[0]!.entries![0]!.what, 'invoice INV-1, Kowhai Cafe');
  assert.equal(shown.boxes.find((box) => box.number === '13')!.entries![0]!.amount, '9.00');
  assert.deepEqual(shown.aside.map(({ entries }) => entries.map(({ id }) => id)), [['e']]);
});

test('the result is money to pay, a refund or nothing', () => {
  assert.equal(view({ toPay: money('123450') }).result, 'To pay: 1,234.50 NZD');
  assert.equal(view({ toPay: money('-1200') }).result, 'Refund: 12.00 NZD');
  assert.equal(view().result, 'Nothing to pay.');
  assert.equal(view({ toPay: money('12345678901234567890') }).result, 'To pay: 123,456,789,012,345,678.90 NZD');
  assert.equal(view().empty, 'Nothing booked in this period.');
});

test('what is left out is said: uncoded lines, unclaimed and earlier entries', () => {
  const one = view({ uncodedLines: 1, unfiled: { count: 140, items: [item('a', 'standard_sale', '115', '15')] }, unclaimed: [item('b', 'standard_purchase', '115', '15')] });
  assert.equal(one.uncoded, '1 bank line up to 28 Feb 2026 is not coded, so not in these figures.');
  assert.deepEqual(
    one.aside.map(({ title, total }) => [title, total]),
    [
      ['1 purchase without a tax invoice, in no box', 1],
      ['140 entries from earlier periods not recorded as filed', 140],
    ],
  );
  assert.match(one.heldBack, /^1 purchase is left out/);
  const from = (id: string, kind: 'bill' | 'invoice') => item(id, 'standard_purchase', '115', '15', { document: { id: `${id}-document`, kind, number: '7', party: 'Harbour Cafe' } });
  assert.deepEqual(view({ unclaimed: [from('c', 'bill'), from('d', 'invoice')] }).aside[0]!.entries.map(({ bill }) => bill), ['c-document', undefined]);
  assert.equal(view().aside.length, 0);
  assert.equal(view().heldBack, '');
});

test('late entries are listed in their box when counted, and apart when not', () => {
  const late = (id: string, advice: 'include' | 'amend' | 'reason_needed', included: boolean) => ({ ...item(id, 'standard_sale', '11500', '1500'), advice, ground: 'ground', included });
  const seen = view({ late: [{ period: { start: '2025-11-01', end: '2025-12-31', due: '2026-01-15' }, items: [late('a', 'include', true), late('b', 'amend', false), late('c', 'reason_needed', false), late('d', 'include', false)] }] });
  const boxFive = seen.boxes.find(({ number }) => number === '5')!.entries!;
  assert.deepEqual(boxFive.map(({ id, kind }) => [id, kind.split('. ')[1]]), [['a', 'Late, from the period ending 31 Dec 2025']]);
  assert.equal(seen.empty, '');
  const group = (end: string, id: string, code: string) => ({ period: { start: '2025-09-01', end, due: '2026-01-15' }, items: [{ ...late(id, 'reason_needed', true), code }] });
  const two = view({ late: [group('2025-10-31', 'e', 'exempt_sale'), group('2025-12-31', 'f', 'standard_sale')] });
  assert.deepEqual(
    two.aside.map(({ entries }) => entries.map(({ id, kind }) => [id, kind.split('. ')[1]])),
    [[['e', 'Late, from the period ending 31 Oct 2025']]],
  );
  assert.deepEqual(
    seen.aside.map(({ title, entries }) => [title, entries.map(({ id }) => id)]),
    [
      ['1 late entry in no box: amend the return it belongs to', ['b']],
      ['1 late entry in no box: this screen cannot yet give the reason needed to count it, so it is in no return: ask Inland Revenue, or your accountant if you have one, how to include it', ['c']],
      ['1 late entry in no box: left out by choice', ['d']],
    ],
  );
});

test('a rounding difference is said, and two uncoded lines are counted', () => {
  assert.equal(view({ rounding: money('-1') }).rounding, 'Box 15 differs from the GST of the lines by \u22120.01, from rounding.');
  assert.equal(view().rounding, '');
  assert.match(view({ uncodedLines: 2 }).uncoded, /^2 bank lines .* are not coded/);
});

test('warnings and bookings not made are carried over', () => {
  const shown = view({
    warnings: [{ code: 'negative-sales', message: 'Refunds are more than sales.' }],
    unsettled: { count: 1, postings: [{ key: 'k', date: '2026-02-01', state: 'refused', refusal: null }] },
  });
  assert.deepEqual(shown.warnings, ['Refunds are more than sales.']);
  assert.match(shown.unsettled.refused, /refused/);
});

test('what holds the period up is named, with what there is to do', () => {
  const shown = view({
    unsettled: { count: 4, postings: [{ key: 'k', date: '2026-02-01', state: 'refused', refusal: null }] },
    holding: [
      { what: 'Bank line: EXAMPLE FUEL', date: '2026-02-01', state: 'refused' },
      { what: 'Invoice INV-1, Kowhai Cafe', date: '2026-02-03', state: 'pending' },
      { what: 'Pay run x', date: '2026-02-04', state: 'conflicted' },
    ],
  });
  assert.deepEqual(shown.holding, [
    'Bank line: EXAMPLE FUEL, 1 Feb 2026: refused by the ledger',
    'Invoice INV-1, Kowhai Cafe, 3 Feb 2026: on the way to the ledger, nothing to press',
    'Pay run x, 4 Feb 2026: differs from what the ledger holds',
  ]);
  assert.equal(shown.holdingMore, 'The first 3 of 4 are listed.');
  assert.equal(shown.unsettled.refused, 'At least 1 booking refused by the ledger is not in these figures.');
});

test('a period that has not ended says so', () => {
  assert.equal(view({}, '2026-02-28').running, 'This period has not ended, so the figures will change.');
  assert.equal(view({}, '2026-03-01').running, '');
});

test('the preview is asked for the period named, and a half answer or another period is refused', async () => {
  const sent: unknown[] = [];
  const answering = (body: object) =>
    new Api(async (path, options) => {
      sent.push([path, options.body]);
      return new Response(JSON.stringify(body));
    });
  await returnPreview(answering(preview()), undefined);
  await returnPreview(answering(preview()), '2026-02-28');
  assert.deepEqual(sent, [
    ['/api/tax/returns/preview', '{}'],
    ['/api/tax/returns/preview', '{"periodEnd":"2026-02-28"}'],
  ]);
  await assert.rejects(returnPreview(answering(preview()), '2026-04-30'), { code: 'bad_answer' });
  for (const bad of [
    { boxes: {} },
    { toPay: { amount: '0', currency: 'AUD' } },
    { rounding: { amount: '1.5', currency: 'NZD' } },
    { lines: [{ ...item('a', 'standard_sale', '115', '15'), gross: money('1'.repeat(31)) }] },
    { unclaimed: [{ ...item('a', 'standard_purchase', '115', '15'), date: null }] },
    { unfiled: { count: 1, items: [{ ...item('a', 'standard_sale', '115', '15'), document: {} }] } },
    { warnings: [{ code: 'negative-sales' }] },
    { unsettled: { count: 1 } },
    { unsettled: { count: 1, postings: [null] } },
    { holding: undefined },
    { holding: [{ what: 'Invoice' }] },
    { period: { start: '2026-01-01', end: '2026-02-28' } },
    { id: undefined },
    { late: [{ period: {}, items: [] }] },
    { late: [{ period: { end: '2025-12-31' }, items: [{ ...item('a', 'standard_sale', '115', '15'), advice: 'include' }] }] },
    { late: [{ period: { end: '2025-12-31' }, items: [{ ...item('a', 'standard_sale', '115', '15'), advice: 'skip', included: false }] }] },
    { lines: [item('a', 'standard_sale', '115', '15', { bankAccountId: 'a' })] },
    { lines: [{ ...item('a', 'standard_sale', '115', '15', { bankLineId: 'l' }), bankAccountId: null }] },
  ]) {
    await assert.rejects(returnPreview(answering({ ...preview(), ...bad }), undefined), { code: 'bad_answer' });
  }
});

test('a period already recorded points at the first return listed for it, its newest version', () => {
  const filed = new ApiError(400, 'refused', 'r', [{ code: 'filed' }]);
  const record = (id: string, end: string) => ({ id, period: { start: '2026-01-01', end } }) as TaxReturnRecord;
  const returns = [record('b', '2026-04-30'), record('a', '2026-04-30'), record('c', '2026-02-28')];
  assert.deepEqual(alreadyRecorded(filed, returns, '2026-04-30'), { id: 'b' });
  assert.deepEqual(alreadyRecorded(filed, returns, '2026-03-31'), { id: undefined });
  assert.equal(alreadyRecorded(new ApiError(400, 'refused', 'r', [{ code: 'period' }]), returns, '2026-04-30'), undefined);
});

test('a refusal says what to do', () => {
  const refused = (code: string) => returnProblem(new ApiError(400, 'refused', 'r', [{ code }]));
  assert.match(refused('not-registered'), /not registered for GST/);
  assert.match(refused('period'), /last day of a period/);
  assert.match(refused('no_books'), /not set up/);
  assert.match(refused('not-built'), /is not built/);
  assert.match(refused('unknown-tax-code'), /GST code/);
});

test('leads from an entry coded on a bank line to that line', () => {
  const money = { amount: '11500', currency: 'NZD' };
  const coded: TaxReturnItem = { id: 'd', date: '2026-01-20', code: 'standard_sale', net: money, tax: money, gross: money, bankLineId: 'l', bankAccountId: 'a', description: 'Deposit', document: null };
  assert.deepEqual(entryOf(coded, 2).line, { account: 'a', line: 'l', show: 'all' });
  assert.equal(entryOf({ ...coded, document: { id: 'i', kind: 'invoice', number: '1', party: 'Invented Party' } }, 2).line, undefined);
  assert.equal(entryOf({ ...coded, bankLineId: null, bankAccountId: undefined }, 2).line, undefined);
});
