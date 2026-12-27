import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareProblem } from './compare-texts.ts';
import { fileRows, headingAt } from '../bank/file-columns.ts';
import { Api } from '../api.ts';
import { changedSince, choices, draftFor, matchingOf, ready, theirAccounts, toMatch } from './compare-matching.ts';
import { CompareStore } from './compare-state.ts';
import { lastMonthEnd } from './report-texts.ts';
import { comparisonView } from './compare-view.ts';
import type { Comparison, CompareMatching } from './compare-api.ts';

const text = 'Trial balance\nAccount Code,Account,Debit,Credit\n100,Cheque account,1150.00,\n4000,Sales,,1000.00\n"",Total,1150.00,1000.00\nX9,Old rent,5.00,\n';
const rows = fileRows(new TextEncoder().encode(text))!;
const heading = rows[headingAt(rows)]!;

test('the columns are guessed from the headings and the accounts of the file are read', () => {
  const draft = draftFor(heading, null);
  assert.deepEqual([draft.skip, draft.code, draft.name, draft.sides, draft.debit, draft.credit], [1, 'Account Code', 'Account', true, 'Debit', 'Credit']);
  assert.ok(ready(draft));
  assert.deepEqual(theirAccounts(text, draft).map(({ code, name }) => [code, name]), [['100', 'Cheque account'], ['4000', 'Sales'], ['X9', 'Old rent']]);
  assert.deepEqual(toMatch(theirAccounts(text, draft), new Set(['100', '4000']), draft, false).map(({ code }) => code), ['X9']);
});

test('a remembered matching is kept and only what was chosen is sent back', () => {
  const held: CompareMatching = { skip: 1, code: 'Account Code', debit: 'Debit', credit: 'Credit', total: { column: 'Account', text: 'Total' }, accounts: { X9: '6100' }, retained: '900', together: [['100', '101']] };
  const draft = draftFor(heading, held);
  assert.deepEqual(matchingOf(draft), { ...held, name: 'Account' });
  const emptied = { ...draft, name: '', totalText: ' ', accounts: { X9: '' }, retained: '', together: [['', '']] };
  assert.deepEqual(matchingOf(emptied), { skip: 1, code: 'Account Code', debit: 'Debit', credit: 'Credit' });
  assert.deepEqual(theirAccounts(text, { ...draft, ignore: [{ column: 'Account', text: 'Old' }] }).map(({ code }) => code), ['100', '4000']);
});

test('a remembered matching is shown again only for a missing column or a new account with no match', () => {
  const held: CompareMatching = { skip: 1, code: 'Account Code', name: 'Account', debit: 'Debit', credit: 'Credit' };
  const theirs = theirAccounts(text, draftFor(heading, held));
  const ours = new Set(['100', '4000']);
  assert.deepEqual(changedSince(held, heading, theirs, ours), ['New in this file, with no account here: X9 Old rent.']);
  assert.deepEqual(changedSince({ ...held, left: ['X9'] }, heading, theirs, ours), []);
  assert.deepEqual(changedSince({ ...held, accounts: { X9: '6100' } }, heading, theirs, ours), []);
  assert.deepEqual(changedSince({ ...held, debit: 'Dr' }, heading, theirs, ours), ['The file has no column “Dr”.']);
  assert.deepEqual(changedSince({ ...held, left: ['X9'], ignore: [{ column: 'Kind', text: 'Sub' }] }, heading, theirs, ours), ['The file has no column “Kind”.']);
  assert.deepEqual(matchingOf({ ...draftFor(heading, held), left: ['X9'] }).left, ['X9']);
});

test('the day starts at the end of the month before', () => {
  assert.deepEqual(['2026-04-01', '2026-01-31', '2028-03-15'].map(lastMonthEnd), ['2026-03-31', '2025-12-31', '2028-02-29']);
});

const answer: Comparison = {
  date: '2026-03-31',
  currency: 'NZD',
  decimals: 2,
  waiting: 1,
  monthColumn: false,
  causes: [
    { what: 'draft', found: [{ of: 'Harbour Supplies 17 of 2026-03-20', link: { to: 'draft', id: 'd1' } }], on: [{ code: '6100', amount: '10000' }], likely: null },
    { what: 'later', found: [{ of: 'bank entry of 2026-03-30', link: { to: 'line', id: 'l1', account: 'b1' } }], on: [{ code: '100', amount: '1500' }], likely: null },
    { what: 'uncoded', found: [{ of: null, link: { to: 'lines' } }], on: [{ code: '100', amount: '-2500' }], likely: { code: '6200', amount: '2500' } },
  ],
  differences: [
    { code: '6100', name: 'Rent', theirs: '10000', ours: '500', explained: '-10000', foreign: false, open: [{ of: 'invoice 17 of 2026-03-02', link: { to: 'invoice', id: 'i1' } }] },
    { code: '6200', name: 'Power', theirs: '0', ours: '500', explained: '0', foreign: true, open: [] },
  ],
  small: [{ code: '2200', name: 'GST', theirs: '-103', ours: '-100', explained: '0', foreign: false, open: [] }],
  unmatched: [{ code: 'X9', name: 'Old rent', theirs: '500' }],
  pairs: [['6100', '6200']],
};

