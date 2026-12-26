import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import { partRows } from '../../../../libs/database/src/export/plain.ts';
import { journalFile, plain, plainFiles, readMe, returnFile, trialBalanceFile } from './plain.ts';

async function written(answers: Record<string, object[]>) {
  let open: object[] = [];
  const client = {
    query: async (text: string) => {
      if (text.startsWith('DECLARE'))
        open = [...(Object.entries(answers).find(([from]) => text.includes(from))?.[1] ?? [])];
      if (text.startsWith('FETCH')) return { rows: open.splice(0, Number(text.split(' ')[1])) };
      const asked = Object.entries(answers).find(([from]) => text.startsWith('SELECT') && text.includes(from));
      return { rows: asked?.[1] ?? [] };
    },
  } as unknown as PoolClient;
  const files = new Map<string, string>();
  for await (const { name, data } of plain(client, 'tenant')) files.set(name, data.toString());
  return files;
}

const lines = (files: Map<string, string>, name: string) => files.get(name)!.trimEnd().split('\r\n').slice(1);

test('unpaid documents carry their decimals, what is still owed, and credits as negative', async () => {
  const document = { number: 'INV-7', party: 'Example Customer', date: '2027-03-12', dueDate: null, currency: 'NZD' };
  const files = await written({
    'WHERE open': [
      { ...document, kind: 'invoice', total: '115000', paid: '40005', notBooked: '0' },
      { ...document, kind: 'bill', total: '-2300', paid: '0', notBooked: '5' },
      { ...document, kind: 'invoice', total: '9007199254740993', paid: '1', notBooked: '0' },
      { ...document, kind: 'bill', currency: 'XBT', total: '7', paid: '2', notBooked: '0' },
    ],
  });
  assert.deepEqual(lines(files, 'plain/3-unpaid-invoices-and-bills.csv'), [
    'invoice,INV-7,Example Customer,2027-03-12,,NZD,1150.00,400.05,749.95,0.00',
    'bill,INV-7,Example Customer,2027-03-12,,NZD,-23.00,0.00,-23.00,0.05',
    'invoice,INV-7,Example Customer,2027-03-12,,NZD,90071992547409.93,0.01,90071992547409.92,0.00',
    'bill,INV-7,Example Customer,2027-03-12,,XBT (minor units),7,2,5,0',
  ]);
});

test('bank money out stays a negative number, and text a spreadsheet would run is marked', async () => {
  const line = { code: '100', label: 'Cheque', date: '2027-04-01', currency: 'NZD' };
  const files = await written({
    'FROM bank_lines': [{ ...line, description: '=1+1', amount: '-5', out: null }],
    'FROM contacts': [{ name: 'Example', email: '', country: 'NZ', address: ['1 Example Street', 'Exampleton'], tax: '' }],
  });
  assert.deepEqual(lines(files, 'plain/4-bank-transactions.csv'), ["100,Cheque,2027-04-01,'=1+1,NZD,-0.05,"]);
  assert.deepEqual(lines(files, 'plain/2-contacts.csv'), ['Example,,NZ,"1 Example Street, Exampleton",']);
  assert.deepEqual(lines(files, 'plain/1-accounts.csv'), []);
});

test('a long file goes on in numbered parts, each with the headings', async () => {
  const contact = { name: 'Example', email: '', country: '', address: [], tax: '' };
  const counts = async (length: number) => {
    const files = await written({ 'FROM contacts': Array.from({ length }, () => contact) });
    return [...files.keys()].filter((name) => name.includes('contacts')).map((name) => [name, lines(files, name).length]);
  };
  assert.deepEqual(await counts(5000), [['plain/2-contacts.csv', 5000]]);
  assert.deepEqual(await counts(5001), [
    ['plain/2-contacts.csv', 5000],
    ['plain/2-contacts-part-2.csv', 1],
  ]);
});

