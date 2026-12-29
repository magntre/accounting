import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countries } from '../countries/countries.ts';
import { judgeItems } from './items.ts';
import { itemRows, inCurrency, judgeItemsMapping, type ItemsMapping } from './own-items.ts';

const file = (...lines: string[]) => Buffer.from(lines.join('\n'));
const columns = '"date":{"column":"Issued","format":"DD/MM/YYYY"},"number":"No","party":"Who","account":"Acct","gross":"Total"';
const judged = (json: string) => {
  const found = judgeItemsMapping(json);
  return 'refused' in found ? found.refused[0].code : 'read';
};

test('their headings, kinds, accounts, tax codes and held answers are read as ours', () => {
  const mapping = judgeItemsMapping(
    `{${columns},"skip":1,"kind":"Type","kinds":{"AR":"invoice","AP":"bill"},"due_date":"Due","tax":"GST","code":"Rate","codes":{"GST on Income":"standard_sale","GST on Expenses":"standard_purchase"},"accounts":{"Sales":"200"},"supply_info":"Invoice held","supplies":{"Yes":"held"},"ignore":[{"column":"No","text":"Total"}]}`,
  ) as ItemsMapping;
  const read = itemRows(
    file(
      'Unpaid',
      'Type,No,Who,Issued,Due,Acct,Total,GST,Rate,Invoice held,Note',
      'AR,7, Ann ,12/03/2026,,Sales,"$1,150.00",$150.00,GST on Income,,x',
      'AP,B-1,Bo,20/03/2026,20/04/2026,400,230.00,30.00,GST on Expenses,Yes,',
      ',Total,,,,,1380.00,,,,',
    ),
    mapping,
  );
  assert.ok(!('refused' in read));
  assert.deepEqual([read.left, read.unused], [[5], ['Note']]);
  assert.deepEqual(inCurrency(read.rows, 'NZD').map(({ row, fields }) => [row, Object.values(fields).join('|')]), [
    [3, 'invoice|7|Ann|2026-03-12|200|standard_sale|1,150.00|150.00||'],
    [4, 'bill|B-1|Bo|2026-03-20|400|standard_purchase|230.00|30.00|held|2026-04-20'],
  ]);
  assert.equal(inCurrency(read.rows, 'AUD')[0].fields.gross, '$1,150.00');
});

test('mapped rows of one kind are judged as our own file is, and a date in another format is refused', () => {
  const mapping = judgeItemsMapping(`{${columns},"all":"invoice"}`) as ItemsMapping;
  const context = {
    currency: 'NZD',
    openingDate: '2026-04-01',
    accounts: [{ id: 'sales', code: '200', role: null, bank: false }],
    country: countries.find(({ code }) => code === 'NZ')!,
    settingsAt: () => undefined,
  };
  const read = (date: string) => itemRows(file('No,Who,Issued,Acct,Total', `7,Ann,${date},200,"$1,150.00"`), mapping);
  const found = read('12/03/2026');
  assert.deepEqual([read('12-03-2026'), read('12.03.2026')], [found, found]);
  assert.ok(!('refused' in found));
  assert.deepEqual(judgeItems(inCurrency(found.rows, 'NZD'), context), [
    {
      row: 2,
      kind: 'invoice',
      number: '7',
      party: 'Ann',
      date: '2026-03-12',
      dueDate: null,
      lines: [{ account: 'sales', code: null, direction: null, net: 115000n, tax: 0n, gross: 115000n, supplyInfo: null }],
    },
  ]);
  assert.deepEqual(read('2026-03-12'), {
    refused: [{ code: 'bad_date', row: 2, column: 'date', message: 'a date is written DD/MM/YYYY' }],
    more: 0,
  });
});

test('a mapping that says too little or two things at once is refused', () => {
  assert.equal(judged(`{${columns},"all":"invoice"}`), 'read');
  for (const written of [
    `{${columns}}`,
    `{${columns},"kind":"K","all":"bill"}`,
    `{${columns},"all":"credit"}`,
    `{${columns},"all":"bill","kinds":{"A":"bill"}}`,
    `{${columns},"kind":"K","kinds":{"A":"credit"}}`,
    `{${columns},"all":"bill","codes":{"GST":"standard_sale"}}`,
    `{${columns},"all":"bill","supplies":{"Yes":"held"}}`,
    `{${columns},"all":"bill","supply_info":"H","supplies":{"Yes":"yes"}}`,
    `{${columns},"all":"bill","code":7}`,
    `{${columns},"all":"bill","code":"No"}`,
    `{${columns},"all":"bill","code":"C","codes":[]}`,
    '{"all":"bill","date":{"column":"D","format":"MM/DD/YYYY"},"number":"a","party":"b","account":"c","gross":"d"}',
    '{"all":"bill","date":{"column":"D"},"party":"b","account":"c","gross":"d"}',
  ]) {
    assert.equal(judged(written), 'bad_mapping', written);
  }
});
