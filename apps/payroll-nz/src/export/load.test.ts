import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeCsv } from '../../../../libs/database/src/export/csv.ts';
import { cell, inexact } from '../../../../libs/database/src/export/tables.ts';
import { valuesOf } from './load.ts';

test('every value is read back from a file of the export as it was written', () => {
  const columns = ['first', 'second'];
  const rows = [
    [null, ''],
    ['', null],
    ["'=kept", '=guarded'],
    ['-12.50', '-not a number'],
    ['"quoted", with a comma', 'two\r\nlines\rand\nthree'],
    ["'", '\tx'],
  ];
  const text = writeCsv(columns, rows.map((row) => row.map(cell)));
  const file = { name: '', sha256: '', bytes: 0, ...inexact(columns, rows) };
  assert.deepEqual(valuesOf(columns, file, text), rows);
  assert.throws(() => valuesOf(['first', 'other'], file, text), /other columns/);
  assert.throws(() => valuesOf(columns, file, text.slice(0, -3)), /not a file/);
  assert.throws(() => valuesOf(columns, file, 'first,second\r\na\r\n'), /too few or too many/);
});
