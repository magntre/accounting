import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCsv, writeCsv } from '../csv.ts';
import { cell, inexact } from '../../../../libs/database/src/export/tables.ts';

test('a negative amount stays a number, while text a spreadsheet would run is marked', () => {
  const values = ['-500', '12.5', '0600', '-A1', '=1+1', null];
  assert.equal(writeCsv(['a', 'b', 'c', 'd', 'e', 'f'], [values.map(cell)]), "a,b,c,d,e,f\r\n-500,12.5,0600,'-A1,'=1+1,\r\n");
});

test('with what the manifest lists, a file gives back every value exactly', () => {
  const columns = ['id', 'a', 'b'];
  const stored = [
    ['1', null, ''],
    ['2', "'=quoted", '=formula'],
    ['3', '-5', "'plain"],
    ['4', '', null],
    ['5', '\ttab', '\rreturn'],
  ];
  assert.deepEqual(inexact(columns, stored), { empty: { a: [4], b: [1] }, literal: { a: [2] } });
  const listed = inexact(columns, stored);
  const data = Buffer.from(writeCsv(columns, stored.map((row) => row.map(cell))));
  const read = readCsv(data, { header: columns, maxBytes: 1000, maxRows: 10 });
  assert.ok('rows' in read);
  const restored = read.rows.map(({ fields }, index) =>
    columns.map((name) => {
      const value = fields[name]!;
      if (value === '') return listed.empty?.[name]?.includes(index + 1) ? '' : null;
      return /^'[=+\-@\t\r]/.test(value) && !listed.literal?.[name]?.includes(index + 1) ? value.slice(1) : value;
    }),
  );
  assert.deepEqual(restored, stored);
});

test('a file with nothing inexact lists nothing', () => {
  assert.deepEqual(inexact(['a'], [['x'], [null]]), { empty: undefined, literal: undefined });
});
