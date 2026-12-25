import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { declarationColumns, electableRates, readDeclarations } from './file.ts';
import { decimalOf } from '../records/cells.ts';
import { planDeclarations, type Stored } from './plan.ts';

const today = parseDate('2026-12-01');
const people = new Map([
  ['E1', { id: 'p1', born: '1990-05-05' }],
  ['E2', { id: 'p2', born: '1990-05-05' }],
]);

function planned(rows: string[], stored: Stored[] = []) {
  const read = readDeclarations([declarationColumns.join(), ...rows].join('\n'), today);
  return 'refused' in read ? read : planDeclarations(read.values, stored, people, electableRates(today));
}
const refusals = (rows: string[], stored?: Stored[]) => {
  const plan = planned(rows, stored);
  return 'refused' in plan ? plan.refused.join('\n') : '';
};
const written = (rows: string[], stored?: Stored[]) => {
  const plan = planned(rows, stored);
  assert.ok('writes' in plan, refusals(rows, stored));
  return plan;
};

const row = 'E1,2026-05-01,2026-05-04,M SL,member,3.5,54000.5';
const recorded: Stored = {
  employee: 'E1',
  dated: parseDate('2026-05-01'),
  received: parseDate('2026-05-04'),
  taxCode: 'M SL',
  kiwisaver: 'member',
  rate: '3.5',
  esctCents: 5_400_050n,
};

test('a declaration is added once and kept as declared', () => {
  const [write] = written([row, 'E2,2026-05-01,2026-05-01,ND,not-a-member,none,none']).writes;
  assert.deepEqual(write, { personId: 'p1', declaration: { row: 2, ...recorded } });
  assert.deepEqual(written([row], [recorded]), { writes: [], unchanged: 1 });
  const later = 'E1,2026-06-01,2026-06-01,S,to-be-enrolled,default,0';
  assert.equal(written([later], [recorded]).writes.length, 1);
});

test('the rates an employee can choose are written as percentages', () => {
  assert.deepEqual([350n, 400n, 1000n, 1005n].map(decimalOf), ['3.5', '4', '10', '10.05']);
  for (const rate of ['default', 'reduced', 'nothing', '4', '6', '8', '10']) {
    assert.equal(written([row.replace('3.5', rate)]).writes.length, 1, rate);
  }
});

test('what cannot be taken is refused by row and column', () => {
  const cases: [string, RegExp][] = [
    ['E9,2026-05-01,2026-05-04,M,member,3.5,0', /^row 2, employee: is not an employee/],
    ['E1,2026-05-05,2026-05-04,M,member,3.5,0', /dated: is on or before the day received/],
    ['E1,1990-05-04,2026-05-04,M,member,3.5,0', /dated: is before the date of birth/],
    ['E1,2026-05-01,2026-12-02,M,member,3.5,0', /received: is after today/],
    ['E1,2026-05-01,2026-05-04,STC,member,3.5,0', /tax_code: is a tailored code/],
    ['E1,2026-05-01,2026-05-04,WT,member,3.5,0', /tax_code: .*not handled/],
    ['E1,2026-05-01,2026-05-04,Q,member,3.5,0', /tax_code: Not a tax code/],
    ['E1,2026-05-01,2026-05-04,M,yes,3.5,0', /kiwisaver: is one of member/],
    ['E1,2026-05-01,2026-05-04,M,member,3,0', /kiwisaver_rate: is one of default/],
    ['E1,2026-05-01,2026-05-04,M,member,none,0', /kiwisaver_rate: is one of default/],
    ['E1,2026-05-01,2026-05-04,M,member,3.5,none', /esct_amount: Not an amount/],
    ['E1,2026-05-01,2026-05-04,M,member,3.5,10000000', /esct_amount: is at most/],
    ['E1,2026-05-01,2026-05-04,M,not-a-member,3.5,none', /kiwisaver_rate: is none/],
    ['E1,2026-05-01,2026-05-04,M,not-a-member,none,0', /esct_amount: is none/],
  ];
  for (const [line, expected] of cases) assert.match(refusals([line]), expected, line);
});

test('one declaration of an employee is taken for a day received', () => {
  assert.match(refusals([row, row]), /^row 3, received: is the day of the declaration in row 2/);
  const others = [
    row.replace('05-01', '05-02'),
    row.replace('M SL', 'M'),
    row.replace('member', 'to-be-enrolled'),
    row.replace('3.5', '4'),
    row.replace('54000.5', '54000'),
  ];
  for (const other of others) {
    assert.match(refusals([other], [recorded]), /says otherwise/, other);
  }
});

test('the largest amount is taken', () => {
  const [write] = written([row.replace('54000.5', '9999999.99')]).writes;
  assert.equal(write!.declaration.esctCents, 999_999_999n);
});

test('a declaration on record is unchanged after its rate can no longer be chosen', () => {
  const old = { ...recorded, rate: '3' };
  assert.deepEqual(written([row.replace('3.5', '3')], [old]), { writes: [], unchanged: 1 });
});
