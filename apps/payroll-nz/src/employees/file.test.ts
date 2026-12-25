import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { employeeColumns, readEmployees } from './file.ts';

const today = parseDate('2027-03-01');
const good = ['E1', 'Aroha Example', '1990-05-05', 'given-and-valid', '123', 'ird:abc', 'not-given', 'none', 'none'];
const file = (...rows: string[][]) => [employeeColumns.join(), ...rows.map((row) => row.join())].join('\n');
const changed = (column: (typeof employeeColumns)[number], value: string) =>
  good.map((cell, index) => (employeeColumns[index] === column ? value : cell));
const refusals = (text: string) => {
  const read = readEmployees(text, today);
  return 'refused' in read ? read.refused : [];
};

test('a file of employees is read, with what is not given saying so', () => {
  assert.deepEqual(readEmployees(file(good), today), {
    employees: [
      {
        code: 'E1',
        name: 'Aroha Example',
        born: '1990-05-05',
        ird: { state: 'given-and-valid', lastDigits: '123', reference: 'ird:abc' },
        bank: { state: 'not-given', lastDigits: null, reference: null },
      },
    ],
  });
});

test('a full IRD or bank account number is refused in every column, and never repeated back', () => {
  for (const column of employeeColumns) {
    for (const number of ['123456789', '1234 5678 90', '１２３４５６７８９']) {
      const problems = refusals(file(changed(column, number)));
      assert.ok(problems.length > 0, `${column} ${number}`);
      assert.doesNotMatch(problems.join(), /123456789|5678 90|１２３４５６７８９/, column);
    }
  }
});

test('every cell is given or says none, and each problem names its row and column', () => {
  for (const column of employeeColumns) {
    assert.match(refusals(file(changed(column, ''))).join(), new RegExp(`^row 2, ${column}: is empty`), column);
  }
  for (const [column, value] of [
    ['born', '1990-02-30'],
    ['born', '2027-03-02'],
    ['born', '1899-12-31'],
    ['name', '=SUM(A1)'],
    ['employee', 'x'.repeat(21)],
    ['ird_number', 'yes'],
    ['ird_last_digits', '1234'],
    ['ird_reference', 'none'],
    ['bank_last_digits', '1234'],
    ['bank_reference', 'x'],
  ] as const) {
    assert.match(refusals(file(changed(column, value))).join(), new RegExp(`^row 2, ${column}: `), `${column} ${value}`);
  }
});

test('a given bank account has four digits and a reference, and the limits themselves are taken', () => {
  const bank = [...good.slice(0, 6), 'given-and-valid', '4567', 'pay:def'];
  assert.deepEqual(refusals(file(bank)), []);
  assert.match(refusals(file([...bank.slice(0, 7), '456', 'pay:def'])).join(), /^row 2, bank_last_digits: /);
  for (const reference of ['pay def', 'pay:12-345678', 'none']) {
    assert.match(refusals(file([...bank.slice(0, 8), reference])).join(), /^row 2, bank_reference: /, reference);
  }
  for (const [column, value] of [
    ['born', '1900-01-01'],
    ['born', '2027-03-01'],
    ['name', '𝒜'.repeat(100)],
  ] as const) {
    assert.deepEqual(refusals(file(changed(column, value))), [], column);
  }
});

test('a file with another first line, a repeated employee or an unclosed quote is refused whole', () => {
  assert.match(refusals('name\nAroha').join(), /first line/);
  assert.match(refusals(file()).join(), /between 1 and/);
  assert.match(refusals(file(good, good)).join(), /row 3, employee: is in the file twice/);
  assert.match(refusals(`${file()}\n"E1`).join(), /never closed/);
  assert.match(refusals(file(good.slice(1))).join(), /row 2: has 8 cells/);
});
