import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedNotes } from './shown.ts';

const at = new Date('2026-07-01T00:00:00Z');
const line = { amount: -700n, held: true, gone: false, excluded: null };

test('pending lines, the held sum, the balance and the last pull are shown', () => {
  const state = { pulledAt: at, balance: { amount: 12_345n, at }, pending: [{ date: '2026-07-01', amount: -5n, description: 'Card' }] };
  const lines = [line, line, { ...line, gone: true }, { ...line, excluded: 'twice' }, { ...line, held: false }];
  assert.deepEqual(feedNotes(state, lines, 'NZD', new Date('2026-07-03T00:00:00Z')), [
    'pending 2026-07-01 -0.05 Card',
    'held: 2 lines, -14.00, not counted',
    'balance at the bank 123.45, as of 2026-07-01T00:00:00.000Z',
    'last pulled 2026-07-01T00:00:00.000Z',
  ]);
});

test('a pull over two days old is marked, and an account without a feed has no notes', () => {
  const state = { pulledAt: at, balance: null, pending: [] };
  const late = new Date('2026-07-03T00:00:00.001Z');
  assert.deepEqual(feedNotes(state, [], 'NZD', late), ['last pulled 2026-07-01T00:00:00.000Z [over two days ago]']);
  assert.deepEqual(feedNotes({ ...state, pulledAt: null }, [], 'NZD', late), []);
});
