import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { UnpaidTheirs } from './unpaid-theirs.ts';

const nzd = { currency: 'NZD', decimals: 2 };
const offered = { registered: false, accounts: [], taxCodes: [] };
const answering = (answer: () => unknown) => ({ get: async () => answer() }) as unknown as Api;
const list = new Blob(['Number,Customer,Date,GST,Amount Due\n7,Example Customer,13/03/2026,1.00,10.00\n']);

test('their file is read by columns, and without registration the GST column is not read', async () => {
  const theirs = new UnpaidTheirs(answering(() => offered));
  await theirs.choose(list);
  assert.equal(theirs.used()!.tax, '');
  assert.equal(theirs.missing(nzd), 'Choose the account.');
  theirs.change((now) => ({ ...now, account: '200' }));
  assert.equal(theirs.missing(nzd), null);
  assert.deepEqual(theirs.file(nzd)!.rows, [{ row: 2 }]);
});

test('a file with our headings is sent as it is, and a large one is not read', async () => {
  const theirs = new UnpaidTheirs(answering(() => offered));
  await theirs.choose(new Blob(['kind,number,party,date,account,code,gross,tax,supply_info\n']));
  assert.deepEqual([theirs.rows(), theirs.missing(nzd), theirs.file(nzd)], [null, null, undefined]);
  await theirs.choose(new Blob(['x'.repeat(256 * 1024)]));
  assert.doesNotMatch(theirs.missing(nzd) ?? '', /over 256 KiB/);
  await theirs.choose(new Blob(['x'.repeat(256 * 1024 + 1)]));
  assert.match(theirs.missing(nzd)!, /over 256 KiB/);
  await theirs.choose(undefined);
  assert.equal(theirs.missing(nzd), null);
});

test('accounts that cannot be read are said', async () => {
  const theirs = new UnpaidTheirs(
    answering(() => {
      throw new ApiError(500, 'down', '');
    }),
  );
  await theirs.choose(list);
  assert.equal(theirs.missing(nzd), 'Your accounts could not be read.');
});

test('two choices made before the page is drawn again are both kept', async () => {
  const theirs = new UnpaidTheirs(answering(() => offered));
  await theirs.choose(list);
  theirs.change((now) => ({ ...now, account: '200' }));
  theirs.change((now) => ({ ...now, totalColumn: 'Customer' }));
  assert.deepEqual([theirs.choice()!.account, theirs.choice()!.totalColumn], ['200', 'Customer']);
});
