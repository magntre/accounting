import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { fileRows, headingAt } from '../bank/file-columns.ts';
import { entriesProblem, entriesView } from './compare-entries-view.ts';
import { entriesFit, entriesReady, entryColumns, entryDraft, readAs } from './compare-entries.ts';
import { CompareStore } from './compare-state.ts';
import type { CompareEntries, CompareMatching } from './compare-api.ts';

const rows = fileRows(new TextEncoder().encode('Entries\nDate,Account Code,Description,Reference,Debit,Credit\n2026-03-02,4000,Cafe,INV-1,,10.00\n'))!;
const heading = rows[headingAt(rows)]!;

test('the columns of the entries are guessed, and a remembered choice wins', () => {
  const draft = entryDraft(rows, heading, undefined);
  assert.ok(entriesReady(draft));
  const columns = entryColumns(draft);
  assert.deepEqual(columns, { skip: 1, account: 'Account Code', debit: 'Debit', credit: 'Credit', date: { column: 'Date', format: 'YYYY-MM-DD' }, description: ['Description'], reference: 'Reference' });
  const held = { ...columns, date: { column: 'Date', format: 'DD/MM/YYYY' as const }, total: { column: 'Account Code', text: 'Total' } };
  assert.deepEqual(entryColumns(entryDraft(rows, heading, held)), held);
  assert.ok(!entriesReady({ ...draft, date: '' }));
});

const day = (day: string, code: string, amount: string) => ({ day, code, amount, description: '=Cafe' });
const answer: CompareEntries = {
  from: '2026-03-01',
  to: '2026-03-31',
  currency: 'NZD',
  decimals: 2,
  daysSummed: 1,
  waiting: 0,
  outside: 2,
  unmatched: [{ code: 'R9', rows: 1 }],
  foreign: [],
  accounts: [
    {
      code: '4000',
      explained: '20000',
      items: [
        { kind: 'other_day', theirs: { ...day('2026-03-02', '4000', '-1000'), row: 3, reference: 'INV-1' }, ours: { ...day('2026-04-02', '4000', '-1000'), entryId: 'e1', documents: [{ id: 'i1', kind: 'invoice', number: 'INV-1' }] } },
        { kind: 'not_there', ours: { ...day('2026-03-05', '4000', '20000'), entryId: 'e2', documents: [] } },
      ],
    },
    { code: '6100', explained: '0', items: [] },
    { code: '6200', explained: '500', items: Array.from({ length: 51 }, () => ({ kind: 'not_here' as const, theirs: { ...day('2026-03-09', '6200', '-10'), row: 4, reference: '' } })) },
  ],
};

test('each account says what its entries explain, what is left and what to do', () => {
  const view = entriesView(answer, new Map([['4000', 23000n], ['6100', -500n], ['6200', 500n]]), new Map([['4000', '4000 Sales']]));
  const [sales, rent, power] = view.accounts;
  assert.equal(sales!.account, '4000 Sales');
  assert.equal(sales!.sum, 'These explain 200.00 of 230.00. 30.00 is left without an entry: a difference from before this month can be the reason (compare the month before).');
  assert.deepEqual(sales!.groups.map(({ heading }) => heading), ['Here, not in the old system', 'On another day']);
  assert.deepEqual(sales!.groups[0]!.items[0]!.links, [{ label: 'Open the account’s lines', path: '/reports/account-lines', query: { account: '4000', from: '2026-03-01', to: '2026-03-05', back: 'compare' } }]);
  assert.equal(sales!.groups[1]!.items[0]!.links[0]!.path, '/sales/invoices/i1');
  assert.equal(sales!.groups[1]!.items[0]!.theirs, '2 Mar 2026, −10.00, =Cafe, INV-1, row 3');
  assert.match(rent!.sum, /^Every entry of the month has a partner\. −5\.00 is left/);
  assert.equal(power!.sum, 'These explain all of 5.00.');
  assert.equal(power!.more, '1 more is not shown: put these right and compare again.');
  const over = entriesView(answer, new Map([['4000', 15000n], ['6200', 0n]]), new Map()).accounts;
  assert.equal(over[0]!.sum, 'These come to 200.00, where the difference is 150.00. A difference from before this month can be the reason (compare the month before).');
  assert.match(over[2]!.sum, /^These come to 5\.00, where the difference is 0\.00\./);
  assert.match(entriesView(answer, new Map([['4000', -10000n]]), new Map()).accounts[0]!.sum, /^These come to 200\.00, where the difference is −100\.00\./);
  assert.deepEqual(view.notes, ['1 day where one line on one side equals several on the other was counted as the same.', 'Left out as dated outside 1 Mar 2026 to 31 Mar 2026: 2 rows.', 'No account here for: R9 (1 row).']);
});

