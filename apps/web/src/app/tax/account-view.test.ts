import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TaxAccountCheck } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { taxAccountCheck } from './account-api.ts';
import { reportProblem } from '../reports/report-texts.ts';
import { listPage } from '../list-page.ts';
import { accountCheckProblem, accountCheckView, unpaidVisible } from './account-view.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });

const check: TaxAccountCheck = {
  date: '2026-03-31',
  account: { code: '2200', name: 'GST' },
  balance: nzd('-2350'),
  opening: nzd('10000'),
  dues: nzd('147596'),
  rounding: nzd('0'),
  coded: nzd('-160446'),
  movements: [{ date: '2026-03-28', entryId: 'e1', bankLineId: 'l1', bankAccountId: 'a1', description: null, amount: nzd('-160446') }],
  others: [
    { date: '2026-02-01', entryId: 'x', key: 'other:1', amount: nzd('500') },
    { date: '2026-02-02', entryId: 'y', key: 'other:2', amount: { amount: '900', currency: 'USD' } },
  ],
  returns: [
    { period: { start: '2026-01-01', end: '2026-02-28' }, toPay: nzd('147596'), difference: nzd('0'), settled: { date: '2026-03-28', entryId: 'e1' } },
    { period: { start: '2025-11-01', end: '2025-12-31' }, toPay: nzd('-4000'), difference: nzd('5'), settled: null },
    { period: { start: '2025-09-01', end: '2025-10-31' }, toPay: nzd('0'), difference: nzd('0'), settled: null },
  ],
  pending: { ledger: nzd('1500'), documents: nzd('1500'), difference: nzd('0'), by: [], unlisted: 0 },
  unsettled: { count: 0, postings: [] },
};

test('the parts add up to the balance, and only NZD lines from elsewhere are counted', () => {
  const view = accountCheckView(check);
  assert.equal(view.standing, '23.50 NZD due back from Inland Revenue.');
  assert.deepEqual(view.parts.at(-1), { label: 'Not from these books', amount: '5.00' });
  assert.equal(view.balance, '−23.50');
  assert.deepEqual(view.parts.map((part) => part.amount), ['100.00', '1,475.96', '0.00', '−1,604.46', '5.00']);
  const sum = [check.opening, check.dues, check.rounding, check.coded, check.others[0]!.amount].reduce((total, { amount }) => total + BigInt(amount), 0n);
  assert.equal(String(sum), check.balance.amount);
  assert.deepEqual(view.others.map((row) => row.amount), ['5.00', '9.00 USD']);
  const yen = { ...check, others: [{ ...check.others[1]!, amount: { amount: '900', currency: 'JPY' } }] };
  assert.deepEqual(accountCheckView(yen).others.map((row) => row.amount), ['900 JPY, in its smallest unit']);
  assert.equal(view.movements[0]?.description, 'No description');
});

test('each return says whether it was paid, and one that is off the books is warned about', () => {
  const view = accountCheckView(check);
  assert.deepEqual(view.returns.map((row) => row.paid), ['Paid 28 Mar 2026', 'No refund of this amount yet', 'Nothing to pay']);
  assert.deepEqual(view.warnings, ['The return to 31 Dec 2025 is for 40.00 NZD due back. What is booked for it as at this day is 40.05 NZD due back. The person who runs the server has to look at it.']);
  assert.equal(view.pending?.note, 'They match.');
  const [, refund] = check.returns;
  const other = accountCheckView({ ...check, returns: [{ ...refund!, difference: nzd('-5'), settled: { date: '2026-01-20', entryId: 'e2' } }] });
  assert.equal(other.returns[0]?.paid, 'Refunded 20 Jan 2026');
  assert.match(other.warnings[0]!, /is for 40\.00 NZD due back\. What is booked for it as at this day is 39\.95 NZD due back\./);
});

test('a payment and the return it settles lead to the bank line', () => {
  const line = { account: 'a1', line: 'l1', show: 'all' };
  const view = accountCheckView(check);
  assert.deepEqual(view.movements[0]?.bankLine, line);
  assert.deepEqual(view.returns.map((row) => row.bankLine), [line, null, null]);
  const byHand = accountCheckView({ ...check, movements: [{ ...check.movements[0]!, bankLineId: null, bankAccountId: null }] });
  assert.equal(byHand.movements[0]?.bankLine, null);
});

