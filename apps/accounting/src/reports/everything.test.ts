import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeCsv } from '../csv.ts';
import { cell } from './everything.ts';

test('a negative amount stays a number, while text a spreadsheet would run is marked', () => {
  const values = ['-500', '12.5', '0600', '-A1', '=1+1', null];
  assert.equal(writeCsv(['a', 'b', 'c', 'd', 'e', 'f'], [values.map(cell)]), "a,b,c,d,e,f\r\n-500,12.5,0600,'-A1,'=1+1,\r\n");
});
