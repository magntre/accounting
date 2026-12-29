import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BankReconciliation } from '../../../../libs/api/src/routes.ts';
import { linesUpTo, unfit } from './reconciled.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const report = {
  date: '2026-04-30',
  books: nzd('100'),
  statement: { amount: nzd('100'), from: 'typed' },
  groups: [{ why: 'no_line' }],
  unexplained: nzd('0'),
} as unknown as BankReconciliation;

test('each reason a day cannot be recorded as reconciled is named', () => {
  const code = (given: Partial<BankReconciliation>, books = '100', day = '2026-05-01') => unfit({ ...report, ...given }, books, day)?.code;
  assert.equal(code({}), undefined);
  assert.equal(code({}, '100', '2026-04-30'), 'day_not_reached');
  assert.equal(code({}, '100', '2026-04-29'), 'day_not_reached');
  assert.equal(code({ statement: null }), 'no_statement');
  assert.equal(code({}, '99'), 'books_changed');
  for (const why of ['uncoded', 'held', 'waiting', 'refused', 'differs']) assert.equal(code({ groups: [{ why }] as BankReconciliation['groups'] }), 'not_all_booked');
  for (const why of ['left_out', 'entry_later', 'line_later']) assert.equal(code({ groups: [{ why }] as BankReconciliation['groups'] }), undefined);
  assert.equal(code({ unexplained: nzd('1') }), 'not_explained');
});

test('the mark of the bank lines ignores their order and changes with a line added, left out or altered up to the day', () => {
  const line = (id: string, date: string, amount: bigint, excluded = false) => ({ id, date, amount, excluded });
  const held = [line('a', '2026-04-01', 5n), line('b', '2026-04-02', -5n)];
  const mark = linesUpTo(held, '2026-04-02');
  assert.equal(linesUpTo([...held].reverse(), '2026-04-02'), mark);
  assert.equal(linesUpTo([...held, line('c', '2026-04-03', 1n)], '2026-04-02'), mark);
  for (const other of [[held[0]!], [...held, line('c', '2026-04-02', 1n)], [held[0]!, line('b', '2026-04-02', -5n, true)], [held[0]!, line('b', '2026-04-02', -6n)]]) {
    assert.notEqual(linesUpTo(other, '2026-04-02'), mark);
  }
});
