import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { OpeningItems } from './books-api.ts';
import { reaching } from '../list-page.ts';
import { found, oneTotalWords, rowProblem, savedVisible, sideRows, sideWords } from './unpaid-texts.ts';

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
  assert.equal(
    rowProblem({ code: 'tax_code', row: 2, column: 'code', value: 'standard_sale exempt' }),
    'Row 2, code: This is not a tax code for this kind of document on that day. Write one of these: standard_sale (Sale with GST), exempt (Exempt).',
  );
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

test('the difference from the opening balances is said in words and stops nothing', () => {
  const money = (amount: string, currency = 'NZD') => ({ amount, currency });
  const sides = [
    { side: 'receivable', file: money('115000'), opening: money('100000'), difference: money('15000') },
    { side: 'payable', file: money('100'), opening: money('300'), difference: money('-200') },
    { side: 'payable', file: money('100'), opening: money('100'), difference: money('0') },
    { side: 'receivable', file: money('10000', 'USD'), opening: money('10000', 'USD'), difference: money('0', 'USD'), atHome: { file: money('16500'), opening: money('16000'), difference: money('500') } },
    { side: 'payable', file: money('100', 'EUR'), opening: money('100', 'EUR'), difference: money('0', 'EUR'), atHome: { file: money('200'), opening: money('200'), difference: money('0') } },
    { side: 'payable', file: money('900', 'EUR'), opening: money('100', 'EUR'), difference: money('800', 'EUR'), atHome: { file: money('1800'), opening: money('200'), difference: money('1600') } },
  ];
  const said = (savable: boolean) => ({ sides, savable }) as Parameters<typeof sideWords>[0];
  assert.deepEqual(sideWords(said(true), 2), [
    'For what you are owed, this is 150.00 more than the opening balances have. If you left a credit out of the file, it is in this: the opening balance already counts it. You can still save.',
    'For what you owe, this is 2.00 less than the opening balances have. You can still save.',
    'For what you owe, this agrees with the opening balances.',
    'For what you are owed in USD, the amounts agree, but their value is 5.00 NZD more than the opening balances have. If you left a credit out of the file, it is in this: the opening balance already counts it. You can still save.',
    'For what you owe in EUR, this agrees with the opening balances.',
    'For what you owe in EUR, this is 8.00 more than the opening balances have. If you left a credit out of the file, it is in this: the opening balance already counts it. You can still save.',
  ]);
  const listed = sideWords(said(false), 2);
  assert.equal(listed[0], 'For what you are owed, this is 150.00 more than the opening balances have. If you left a credit out of the file, it is in this: the opening balance already counts it.');
  assert.equal(listed[3], 'For what you are owed in USD, the amounts agree, but their value is 5.00 NZD more than the opening balances have. If you left a credit out of the file, it is in this: the opening balance already counts it.');
});

test('a credit in the file is called a credit, with a way on', () => {
  assert.equal(
    rowProblem({ code: 'credit', row: 5, column: 'gross', value: 'invoice\t115.00\tExample Ltd' }),
    'Row 5 is a credit of 115.00: Example Ltd paid too much or was credited. It cannot be brought in here yet. Take it out of the file, and keep a note of it: the opening balance for what you are owed already counts it if it came from your old system’s trial balance.',
  );
  assert.match(rowProblem({ code: 'credit', value: 'bill\t5.00 USD\tExample Ltd' }), /^This is a credit of 5\.00 USD: you paid Example Ltd too much.*Do not enter it.*what you owe already counts it if it came from your old system’s trial balance\.$/);
});

test('one total in home currency with foreign documents beside it is said once, with what to change', () => {
  const side = (opening: string, difference: string): OpeningItems['sides'] => [
    { side: 'receivable', file: nzd('0'), opening: nzd(opening), difference: nzd(difference) },
    { side: 'receivable', file: usd('10000'), opening: usd('0'), difference: usd('10000'), atHome: { file: nzd('16500'), opening: nzd('0'), difference: nzd('16500') } },
  ];
  assert.deepEqual(oneTotalWords({ sides: side('16500', '-16500') }, 2), [
    'These look like the same money seen twice: the NZD opening balance for what you are owed seems to include what is in USD. Correct the opening balances: lower the NZD amount by 165.00 and add a line of 100.00 USD worth 165.00 NZD.',
  ]);
  assert.deepEqual(oneTotalWords({ sides: side('16000', '-16000') }, 2), []);
  const [home, dollar] = side('16500', '-35500');
  const eur = { ...dollar!, file: { amount: '10000', currency: 'EUR' }, atHome: { ...dollar!.atHome!, file: nzd('19000'), difference: nzd('19000') } };
  assert.match(
    oneTotalWords({ sides: [home!, dollar!, eur] }, 2)[0]!,
    /in USD and EUR\. .* by 355\.00 and add a line of 100\.00 USD worth 165\.00 NZD, and a line of 100\.00 EUR worth 190\.00 NZD\.$/,
  );
});

test('invoices that come to more than the opening balance point to a credit left out', () => {
  const sides: OpeningItems['sides'] = [{ side: 'receivable', file: nzd('100000'), opening: nzd('88500'), difference: nzd('11500') }];
  assert.match(sideWords({ sides, savable: true }, 2)[0]!, /115\.00 more .* If you left a credit out of the file/);
  const none = [{ ...sides[0]!, opening: { amount: '0', currency: 'NZD' } }];
  assert.doesNotMatch(sideWords({ sides: none, savable: true }, 2)[0]!, /credit/);
});
