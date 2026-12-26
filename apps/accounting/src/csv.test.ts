import assert from 'node:assert/strict';
import test from 'node:test';
import { readCsv } from './csv.ts';

const options = { header: ['code', 'name'], maxBytes: 100, maxRows: 3 };
const read = (text: string) => readCsv(Buffer.from(text), options);
const codes = (result: ReturnType<typeof read>) => ('refused' in result ? result.refused.map(({ code }) => code) : []);

test('rows are read with their numbers, quotes and both line ends', () => {
  assert.deepEqual(read('\ufeffcode,name\r\n1,"a, ""b""\nc"\n\n2,\n'), {
    unused: [],
    rows: [
      { row: 2, fields: { code: '1', name: 'a, "b"\nc' } },
      { row: 4, fields: { code: '2', name: '' } },
    ],
  });
  assert.deepEqual(read('code,name\n,\n"",""\n1,\n,\n'), { unused: [], rows: [{ row: 4, fields: { code: '1', name: '' } }] });
  assert.deepEqual(read('code,name\n1,'), { unused: [], rows: [{ row: 2, fields: { code: '1', name: '' } }] });
});

test('an optional column is read, and is not among the columns left unused', () => {
  const headed = readCsv(Buffer.from('code,note,extra,name\n1,n,e,a\n'), { ...options, optional: ['note'], skip: 0 });
  assert.deepEqual(headed, { unused: ['extra'], rows: [{ row: 2, fields: { code: '1', name: 'a', note: 'n' } }] });
});

test('the limits themselves are accepted', () => {
  const full = 'code,name\n1,a\n2,a\n3,';
  assert.ok('rows' in read(full + 'a'.repeat(100 - full.length)));
});

test('a file that is not the expected one is refused', () => {
  for (const [text, code] of [
    ['', 'bad_header'],
    ['name,code\n', 'bad_header'],
    ['"code,name"\n', 'bad_header'],
    ['code,name\n1,"a\n', 'bad_quotes'],
    ['code,name\n1,a"b\n', 'bad_quotes'],
    ['code,name\n1,"a"b\n', 'bad_quotes'],
    ['code,name\n1\n', 'field_count'],
    ['code,name\n1,a,b\n', 'field_count'],
    ['code,name\n1,a\n2,a\n3,a\n4,a\n', 'too_many_rows'],
    [`code,name\n1,${'a'.repeat(100)}\n`, 'too_large'],
  ]) {
    assert.deepEqual(codes(read(text)), [code], JSON.stringify(text));
  }
  assert.deepEqual(codes(readCsv(Uint8Array.of(0xff), options)), ['not_utf8']);
  const broken = read('code,name\n1,a\n2,5" tile\n');
  assert.equal('refused' in broken && broken.refused[0].row, 3);
});

test('very many rows with a field missing are refused, not a crash', () => {
  const large = { header: ['a', 'b'], maxBytes: 1_000_000, maxRows: 200_000 };
  const result = readCsv(Buffer.from(`a,b\n${'x\n'.repeat(150_000)}`), large);
  assert.ok('refused' in result);
  assert.deepEqual([result.refused.length, result.more], [20, 149_980]);
});

test('reading stops at the row limit, and blank lines do not count towards it', () => {
  const limited = { header: ['a', 'b'], maxBytes: 1_000, maxRows: 2 };
  const of = (body: string) => readCsv(Buffer.from(`a,b\n${body}`), limited);
  const spaced = of(`${'\n'.repeat(50)}1,2\n\n3,4\n`);
  assert.ok('rows' in spaced);
  assert.deepEqual(spaced.rows.map(({ row }) => row), [52, 54]);
  const over = of('1,2\n3,4\n5,6\n"broken');
  assert.ok('refused' in over);
  assert.equal(over.refused[0].code, 'too_many_rows');
});

test('a very long quoted field is read or refused, not a crash', () => {
  const large = { header: ['a'], maxBytes: 3_000_000, maxRows: 1 };
  const quotes = '""'.repeat(1_000_000);
  const whole = readCsv(Buffer.from(`a\n"${quotes}"`), large);
  assert.ok('rows' in whole);
  assert.equal(whole.rows[0].fields.a.length, 1_000_000);
  const open = readCsv(Buffer.from(`a\n"${quotes}`), large);
  assert.ok('refused' in open);
  assert.equal(open.refused[0].code, 'bad_quotes');
});

test('optional columns are given from the first, in order', () => {
  const taken = (header: string) => 'rows' in readCsv(Buffer.from(`${header}\n`), { ...options, optional: ['a', 'b', 'c'] });
  for (const header of ['code,name', 'code,name,a', 'code,name,a,b', 'code,name,a,b,c']) assert.ok(taken(header), header);
  for (const header of ['code,name,b', 'code,name,b,a', 'code,name,a,c']) assert.ok(!taken(header), header);
});
