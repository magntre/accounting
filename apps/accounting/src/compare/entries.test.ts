import assert from 'node:assert/strict';
import test from 'node:test';
import { explainedBy, pairEntries, type Item, type Ours, type Theirs } from './entries.ts';

const end = '2026-03-31';
let count = 0;
const theirs = (code: string, day: number, net: bigint, reference = ''): Theirs => ({
  row: (count += 1),
  code,
  day: `2026-03-${String(day).padStart(2, '0')}`,
  net,
  reference,
  description: '',
});
const ours = (code: string, day: string | number, net: bigint, number = ''): Ours => ({
  entryId: `e${(count += 1)}`,
  code,
  day: typeof day === 'string' ? day : `2026-03-${String(day).padStart(2, '0')}`,
  net,
  description: '',
  documents: number ? [{ id: `d-${number}`, kind: 'invoice', number }] : [],
});
const said = (items: Item[]) =>
  items.map(({ kind, theirs: there, ours: here }) => [kind, there && `${there.code} ${there.day.slice(8)} ${there.net}`, here && `${here.code} ${here.day.slice(5)} ${here.net}`].filter(Boolean).join(' | ')).sort();
const paired = (there: Theirs[], here: Ours[]) => said(pairEntries(there, here, end).items);

const month = Array.from({ length: 500 }, (_, at) => [String(100 + (at % 7)), 1 + (at % 28), BigInt(100 + (at % 40) * 5)] as const);
const agreed = () => ({ there: month.map(([code, day, net]) => theirs(code, day, net)), here: month.map(([code, day, net]) => ours(code, day, net)).reverse() });

test('a month that agrees shows nothing', () => {
  const { there, here } = agreed();
  assert.deepEqual(paired(there, here), []);
});

test('five planted differences are each named, all together and turned round', () => {
  const planted = {
    there: [theirs('200', 3, -7000n), theirs('400', 5, 11100n), theirs('461', 9, 4500n, 'B-7'), theirs('200', 12, -99900n, 'INV-9')],
    here: [ours('200', 17, -7000n), ours('404', 5, 11100n), ours('461', 9, 4501n, 'B-7'), ours('310', 20, 25000n)],
  };
  const { there, here } = agreed();
  assert.deepEqual(paired([...there, ...planted.there], [...here, ...planted.here]), [
    'not_here | 200 12 -99900',
    'not_there | 310 03-20 25000',
    'other_account | 400 05 11100 | 404 03-05 11100',
    'other_amount | 461 09 4500 | 461 03-09 4501',
    'other_day | 200 03 -7000 | 200 03-17 -7000',
  ]);
  const turned = {
    there: planted.here.map(({ code, day, net, documents }) => theirs(code, Number(day.slice(8)), net, documents[0]?.number)),
    here: planted.there.map(({ code, day, net, reference }) => ours(code, day, net, reference)),
  };
  assert.deepEqual(paired([...there, ...turned.there], [...here, ...turned.here]), [
    'not_here | 310 20 25000',
    'not_there | 200 03-12 -99900',
    'other_account | 404 05 11100 | 400 03-05 11100',
    'other_amount | 461 09 4501 | 461 03-09 4500',
    'other_day | 200 17 -7000 | 200 03-03 -7000',
  ]);
});

test('a pair is not guessed when more than one would do', () => {
  assert.deepEqual(paired([theirs('400', 5, 500n)], [ours('404', 6, 500n), ours('408', 7, 500n)]), ['not_here | 400 05 500', 'not_there | 404 03-06 500', 'not_there | 408 03-07 500']);
  assert.deepEqual(paired([theirs('400', 5, 500n), theirs('400', 5, 600n)], [ours('400', 5, 550n)]), ['not_here | 400 05 500', 'not_here | 400 05 600', 'not_there | 400 03-05 550']);
  assert.deepEqual(paired([theirs('400', 5, 500n)], [ours('400', 5, -500n)]), ['not_here | 400 05 500', 'not_there | 400 03-05 -500']);
});

test('the same reference pairs where there are several candidates', () => {
  const there = [theirs('400', 5, 500n, 'B-1'), theirs('400', 5, 600n, 'B-2')];
  assert.deepEqual(paired(there, [ours('400', 5, 510n, 'B-1'), ours('400', 5, 610n, 'b-2')]), [
    'other_amount | 400 05 500 | 400 03-05 510',
    'other_amount | 400 05 600 | 400 03-05 610',
  ]);
});

test('equal amounts are paired in day order, and a missing one leaves the nearest days paired', () => {
  const weekly = [theirs('485', 2, 900n), theirs('485', 9, 900n), theirs('485', 16, 900n)];
  assert.deepEqual(paired(weekly, [ours('485', 3, 900n), ours('485', 10, 900n), ours('485', 17, 900n)]), [
    'other_day | 485 02 900 | 485 03-03 900',
    'other_day | 485 09 900 | 485 03-10 900',
    'other_day | 485 16 900 | 485 03-17 900',
  ]);
  assert.deepEqual(paired(weekly, [ours('485', 10, 900n), ours('485', 17, 900n)]), [
    'not_here | 485 02 900',
    'other_day | 485 09 900 | 485 03-10 900',
    'other_day | 485 16 900 | 485 03-17 900',
  ]);
});