test('accounts counted together link to the lines of each', () => {
  const ours = { ...day('2026-03-05', '1100 + 1200', '500'), entryId: 'e3', documents: [] };
  const together = { ...answer, accounts: [{ code: '1100 + 1200', explained: '500', items: [{ kind: 'not_there' as const, ours }] }] };
  const { links } = entriesView(together, new Map(), new Map()).accounts[0]!.groups[0]!.items[0]!;
  assert.deepEqual(links.map(({ label, query }) => [label, 'account' in query && query.account]), [['Open the lines of 1100', '1100'], ['Open the lines of 1200', '1200']]);
});

test('the columns are shown as one line only when the first row fits them', () => {
  const draft = entryDraft(rows, heading, undefined);
  assert.ok(entriesFit(rows, draft));
  assert.equal(readAs(draft), 'Date (year first), Account Code, Debit and Credit, Description, Reference');
  assert.ok(!entriesFit(rows, { ...draft, format: 'DD/MM/YYYY' }));
  assert.ok(!entriesFit(rows, { ...draft, credit: '' }));
  assert.ok(!entriesFit(rows, { ...draft, account: 'Debit' }));
  assert.ok(!entriesFit(rows, { ...draft, totalText: 'Total' }));
});

test('a file of entries may be larger than the other files', async () => {
  const sent: string[] = [];
  const api = new Api(async (url) => {
    sent.push(url);
    return new Response(JSON.stringify(url.includes('entries') ? answer : url.includes('matching') ? {} : { matching: { code: 'Code', amount: 'Amount' }, accounts: [] }), { headers: { 'content-type': 'application/json' } });
  });
  const store = new CompareStore(api);
  await store.load();
  await store.compareMonth(new Blob(['x'.repeat(300 * 1024)]), '2026-03-31', ['4000'], entryColumns(entryDraft(rows, heading, undefined)));
  assert.ok(sent.some((url) => url.includes('entries')));
});

test('an account with lines in another currency is not said to miss entries', () => {
  const view = entriesView({ ...answer, foreign: [answer.accounts[0]!.code] }, new Map(), new Map());
  assert.match(view.accounts[0]!.sum, /another currency/);
});

test('a file that can no longer be read says to choose it again', () => {
  assert.match(entriesProblem(new ApiError(0, 'unreadable', '')).text, /Choose it again/);
});

test('a refused file says why', () => {
  assert.deepEqual(entriesProblem(new ApiError(400, 'bad_request', '', [{ code: 'bad_date', row: 3, column: 'Date' }])), { text: 'Nothing was compared.', details: ['Row 3, Date: This is not a date as chosen.'] });
  assert.match(entriesProblem(new ApiError(413, 'too_large', '')).text, /too large/);
  assert.match(entriesProblem(new ApiError(429, 'too_many_requests', '')).text, /Try again in a minute/);
});

test('the columns of the entries stay when the trial balance is compared again, and a change forgets the result', async () => {
  const saved: CompareMatching[] = [];
  const matching: CompareMatching = { code: 'Code', amount: 'Amount' };
  const api = new Api(async (url, sent) => {
    if (url.includes('matching')) saved.push(JSON.parse(sent!.body as string));
    const body = url.includes('entries') ? answer : url.includes('matching') ? {} : url.includes('?') ? {} : { matching, accounts: [] };
    return Response.json(body);
  });
  const store = new CompareStore(api);
  await store.load();
  const columns = entryColumns(entryDraft(rows, heading, undefined));
  await store.compareMonth(new Blob(['x']), '2026-03-31', ['4000'], columns);
  assert.equal(store.month().kind, 'compared');
  const late = store.compareMonth(new Blob(['x']), '2026-03-31', ['4000'], columns);
  store.forgetMonth();
  await late;
  assert.equal(store.month().kind, 'idle');
  await store.compareMonth(new Blob(['x']), '2026-03-31', ['4000'], columns);
  await store.compare(new Blob(['x']), '2026-03-31', matching);
  assert.deepEqual(saved.map(({ entries }) => entries), [columns, columns, columns, columns]);
  assert.equal(store.month().kind, 'idle');
});
