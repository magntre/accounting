import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, type Stored } from './duplicates.ts';
import type { Line } from './statement.ts';

const line = (row: number, description: string, amount = -500n, date = '2026-04-02'): Line => ({ row, date, amount, description });
const stored = (description: string, changed: Partial<Stored> = {}): Stored => ({
  date: '2026-04-02',
  amount: -500n,
  description,
  source: 'file',
  fileRow: null,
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