test('a difference in unpaid GST and entries booked after a lock are said', () => {
  const view = accountCheckView({
    ...check,
    balance: nzd('100'),
    pending: { ledger: nzd('1500'), documents: nzd('1400'), difference: nzd('100'), by: [], unlisted: 0 },
    bookedLater: { entries: [{ date: '2026-03-01', bookedOn: '2026-04-02', kind: 'code', amount: nzd('100') }], totals: [nzd('100')] },
  });
  assert.equal(view.standing, '1.00 NZD to pay to Inland Revenue.');
  assert.equal(view.pending?.held, '15.00 NZD in the books, 14.00 NZD on the invoices and bills.');
  assert.match(view.pending!.note, /^They differ by 1\.00 NZD\./);
  assert.equal(view.later?.totals, '1.00 NZD');
  assert.match(view.warnings[0]!, /Something booked after the books were closed may explain it/);
  const deposit = accountCheckView({
    ...check,
    pending: { ledger: nzd('-1500'), documents: nzd('0'), deposits: nzd('1500'), difference: nzd('0'), by: [], unlisted: 0 },
  });
  assert.match(deposit.pending!.held, /on the invoices and bills\. GST of 15\.00 NZD is already counted on deposits\.$/);
  assert.equal(deposit.pending!.note, 'They match.');
  assert.equal(accountCheckView({ ...check, pending: null }).pending, null);
  assert.equal(view.later?.entries[0]?.bookedOn, '2 Apr 2026');
});

test('the unpaid invoices and bills are listed with a link to each, and those left out are counted', () => {
  const row = { party: 'Example Customer', date: '2026-03-02' };
  const { pending } = accountCheckView({
    ...check,
    pending: {
      ledger: nzd('1000'),
      documents: nzd('1000'),
      difference: nzd('0'),
      by: [
        { ...row, id: 'i', kind: 'invoice', number: '12', amount: nzd('1500') },
        { ...row, id: 'b', kind: 'bill', number: '7', amount: nzd('-500') },
      ],
      unlisted: 2,
    },
  });
  assert.deepEqual(
    pending!.rows.map(({ name, link, date, amount }) => [name, link, date, amount]),
    [
      ['Invoice 12', ['/sales/invoices', 'i'], '2 Mar 2026', '15.00'],
      ['Bill 7', ['/purchases/bills', 'b'], '2 Mar 2026', '−5.00'],
    ],
  );
  assert.equal(pending!.more, '2 more are counted above and not listed here.');
});

test('the unpaid list shows 200 at a time, and all of it in print', () => {
  const rows = Array.from({ length: 201 }, (_, at) => ({ key: String(at), link: [], name: '', party: '', date: '', amount: '' }));
  const seen = (shown: number, printing: boolean, of = rows) => {
    const visible = unpaidVisible(of, shown, printing);
    return [visible.rows.length, visible.more];
  };
  const note = '200 of 201 shown. The figure above counts them all.';
  assert.deepEqual(seen(listPage, false), [200, note]);
  assert.deepEqual(seen(listPage, true), [201, note]);
  assert.deepEqual(seen(listPage * 2, false), [201, '']);
  assert.deepEqual(seen(listPage, false, rows.slice(1)), [200, '']);
});

test('books without a GST account, or with too much in it, are told what to do', () => {
  const problem = (status: number, code: string) => accountCheckProblem(new ApiError(status, 'refused', '', [{ code }]));
  assert.equal(
    accountCheckProblem(new ApiError(400, 'refused', '', [{ code: 'no_role', value: 'tax' }])),
    'The books need an account for GST. Choose it in Settings, Chart of accounts.',
  );
  assert.match(problem(413, 'too_large'), /Choose an earlier date\.$/);
  assert.equal(problem(409, 'no_books'), reportProblem(new ApiError(409, 'refused', '', [{ code: 'no_books' }])));
});

test('two recorded returns for one period say which is the amendment', () => {
  const [first] = check.returns;
  assert.deepEqual(accountCheckView({ ...check, returns: [first!, first!] }).returns.map(({ amendment }) => amendment), [
    'Superseded by the amendment below; this amount still counts.',
    'Amendment: the difference from the return above.',
  ]);
});

test('an answer that is not the check asked for is not shown', async () => {
  const answer = (body: unknown) => taxAccountCheck({ get: async () => body } as unknown as Api, check.date);
  assert.equal((await answer(check)).date, check.date);
  assert.equal((await answer({ ...check, bookedLater: null })).date, check.date);
  const row = { id: 'i', kind: 'invoice', number: '12', party: 'Example Customer', date: '2026-03-02', amount: nzd('1500') };
  const listing = (given: object) => ({ ...check, pending: { ...check.pending, by: [row], ...given } });
  assert.equal((await answer(listing({}))).date, check.date);
  for (const body of [listing({ by: [{ ...row, kind: 'credit' }] }), listing({ by: undefined }), listing({ unlisted: '2' })]) {
    await assert.rejects(answer(body), { code: 'bad_answer' });
  }
  for (const body of [{ ...check, date: '2026-04-01' }, { ...check, returns: [{ ...check.returns[0], period: { end: '2026-02-28' } }] }, { ...check, returns: [{ ...check.returns[0], settled: {} }] }, { ...check, balance: nzd('1.50') }, undefined]) {
    await assert.rejects(answer(body), { code: 'bad_answer' });
  }
});