test('an amount that is earlier years\' profit here says so', () => {
  const view = comparisonView({ ...answer, causes: [{ what: 'draft', found: [{ of: 'bill', link: null }], on: [{ code: '6200', amount: '30000', earlier: true }], likely: null }] }, [{ code: '6200', name: 'Owner' }]);
  assert.match(view.causes[0]!.on, /^300\.00 on 6200 .+ \(as earlier years' profit\)$/);
});

test('causes are worded with their pages, and what is left is shown ours less theirs', () => {
  const view = comparisonView(answer, [{ code: '100', name: 'Cheque account' }, { code: '6100', name: 'Rent' }, { code: '6200', name: 'Power' }]);
  assert.deepEqual(view.causes, [
    { text: 'Draft bill Harbour Supplies 17 of 20 Mar 2026 is not approved here', links: [{ label: 'Open it', path: '/purchases/bills/drafts/d1' }], on: '100.00 on 6100 Rent' },
    {
      text: 'bank entry of 30 Mar 2026 was booked after this date',
      links: [{ label: 'Open it', path: '/bank/lines', query: { account: 'b1', line: 'l1', show: 'all' } }],
      on: '15.00 on 100 Cheque account',
    },
    { text: 'Bank lines not coded', links: [{ label: 'Lines to code', path: '/bank/lines' }], on: '25.00 on 100 Cheque account, likely 25.00 on 6200 Power' },
  ]);
  assert.deepEqual([view.differences[0]!.difference, view.differences[0]!.unexplained], ['−95.00', '5.00']);
  assert.deepEqual(view.differences[0]!.open, [{ label: 'invoice 17 of 2 Mar 2026', path: '/sales/invoices/i1' }]);
  assert.equal(view.smallSum, '0.03');
  assert.equal(view.pairs[0], 'Nothing here explains 5.00 between 6100 Rent and 6200 Power: look for one entry on those two.');
  assert.equal(view.agrees, false);
});

test('a comparison saves the matching first and forgets an answer that came too late', async () => {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    const body = path === '/api/reports/compare' && init.method === 'GET' ? { matching: null, accounts: [] } : path.includes('matching') ? {} : answer;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const store = new CompareStore(api);
  await store.load();
  await store.compare(new Blob(['x']), '2026-03-31', { code: 'Code', amount: 'Amount' });
  assert.deepEqual(calls, ['GET /api/reports/compare', 'POST /api/reports/compare/matching', 'POST /api/reports/compare?date=2026-03-31']);
  assert.equal(store.run().kind, 'compared');
  const late = store.compare(new Blob(['x']), '2026-03-31', { code: 'Code', amount: 'Amount' });
  store.forget();
  await late;
  assert.equal(store.run().kind, 'idle');
});

test('an answer with an amount that is not whole cents is refused', async () => {
  const likely = { ...answer, causes: [{ ...answer.causes[2]!, likely: { code: '6200', amount: '25.00' } }] };
  const unmatched = { ...answer, unmatched: [{ code: 'X9', name: 'Old rent', theirs: '5.00' }] };
  for (const bad of [likely, unmatched]) {
    const store = new CompareStore(new Api(async (path) => new Response(JSON.stringify(path.includes('matching') ? {} : bad), { status: 200 })));
    await store.compare(new Blob(['x']), '2026-03-31', { code: 'Code', amount: 'Amount' });
    assert.equal(store.run().kind, 'failed');
  }
});

test('a closed row holds no option list, and every open one shares the same', () => {
  const accounts = [{ code: '100' }, { code: '200' }];
  assert.deepEqual(choices(accounts, '', false), []);
  assert.deepEqual(choices(accounts, '200', false), [{ code: '200' }]);
  assert.equal(choices(accounts, '', true), accounts);
});

test('a balance that cannot be valued says which rate is missing or that it is too large', () => {
  assert.equal(compareProblem({ code: 'no_rate', value: 'USD' }), 'A balance in USD has no exchange rate for that day.');
  assert.match(compareProblem({ code: 'too_large' }), /too large to value/);
});
