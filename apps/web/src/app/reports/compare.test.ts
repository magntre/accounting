import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareProblem } from './compare-texts.ts';
import { fileRows, headingAt } from '../bank/file-columns.ts';
import { Api, ApiError } from '../api.ts';
import { changedSince, choices, draftFor, matchingOf, ready, theirAccounts, toMatch } from './compare-matching.ts';
import { CompareStore } from './compare-state.ts';
import { lastMonthEnd } from './report-texts.ts';
import type { GstComparison } from './compare-api.ts';
import { CompareGstStore } from './compare-gst-state.ts';
import { firstEnded, gstProblem, gstView, typedBoxes } from './compare-gst-view.ts';
import { gstApart, comparisonView, monthGuess, unrealisedApart } from './compare-view.ts';
import { stillToChoose } from './compare-entries.ts';
import { keep, keptFor, type Kept } from './compare-kept.ts';
import type { Comparison, CompareMatching } from './compare-api.ts';
import type { CompareEntries } from '../../../../../libs/api/src/routes.ts';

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
      text: 'Bank entry of 30 Mar 2026 was booked after this date',
      links: [{ label: 'Open it', path: '/bank/lines', query: { account: 'b1', line: 'l1', show: 'all' } }],
      on: '15.00 on 100 Cheque account',
    },
    { text: 'Bank lines not coded', links: [{ label: 'Lines to code', path: '/bank/lines' }], on: '25.00 on 100 Cheque account, likely 25.00 on 6200 Power' },
  ]);
  assert.deepEqual([view.differences[0]!.difference, view.differences[0]!.unexplained], ['−95.00', '5.00']);
  assert.deepEqual(view.differences[0]!.open, [{ label: 'invoice 17 of 2 Mar 2026', path: '/sales/invoices/i1' }]);
  assert.equal(view.smallSum, '0.03');
  assert.deepEqual(view.small[0]!.entries, [{ label: '2200 GST', query: { account: '2200', from: '2026-03-01', to: '2026-03-31', back: 'compare' } }]);
  assert.equal(view.pairs[0], 'Nothing here explains 5.00 between 6100 Rent and 6200 Power: look for one entry on those two.');
  assert.equal(view.agrees, '');
});

test('rounding alone still agrees, and no total of nothing is given', () => {
  const rounding = (difference: string, ours: string) => ({ ...answer.small[0]!, code: difference, theirs: '100', ours, explained: '0' });
  const view = comparisonView({ ...answer, causes: [], differences: [], unmatched: [], small: [rounding('1', '103'), rounding('2', '97')], pairs: [] }, []);
  assert.deepEqual([view.agrees, view.smallSum], ['The two agree, apart from rounding of five cents or less.', '']);
});

test('a payment made after the day, and a cause that is only likely, are said so', () => {
  const view = comparisonView({
    ...answer,
    causes: [{ what: 'missing', found: [{ of: 'invoice S-9 of 2026-03-02', link: null }], on: [], likely: null, perhaps: true }],
    differences: [{ ...answer.differences[0]!, open: [{ of: 'invoice 17 of 2026-03-02', link: { to: 'invoice', id: 'i1' }, paidOn: '2026-04-01' }] }],
  }, []);
  assert.equal(view.causes[0]!.text, 'Invoice S-9 of 2 Mar 2026 may not be in the other system');
  assert.equal(view.differences[0]!.open[0]!.after, ', with a payment on 1 Apr 2026, after this day');
});

test('a row with no account code has no lines to link to', () => {
  const view = comparisonView({ ...answer, differences: [{ ...answer.differences[1]!, code: null }], pairs: [] }, []);
  assert.deepEqual(view.differences[0]!.entries, []);
});

test('a row of accounts held as one links to the lines of each', () => {
  const view = comparisonView({ ...answer, differences: [{ ...answer.differences[1]!, code: '6100 + 6200', name: 'Rent + Power' }], pairs: [] }, [{ code: '6100', name: 'Rent' }, { code: '6200', name: 'Power' }]);
  assert.deepEqual(view.differences[0]!.entries.map(({ label, query }) => [label, query.account]), [['6100 Rent', '6100'], ['6200 Power', '6200']]);
});