test('receipts summed to a day, and lines summed by a document, pair without being shown', () => {
  const summed = pairEntries([theirs('090', 4, 3000n)], [ours('090', 4, 1000n), ours('090', 4, 2000n)], end);
  assert.deepEqual([summed.items, summed.daysSummed], [[], 1]);
  const gst = [ours('820', 4, -15n, 'INV-1'), ours('820', 4, -30n, 'INV-1'), ours('820', 4, -100n, 'INV-2')];
  assert.deepEqual(paired([theirs('820', 4, -45n, 'INV-1'), theirs('820', 4, -100n, 'INV-2')], gst), []);
});

test('a day is paired as a total only as one line against several on the same side of the books', () => {
  const mixed: [Theirs[], Ours[], string[]][] = [
    [[theirs('090', 4, 500n), theirs('090', 4, -200n)], [ours('090', 4, 300n)], ['not_here | 090 04 -200', 'other_amount | 090 04 500 | 090 03-04 300']],
    [[theirs('090', 4, 100n), theirs('090', 4, 500n)], [ours('090', 4, 200n), ours('090', 4, 400n)], ['not_here | 090 04 100', 'not_here | 090 04 500', 'not_there | 090 03-04 200', 'not_there | 090 03-04 400']],
  ];
  for (const [there, here, expected] of mixed) {
    const found = pairEntries(there, here, end);
    assert.equal(found.daysSummed, 0);
    assert.deepEqual(said(found.items), expected);
  }
});

test('the side with fewer lines takes the nearest days in order, and what is over is shown', () => {
  assert.deepEqual(paired([theirs('090', 10, 7n)], [ours('090', 1, 7n), ours('090', 9, 7n), ours('090', 20, 7n)]), [
    'not_there | 090 03-01 7',
    'not_there | 090 03-20 7',
    'other_day | 090 10 7 | 090 03-09 7',
  ]);
  assert.deepEqual(paired([theirs('090', 5, 9n), theirs('090', 8, 9n)], [ours('090', 3, 9n), ours('090', 9, 9n), ours('090', 20, 9n)]), [
    'not_there | 090 03-20 9',
    'other_day | 090 05 9 | 090 03-03 9',
    'other_day | 090 08 9 | 090 03-09 9',
  ]);
  const many = pairEntries(Array.from({ length: 2001 }, () => theirs('090', 4, 7n)), Array.from({ length: 2000 }, () => ours('090', 9, 7n)), end).items;
  assert.equal(many.filter(({ kind }) => kind === 'other_day').length, 2000);
  assert.equal(many.filter(({ kind }) => kind === 'not_here').length, 1);
});

test('a payment dated past the month pairs, and nothing else of ours past it is shown', () => {
  const found = pairEntries([theirs('090', 31, 800n)], [ours('090', '2026-04-02', 800n), ours('090', '2026-04-03', 55n)], end);
  assert.deepEqual(said(found.items), ['other_day | 090 31 800 | 090 04-02 800']);
  assert.equal(explainedBy(found.items, '090', end), -800n);
});

test('an entry and its undoing leave nothing', () => {
  assert.deepEqual(paired([theirs('400', 2, 70n, 'R'), theirs('400', 8, -70n, 'R')], [ours('404', 3, 90n, 'B-9'), ours('404', 6, -90n, 'B-9')]), []);
});

const moved = (entryId: string, day: number, net: bigint): Ours[] => [{ ...ours('820', day, net), entryId }, { ...ours('820', day, -net), entryId }];

test('GST moved within an entry is not paired with anything, though two payments of a day move the same amount', () => {
  const here = [...moved('paid-1', 16, 300n), ...moved('paid-2', 16, 300n), ours('820', 16, -45n)];
  assert.deepEqual(paired([theirs('820', 3, -300n), theirs('820', 16, -45n)], here), ['not_here | 820 03 -300']);
});

test('half a GST move stays in sight', () => {
  const [half] = moved('paid-1', 16, 300n);
  assert.deepEqual(paired([], [half]), ['not_there | 820 03-16 300']);
});

test('a GST move their file shows too is paired line for line', () => {
  assert.deepEqual(paired([theirs('820', 16, 300n), theirs('820', 16, -300n)], [...moved('paid-1', 16, 300n), ...moved('paid-2', 16, 300n)]), []);
});

test('each account is explained by what is listed for it', () => {
  const { items } = pairEntries([theirs('400', 5, 500n), theirs('461', 9, 40n)], [ours('404', 5, 500n), ours('461', 9, 41n), ours('461', 20, 7n)], end);
  assert.deepEqual(['400', '404', '461'].map((code) => explainedBy(items, code, end)), [-500n, 500n, 8n]);
});
