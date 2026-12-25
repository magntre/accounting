import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refusedCover, type Cover, type Earlier } from './rules.ts';

const period = { frequency: 'weekly', from: parseDate('2025-06-02'), to: parseDate('2025-06-08') } as const;
const old: Earlier = { id: 'old', frequency: 'weekly', from: '2025-06-02', to: '2025-06-08', replaced: false, paid: ['cook'] };
const code = (cover: Partial<Cover>, ...earlier: Earlier[]) =>
  refusedCover({ ...period, paid: ['cook'], ...cover }, earlier)?.refused[0]!.code;

test('nobody is paid twice for days that another run covers', () => {
  assert.equal(code({}), undefined);
  assert.equal(code({}, old), 'already_paid');
  assert.equal(code({ paid: ['chef'] }, old), undefined);
});

test('a run is replaced once, by one for the same period that still pays everyone', () => {
  const replaces = 'old';
  assert.equal(code({ replaces }, old), undefined);
  assert.equal(code({ replaces, paid: ['cook', 'chef'] }, old), undefined);
  assert.equal(code({ replaces }), 'unknown_run');
  assert.equal(code({ replaces }, { ...old, replaced: true }), 'not_current');
  assert.equal(code({ replaces, frequency: 'fortnightly' }, old), 'other_period');
  assert.equal(code({ replaces, from: parseDate('2025-06-03') }, old), 'other_period');
  assert.equal(code({ replaces, to: parseDate('2025-06-09') }, old), 'other_period');
  assert.equal(code({ replaces, paid: ['chef'] }, old), 'would_drop');
  assert.equal(code({ replaces }, old, { ...old, id: 'another' }), 'already_paid');
});