test('a comparison is kept for the sign-in that made it only, until another file is chosen', () => {
  const [session, other] = [{}, {}];
  const comparison = { date: '2026-03-31' } as Kept;
  keep(session, comparison);
  keep(null, comparison);
  assert.deepEqual([keptFor(session), keptFor(other), keptFor(null)], [comparison, undefined, undefined]);
  keep(session, null);
  assert.equal(keptFor(session), undefined);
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

const money = (amount: string) => ({ amount, currency: 'NZD' });
const sale = { id: 's1', date: '2026-04-02', code: 'standard_sale', net: money('10000'), tax: money('1500'), gross: money('11500'), description: 'Counter sales', bankLineId: null, document: null };
const gst: GstComparison = {
  period: { start: '2026-04-01', end: '2026-09-30', due: '2026-10-28' },
  currency: 'NZD',
  decimals: 2,
  differences: [
    { box: '5', theirs: '1150000', ours: '1161500', small: false },
    { box: '15', theirs: '150000', ours: '150002', small: true },
  ],
  items: [sale],
  leftOut: [],
  unclaimed: [],
  unfiled: 1,
  uncoded: 2,
  waiting: 0,
};

test('the boxes typed are sent without outer spaces, a dollar sign, thousands commas or empty ones', () => {
  const typed = new Map([['5', '$11,500.00'], ['6', ''], ['11', ' 575 '], ['15', '-1,425.00']]);
  assert.equal(typedBoxes(typed), '5=11500.00,11=575,15=-1425.00');
  for (const unclear of ['1,5', '0,500', '1.500,00', '12,34.00', '115 00', '11 500.00']) assert.equal(typedBoxes(new Map([['5', unclear]])), `5=${unclear}`);
  assert.equal(typedBoxes(new Map([['5', '-1,234,567.00']])), '5=-1234567.00');
});

test('the period offered first is the latest that has ended', () => {
  const periods = ['2027-03-31', '2026-09-30'].map((end) => ({ start: '', end, due: '' }));
  assert.equal(firstEnded(periods, '2026-12-27'), '2026-09-30');
  assert.equal(firstEnded(periods, '2026-05-01'), '2027-03-31');
  assert.equal(firstEnded(periods, '2027-03-31'), '2026-09-30');
  assert.equal(firstEnded([], '2026-05-01'), '');
});

test('boxes that differ are shown ours less theirs, with the entries and what is left out', () => {
  const view = gstView(gst);
  assert.deepEqual(view.differences, [{ box: '5 Sales and income, GST included', theirs: '11,500.00', ours: '11,615.00', difference: '115.00' }]);
  assert.equal(view.small[0]!.difference, '0.02');
  assert.equal(view.lists[0]!.entries[0]!.kind, 'Sale with GST, GST 15.00');
  assert.equal(view.lists.length, 1);
  const transfer = { ...sale, id: 't1', code: 'outside', description: 'To savings' };
  assert.deepEqual(gstView({ ...gst, items: [sale, transfer] }).lists.map(({ title, entries }) => [title, entries.map(({ id }) => id)]), [
    ['Entries in our boxes', ['s1']],
    ['Entries that belong in no box', ['t1']],
  ]);
  assert.deepEqual(gstView({ ...gst, items: [sale, transfer], differences: gst.differences.filter(({ small }) => small) }).lists, []);
  assert.deepEqual(view.notes, ['1 entry from earlier periods not recorded as filed, not in our boxes.', '2 bank lines up to 30 Sep 2026 not coded, so not in our boxes.']);
  assert.equal(view.agrees, false);
  assert.equal(gstView({ ...gst, differences: [] }).agrees, true);
  assert.equal(gstView({ ...gst, waiting: 2 }).notes.at(-1), 'Bookings not in the ledger yet: 2.');
  const outside = gstView({ ...gst, differences: [], leftOut: gst.items, unclaimed: gst.items });
  assert.deepEqual(outside.lists.map(({ title, entries }) => [title, entries.length]), [
    ['1 entry a preview leaves to you, not in our boxes', 1],
    ['1 purchase without a tax invoice, GST not claimed', 1],
  ]);
  const refund = gstView({ ...gst, differences: [{ box: '15', theirs: '-9007199254740993', ours: '150', small: false }] });
  assert.equal(refund.differences[0]!.theirs, '−90,071,992,547,409.93');
  assert.equal(refund.differences[0]!.difference, '90,071,992,547,411.43');
});

test('the GST return is compared over a period offered, and a bad answer or a refusal is a failure', async () => {
  const calls: string[] = [];
  let answered: object = gst;
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path} ${init.body ?? ''}`.trim());
    const late = init.body?.toString().includes('held');
    const body = JSON.stringify(init.method === 'GET' ? { periods: [gst.period] } : late ? { ...gst, uncoded: 7 } : answered);
    if (late) await held;
    return new Response(body, { status: 200 });
  });
  const store = new CompareGstStore(api);
  await store.load();
  await store.compare('2026-09-30', '5=1');
  assert.deepEqual(calls, ['GET /api/reports/compare/gst-return', 'POST /api/reports/compare/gst-return {"periodEnd":"2026-09-30","boxes":"5=1"}']);
  assert.equal(store.run().kind, 'compared');
  const wrong = [{ differences: [{ box: '5', theirs: '1.00', ours: '0', small: false }] }, { period: { ...gst.period, end: '2026-03-31' } }, { currency: undefined }, { decimals: 9 }, { uncoded: 'two' }, { unfiled: 0.5 }, { waiting: undefined }];
  wrong.push({ differences: [{ box: '5', theirs: '1', ours: '0' }] } as never);
  const item = { ...gst.items[0]!, gross: { amount: '1.00', currency: 'NZD' } };
  wrong.push({ items: [item] } as never, { leftOut: [item] } as never, { unclaimed: [item] } as never);
  for (const part of wrong) {
    answered = { ...gst, ...part };
    await store.compare('2026-09-30', '5=1');
    assert.equal(store.run().kind, 'failed');
  }
  answered = gst;
  const late = store.compare('2026-09-30', '5=1');
  store.forget();
  await late;
  assert.equal(store.run().kind, 'idle');
  const older = store.compare('2026-09-30', 'held');
  await store.compare('2026-09-30', '5=2');
  release();
  await older;
  const shown = store.run();
  assert.equal(shown.kind === 'compared' && shown.answer.uncoded, 2);
});

test('periods that cannot be read are a failure to load', async () => {
  for (const periods of [undefined, [{ start: '2026-04-01' }]]) {
    const store = new CompareGstStore(new Api(async () => new Response(JSON.stringify({ periods }), { status: 200 })));
    await store.load();
    assert.equal(store.periods().kind, 'failed');
  }
});

test('refused boxes are said in words', () => {
  const error = (code: string) => new ApiError(422, 'refused', '', [{ code } as ApiError['details'][number]]);
  assert.match(gstProblem(error('bad_boxes')), /boxes 5, 11 and 15/);
  assert.match(gstProblem(error('filed')), /already recorded/);
});

test('a month column is guessed until the entries explain most differences', () => {
  const guess = { ...answer, monthColumn: true };
  const entries = (explained: string[]) => ({ accounts: answer.differences.map(({ code }, at) => ({ code, explained: explained[at] })) }) as CompareEntries;
  assert.equal(monthGuess(answer, undefined), false);
  assert.equal(monthGuess(guess, undefined), true);
  assert.equal(monthGuess(guess, entries(['0', '0'])), true);
  assert.equal(monthGuess(guess, entries(['-9500', '500'])), false);
  assert.equal(monthGuess(guess, entries(['-9500', '0'])), false);
});

test('GST held here in two accounts is offered as one when their file has it in one', () => {
  const line = (code: string, theirs: string) => ({ code, name: code, theirs, ours: '100', explained: '0', foreign: false, open: [] });
  const apart = (lines: ReturnType<typeof line>[], gst = ['820', '825']) => gstApart({ ...answer, differences: lines, small: [] }, gst);
  assert.deepEqual(apart([line('820', '200'), line('825', '0')]), ['820', '825']);
  assert.equal(apart([line('820', '200'), line('825', '50')]), undefined);
  assert.equal(apart([line('820', '0'), line('825', '0')]), undefined);
  assert.deepEqual(gstApart({ ...answer, differences: [line('820', '200')], small: [line('825', '0')] }, ['820', '825']), ['820', '825']);
  assert.equal(apart([line('820', '200')]), undefined);
  assert.equal(apart([line('820', '200'), line('825', '0')], ['820']), undefined);
});

test('unrealised exchange with no account here is named, however small', () => {
  const line = (code: string | null, name: string) => ({ code, name, theirs: '0', ours: '-2000', explained: '0', foreign: false, open: [] });
  const own = line(null, 'Unrealised exchange difference');
  assert.equal(unrealisedApart({ ...answer, differences: [own], small: [] }), true);
  assert.equal(unrealisedApart({ ...answer, differences: [], small: [own] }), true);
  assert.equal(unrealisedApart({ ...answer, differences: [line(null, 'a1, not in the chart'), line('5640', 'Unrealised exchange difference')], small: [] }), false);
});

test('the columns still to be chosen are named for either way of writing amounts', () => {
  const draft = { sides: true, date: '', account: 'Code', debit: '', credit: 'Credit', amount: '' } as Parameters<typeof stillToChoose>[0];
  assert.deepEqual(stillToChoose(draft), ['Date column', 'Debit column of the entries']);
  assert.deepEqual(stillToChoose({ ...draft, sides: false }), ['Date column', 'Amount column of the entries']);
  assert.deepEqual(stillToChoose({ ...draft, date: 'When', debit: 'Debit' }), []);
});
