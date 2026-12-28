import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { OpeningItems } from './books-api.ts';
import { reaching } from '../list-page.ts';
import { found, rowProblem, savedVisible, sideRows } from './unpaid-texts.ts';

const counts = (added: number, known: number, contacts: number) => ({ added, known, contacts }) as OpeningItems;
const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const usd = (amount: string) => ({ amount, currency: 'USD' });

test('what a check found, in words', () => {
  assert.equal(found(counts(2, 0, 1)), '2 invoices and bills new. 1 new contact.');
  assert.equal(found(counts(0, 1, 0)), 'Nothing new, 1 invoice or bill saved already.');
});

test('a foreign side shows its own amount and what the books carry it at', () => {
  const sides: OpeningItems['sides'] = [
    { side: 'payable', file: nzd('23000'), opening: nzd('20000'), difference: nzd('3000') },
    {
      side: 'receivable',
      file: usd('10000'),
      opening: usd('0'),
      difference: usd('10000'),
      atHome: { file: nzd('16500'), opening: nzd('0'), difference: nzd('16500') },
    },
  ];
  assert.deepEqual(sideRows({ sides } as OpeningItems, 2), [
    { name: 'You owe', file: '230.00', opening: '200.00', difference: '30.00' },
    { name: 'Owed to you, USD', file: '100.00 (165.00)', opening: '0.00 (0.00)', difference: '100.00 (165.00)' },
  ]);
});

const source = (path: string) => readFileSync(new URL(`../../../../accounting/src/${path}`, import.meta.url), 'utf8');
const codesIn = (text: string, marked = /(?:code: |bad\('[a-z_]+', )'([a-z_-]+)'/g) => [...text.matchAll(marked)].map((found) => found[1]!);

test('every refusal the server makes for a file of unpaid items has its own words', () => {
  const saving = source('documents/open-items.ts').split('export async function removeItem')[0]!;
  const files = [source('csv.ts'), source('documents/items.ts'), saving];
  const codes = [...files.flatMap((text) => codesIn(text)), ...codesIn(source('countries/nz/tax.ts'), /\bno\('([a-z_-]+)'/g).filter((code) => code !== 'paid')];
  assert.ok(codes.length > 25, `${codes.length} codes found`);
  for (const code of [...codes, 'no_books']) assert.notEqual(rowProblem({ code }), 'This could not be accepted.', code);
  assert.match(rowProblem({ code: 'bad_date', row: 2, column: 'due_date' }), /^Row 2, due_date: Write the due date/);
});

test('what was saved shows 200 at a time, and all of it in print', () => {
  const items = Array.from({ length: 450 }, (_, index) => index);
  const first = savedVisible(items, true, 200, false);
  assert.equal(first.items.length, 200);
  assert.equal(first.more, '200 of 450 shown. The figures above count them all.');
  assert.equal(savedVisible(items, false, 400, false).more, '400 of 450 shown.');
  assert.equal(savedVisible(items, false, 600, false).more, '');
  assert.equal(savedVisible(items, false, 200, true).items.length, 450);
  assert.equal(savedVisible(items.slice(0, 200), true, 200, false).more, '');
  assert.equal(savedVisible(items.slice(0, 201), false, 200, false).more, '200 of 201 shown.');
});

test('a saved item further down is reached by whole pages, and a jump never hides rows', () => {
  assert.deepEqual([0, 199, 200, 449].map((index) => reaching(200, index)), [200, 200, 400, 600]);
  assert.equal(reaching(600, 10), 600);
  assert.equal(reaching(200, -1), 200);
});
