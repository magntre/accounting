import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, pairing, type Stored } from './duplicates.ts';
import type { Line } from './statement.ts';

const line = (row: number, description: string, amount = -500n, date = '2026-04-02'): Line => ({ row, date, amount, description });
let lines = 0;
const stored = (description: string, changed: Partial<Stored> = {}): Stored => ({
  line: String(lines++),
  date: '2026-04-02',
  amount: -500n,
  description,
  source: 'file',
  fileRow: null,
  twin: false,
  ...changed,
});
const sorted = (lines: Line[], others: Stored[]) => classify(lines, others, 'file');

test('of equal rows as many are known as lines are stored, whatever the case or spelling of accents', () => {
  const three = [line(2, 'Café'), line(3, 'CAFÉ'), line(4, 'cafe\u0301')];
  assert.deepEqual(sorted(three, []), ['new', 'new', 'new']);
  assert.deepEqual(sorted(three, [stored('café'), stored('café')]), ['known', 'known', 'new']);
  assert.deepEqual(sorted([line(2, 'Café')], [stored('café'), stored('café')]), ['known']);
});

test('the same date and amount with another description or source is only possible, once for each stored line', () => {
  assert.deepEqual(sorted([line(2, 'Rent'), line(3, 'Power')], [stored('Water')]), ['possible', 'new']);
  assert.deepEqual(sorted([line(2, 'Rent')], [stored('Rent', { source: 'feed' })]), ['possible']);
  assert.deepEqual(sorted([line(2, 'Water'), line(3, 'Rent')], [stored('Rent')]), ['new', 'known']);
  assert.deepEqual(sorted([line(2, 'Rent', 500n), line(3, 'Rent', -500n, '2026-04-03')], [stored('Rent')]), ['new', 'new']);
});

test('a row stored from the same file is that row, and takes its line before any other row does', () => {
  const rows = [line(2, 'Rent'), line(3, 'Rent')];
  assert.deepEqual(sorted(rows, [stored('Rent', { fileRow: 3 })]), ['new', 'stored']);
  assert.deepEqual(sorted(rows, [stored('Rent', { fileRow: 2 })]), ['stored', 'new']);
});

test('a row up to 3 days from a line of a feed is possible, once for each such line, after the dates that match', () => {
  const fed = (date: string, changed: Partial<Stored> = {}) => stored('Card 12', { source: 'feed', twin: true, date, ...changed });
  const rows = (...dates: string[]) => dates.map((date, index) => line(index + 2, 'Rent', -500n, date));
  assert.deepEqual(sorted(rows('2026-04-05'), [fed('2026-04-02')]), ['possible']);
  assert.deepEqual(sorted(rows('2026-04-06'), [fed('2026-04-02')]), ['new']);
  assert.deepEqual(sorted(rows('2026-04-03', '2026-04-04'), [fed('2026-04-02')]), ['possible', 'new']);
  assert.deepEqual(sorted(rows('2026-04-03', '2026-04-04'), [fed('2026-04-04')]), ['new', 'possible']);
  assert.deepEqual(sorted(rows('2026-04-04', '2026-04-07'), [fed('2026-04-05'), fed('2026-04-01')]), ['possible', 'possible']);
  assert.deepEqual(sorted(rows('2026-04-03'), [fed('2026-04-02', { twin: false })]), ['new']);
  assert.deepEqual(sorted(rows('2026-04-03'), [fed('2026-04-02', { amount: -501n })]), ['new']);
});

test('a line known by two dates or amounts is the twin of one row only', () => {
  const file = stored('Rent', { line: 'joined', date: '2026-04-05' });
  const fed = stored('Card 12', { line: 'joined', source: 'feed', twin: true });
  const rows = (...dates: string[]) => dates.map((date, index) => line(index + 2, 'Rent', -500n, date));
  assert.deepEqual(sorted(rows('2026-04-05', '2026-04-03'), [file, fed]), ['known', 'new']);
  assert.deepEqual(sorted(rows('2026-04-03', '2026-04-04'), [file, fed]), ['possible', 'new']);
  const both = [line(2, 'Rent', -500n, '2026-04-05'), line(3, 'Rent', -550n, '2026-04-03')];
  assert.deepEqual(sorted(both, [file, { ...fed, amount: -550n }]), ['known', 'new']);
});

test('thousands of lines of one amount pair up, also where each has to make room for the next', () => {
  const dated = (day: number) => ({ date: new Date(day * 86_400_000).toISOString().slice(0, 10), amount: -500n });
  const each = Array.from({ length: 5000 }, (_, index) => index);
  const chain = pairing(each.map((index) => dated(20_000 + 3 * index)));
  assert.ok(each.slice(1).every((index) => chain(dated(20_000 + 3 * index - 2))));
  assert.ok(chain(dated(19_997)));
  assert.equal(chain(dated(19_997)), false);
  const crowded = pairing(each.map((index) => dated(20_000 + (index % 4))));
  assert.equal(each.filter((index) => crowded(dated(20_001 + (index % 4)))).length, 5000);
});