test('each return with figures has its own file, a changed one numbered', async () => {
  const header = {
    id: 'r', start: '2027-04-01', end: '2027-05-31', version: 2, state: 'accepted', boxes: { '15': '-5' },
    filedOn: null, requestedOn: '2027-07-01', decidedOn: '2027-07-02', reference: null, note: null, changeOnly: false,
  };
  const files = await written({ 'boxes IS NOT NULL': [header], 'r.id = $2': [header] });
  const name = 'plain/6-gst-return-2027-05-31-version-2.csv';
  assert.ok(lines(files, name).some((line) => line.startsWith('box,15,-0.05,2027-04-01,2027-05-31,')));
  assert.ok(lines(files, name).some((line) => line.startsWith('change only,,no,')));
  const elsewhere = { ...header, changeOnly: true };
  const change = await written({ 'boxes IS NOT NULL': [elsewhere], 'r.id = $2': [elsewhere] });
  assert.ok(lines(change, name).some((line) => line.startsWith('change only,,yes,')));
  assert.equal(files.get(name)!.split('\r\n')[0], returnFile.columns.map(([column]) => column).join(','));
  const boxes = Object.fromEntries(Array.from({ length: 4993 }, (_, box) => [`${box}`, '1']));
  const long = { ...header, version: 1, boxes };
  const parts = await written({ 'boxes IS NOT NULL': [long], 'r.id = $2': [long] });
  const lengths = ['', '-part-2'].map((end) => lines(parts, `plain/6-gst-return-2027-05-31${end}.csv`).length);
  assert.deepEqual(lengths, [5000, 1]);
});

test('the read-me and the operator guide name every file and every column as written', async () => {
  const guide = await readFile(new URL('../../../../docs/operator/export.md', import.meta.url), 'utf8');
  const files = await written({});
  assert.equal(files.get('plain/0-read-me.txt'), readMe());
  for (const { name, columns } of [...plainFiles, returnFile, journalFile, trialBalanceFile]) {
    const header = columns.map(([column]) => column).join(',');
    if (plainFiles.some((file) => file.name === name)) assert.equal(files.get(name), `${header}\r\n`);
    assert.ok(guide.includes(`| \`${name}\` | \`${header}\` |`), `the guide lacks the columns of ${name}`);
    for (const [column] of columns) assert.ok(readMe().includes(`  ${column}: `));
  }
});

test('a long journal is put in order, written part by part, and what was posted is looked up a block at a time', async () => {
  const asked: string[][] = [];
  const client = {
    async query(text: string, values?: unknown[]) {
      if (!text.startsWith('WITH asked')) return { rows: text.includes('time_zone') ? [{ timeZone: 'Pacific/Auckland' }] : [] };
      const keys = values![1] as string[];
      asked.push(keys);
      return { rows: keys.map((key) => ({ key, description: `about ${key}`, contacts: '', documents: '' })) };
    },
  } as unknown as PoolClient;
  const count = 10 * partRows + 1;
  const lines = Array.from({ length: count }, (_, at) => count - 1 - at).map((number) => ({
    entry_id: String(number).padStart(6, '0'),
    entry_external_id: `key-${number}`,
    posting_date: '2027-05-10',
    side: 'SIDE_DEBIT' as const,
    amount: '100',
    currency: 'NZD',
    account_id: 'account',
  }));
  const written: [string, number, string][] = [];
  const described: string[] = [];
  for await (const { name, rows, data } of plain(client, 'tenant', { lines, began: new Date('2027-05-10T00:00:00Z') })) {
    if (!name.startsWith('plain/7-')) continue;
    const [, entry, , , description] = data.toString().split('\r\n')[1]!.split(',');
    written.push([name, rows, entry!]);
    described.push(description!);
  }
  assert.deepEqual(described, Array.from({ length: 11 }, (_, at) => `about key-${at * partRows}`));
  assert.equal(written.length, 11);
  assert.deepEqual(written[0], ['plain/7-journal.csv', partRows, '000000']);
  assert.deepEqual(written[10], ['plain/7-journal-part-11.csv', 1, String(count - 1).padStart(6, '0')]);
  assert.deepEqual(asked.map((keys) => keys.length), [10 * partRows, 1]);
  assert.equal(asked[1]![0], `key-${count - 1}`);
});
