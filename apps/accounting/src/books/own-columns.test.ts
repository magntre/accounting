import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartFile } from './import-accounts.ts';
import { judgeOpening, openingFile } from './opening-balances.ts';
import { chartRows, sayUnread, judgeChartMapping, judgeOpeningMapping, openingRows, type ChartMapping, type OpeningMapping } from './own-columns.ts';

const file = (...lines: string[]) => Buffer.from(lines.join('\n'));
const code = (judged: object) => ('refused' in judged ? (judged.refused as { code: string }[])[0].code : 'read');

test('a chart is read by its own headings, with its types as ours', () => {
  const mapping = judgeChartMapping(
    '{"skip":1,"code":"No","name":"Account","type":"Kind","types":{"Bank":"Asset"},"ignore":[{"column":"No","text":" Total"}]}',
  ) as ChartMapping;
  const read = chartRows(file('Chart', 'Account,Kind,No,Note', ' Cheque ,Bank,100,x', 'Sales,Income,200,', ',,Total,'), mapping, chartFile);
  assert.deepEqual(read, {
    unused: ['Note'],
    left: [5],
    rows: [
      { row: 3, fields: { code: '100', name: 'Cheque', type: 'asset' } },
      { row: 4, fields: { code: '200', name: 'Sales', type: 'income' } },
    ],
  });
});

test('a signed balance column becomes debits and credits, and empty rows are left out', () => {
  const mapping = judgeOpeningMapping('{"code":"Account","amount":"Balance","accounts":{"Cheque account":"100"}}') as OpeningMapping;
  const read = openingRows(
    file('Account,Balance', 'Cheque account,"$1,234.50"', '300,-1234.5', '400,0.00', '500,', '600,12x'),
    mapping,
    'NZD',
    openingFile,
  );
  assert.ok(!('refused' in read));
  assert.deepEqual(read.left, [4, 5]);
  assert.deepEqual(read.rows.map(({ fields }) => fields), [
    { code: '100', debit: '1234.50', credit: '' },
    { code: '300', debit: '', credit: '1234.50' },
    { code: '600', debit: '12x', credit: '' },
  ]);
});

test('two columns keep their sides, and a negative amount in one is left for refusal', () => {
  const mapping = judgeOpeningMapping('{"code":"Code","debit":"Dr","credit":"Cr"}') as OpeningMapping;
  const read = openingRows(file('Code,Dr,Cr', '1,"2,000",', '2,,-5', '3,1,1', '4,12$3,', '5,+$7,'), mapping, 'NZD', openingFile);
  assert.ok(!('refused' in read));
  assert.deepEqual(read.rows.map(({ fields }) => [fields.debit, fields.credit]), [
    ['2000.00', ''],
    ['', '-5'],
    ['1.00', '1.00'],
    ['12$3', ''],
    ['7.00', ''],
  ]);
  const chart = ['1', '2', '3', '4', '5'].map((code) => ({ id: code, code, type: 'asset' as const, name: code, role: null }));
  assert.deepEqual(
    judgeOpening(read.rows, chart, 'NZD').problems.map(({ row, code }) => [row, code]),
    [[3, 'bad_amount'], [4, 'both_sides'], [5, 'bad_amount']],
  );
});

test('a mapping that says too little or too much is refused by name', () => {
  for (const written of ['x', '{"code":"a","name":"b"}', '{"code":"a","name":"b","type":"c","other":1}', '{"code":"a","name":"b","type":"c","types":{"Bank":1}}']) {
    assert.equal(code(judgeChartMapping(written)), 'bad_mapping');
  }
  const columns = '"code":"a","name":"b","type":"c"';
  const marks = Array(21).fill('{"column":"a","text":"b"}').join();
  assert.equal(code(judgeChartMapping('{"code":"a","name":"a","type":"c"}')), 'bad_mapping');
  for (const extra of ['"ignore":[{"column":"a","text":" "}]', '"skip":-1', '"skip":101', '"skip":1.5', '"skip":"1"', `"ignore":[${marks}]`]) {
    assert.equal(code(judgeChartMapping(`{${columns},${extra}}`)), 'bad_mapping');
  }
  assert.equal(code(judgeChartMapping(`{${columns}}${' '.repeat(65536)}`)), 'bad_mapping');
  for (const written of ['{"code":"a"}', '{"code":"a","amount":"b","debit":"c"}', '{"code":"a","debit":"b","credit":"b"}', '{"code":"a","amount":"a"}']) {
    assert.equal(code(judgeOpeningMapping(written)), 'bad_mapping');
  }
  const mapping = judgeChartMapping('{"code":"a","name":"b","type":"c"}') as ChartMapping;
  assert.equal(code(chartRows(file('a,b', '1,x'), mapping, chartFile)), 'bad_header');
});

test('account codes are mapped, total rows are left out and large amounts are not rounded and a dollar sign outside NZD books is not guessed', () => {
  const mapping = judgeOpeningMapping(
    '{"skip":1,"code":"Account","amount":"Balance","accounts":{" Cheque ":"100"},"ignore":[{"column":"Account","text":"Total"}]}',
  ) as OpeningMapping;
  const lines = file('Balances', 'Account,Balance', 'Cheque,99999999999999999999.99', 'Total,5', '200,$1');
  const read = openingRows(lines, mapping, 'USD', openingFile);
  assert.ok(!('refused' in read));
  const chart = ['100', '200'].map((code) => ({ id: code, code, type: 'asset' as const, name: code, role: null }));
  assert.deepEqual(
    judgeOpening(read.rows, chart, 'USD').problems.map(({ row, code }) => [row, code]),
    [[3, 'bad_amount'], [5, 'bad_amount']],
  );
  assert.deepEqual(read.left, [4]);
  assert.deepEqual(read.rows, [
    { row: 3, fields: { code: '100', debit: '99999999999999999999.99', credit: '' } },
    { row: 5, fields: { code: '200', debit: '$1', credit: '' } },
  ]);
  assert.equal(code(judgeOpeningMapping('{"code":"a","amount":"b","accounts":{"x":"1","x ":"2"}}')), 'bad_mapping');
  assert.equal(code(judgeOpeningMapping('{"code":"a","amount":"b","accounts":{" ":"1"}}')), 'bad_mapping');
});

test('a column name from the file cannot write control characters to the terminal', () => {
  const said: string[] = [];
  sayUnread({ left: [2, 5], unused: ['Note\u001b[2J'] }, { say: (line) => void said.push(line), warn: () => {} });
  assert.deepEqual(said, ['rows left out: 2, 5', 'columns not read: Note?[2J']);
});
