import assert from 'node:assert/strict';
import test from 'node:test';
import { readCsv } from './csv.ts';

const options = { header: ['code', 'name'], maxBytes: 100, maxRows: 3 };
const read = (text: string) => readCsv(Buffer.from(text), options);
const codes = (result: ReturnType<typeof read>) => ('refused' in result ? result.refused.map(({ code }) => code) : []);

test('rows are read with their numbers, quotes and both line ends', () => {
  assert.deepEqual(read('\ufeffcode,name\r\n1,"a, ""b""\nc"\n\n2,\n'), {
    rows: [
      { row: 2, fields: { code: '1', name: 'a, "b"\nc' } },
      { row: 4, fields: { code: '2', name: '' } },
    ],
  });
  assert.deepEqual(read('code,name\n1,'), { rows: [{ row: 2, fields: { code: '1', name: '' } }] });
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
