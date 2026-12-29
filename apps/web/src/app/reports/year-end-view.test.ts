import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { YearEnd } from '../../../../../libs/api/src/routes.ts';
import { Api, ApiError } from '../api.ts';
import { listedAt } from '../menu.ts';
import { markYearEndFinal, takeBackYearEndFinal, yearEndExport, yearEndReport, yearEndVersionExport } from './reports-api.ts';
import { typedLine, typedProblem, yearEndProblem, yearEndView } from './year-end-view.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const report: YearEnd = {
  form: { name: 'IR10', edition: 'March 2026' },
  from: '2025-04-01',
  to: '2026-03-31',
  currency: 'NZD',
  decimals: 2,
  boxes: [
    { box: '2', name: 'Sales', amount: money('1234500'), accounts: [{ code: '4000', name: 'Sales', amount: money('1234500') }] },
    { box: '26', name: 'Exceptional items', amount: null, accounts: [] },
    { box: '55', name: 'Disposals of fixed assets', amount: null, accounts: [] },
  ],
  typed: [],
  exceptional: { box: '26', accounts: [] },
  checks: [{ key: 'profit', difference: money('0') }, { key: 'balance', difference: money('0') }],
  look: [],
  foreign: [],
  unconverted: [],
  oneMoment: true,
  final: false,
  changedWhileReading: false,
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
};

test('a box the books cannot fill is named at the top and never shown as zero', () => {
  const view = yearEndView(report, '2026-12-28');
  assert.equal(view.empty, 'Not filled from these books: boxes 26 and 55. Empty does not mean zero. Work them out yourself.');
  assert.deepEqual(view.boxes.map(({ amount }) => amount), ['12,345.00', 'Not filled', 'Not filled']);
  assert.deepEqual(view.boxes[0]!.accounts, [{ code: '4000', name: '4000 Sales', amount: '12,345.00' }]);
  assert.match(view.title, /^The year from 1 Apr 2025 to 31 Mar 2026\. /);
  assert.deepEqual(view.warnings, []);
  assert.match(view.notes.join(' '), /Checked/);
});

test('bank lines up to the end of the year not coded yet are said first among what to look at', () => {
  const view = yearEndView({ ...report, look: [{ key: 'uncoded', account: null, lines: 2 }] }, '2026-12-28');
  assert.equal(view.look[0]!.text, '2 bank lines up to the end of this year are not coded yet, so their money is not in these figures.');
});

test('typed lines are listed by box with their account, and one for a box the books fill is said not to count', () => {
  const view = yearEndView({
    ...report,
    boxes: [...report.boxes.slice(0, 1), { box: '26', name: 'Exceptional items', amount: money('50000'), accounts: [], typed: true }],
    typed: [
      { id: 'a', box: '26', label: 'Sale of a round', amount: money('50000'), account: { code: '4000', name: 'Sales' } },
      { id: 'b', box: '57', label: 'Taken home', amount: money('100') },
    ],
    exceptional: { box: '26', accounts: [{ code: '4000', name: 'Sales', box: '2', amount: money('1184500') }] },
  }, '2026-12-28');
  assert.deepEqual(view.typed.boxes, [{ box: '26', name: '26 Exceptional items' }]);
  assert.deepEqual(view.typed.lines.map(({ account, counted }) => [account, counted]), [['4000 Sales', true], ['', false]]);
  assert.deepEqual(view.typed.exceptional, { box: '26', accounts: [{ code: '4000', name: '4000 Sales, 11,845.00 in box 2' }] });
  assert.deepEqual(view.boxes.map(({ typed }) => typed), [false, true]);
});

test('a typed amount is sent in the smallest unit, and what cannot be is said before sending', () => {
  const line = { id: 'a', to: '2026-03-31', box: '28', label: ' Half ', amount: '-1,234.5' };
  assert.deepEqual(typedLine(line, 2), { id: 'a', to: '2026-03-31', box: '28', label: 'Half', amount: '-123450' });
  assert.equal(typedLine({ ...line, amount: '1.234' }, 2), 'Write the amount as a number with at most 2 decimals.');
  assert.equal(typedLine({ ...line, amount: '1.5' }, 0), 'Write the amount as a number with no decimals.');
  assert.equal(typedLine({ ...line, label: '  ' }, 2), 'Say what it is, in at most 100 characters.');
  assert.equal(typedProblem(new ApiError(422, 'refused', '', [{ code: 'negative' }])), 'This box takes no amount below zero.');
});

test('a check that does not agree is a warning with its difference, and is not called checked', () => {
  const view = yearEndView({ ...report, checks: [{ key: 'profit', difference: money('0') }, { key: 'balance', difference: money('-500') }] }, '2026-12-28');
  assert.deepEqual(view.warnings, ['Total assets less total liabilities differs from owners’ equity by −5.00. Do not use these figures until this is explained.']);
  assert.doesNotMatch(view.notes.join(' '), /Checked/);
  const profit = yearEndView({ ...report, checks: [{ key: 'profit', difference: money('100') }] }, '2026-12-28');
  assert.match(profit.warnings[0]!, /^The net profit of the boxes differs from the profit and loss by 1\.00\./);
});

test('figures read while the books moved, or with bookings on the way, say so', () => {
  const view = yearEndView({ ...report, changedWhileReading: true, oneMoment: false, unsettled: { count: 2, postings: [] } }, '2026-12-28');
  assert.match(view.warnings.join(' '), /Something was booked while this was read.*2 bookings are not in these figures/);
  assert.match(view.notes.join(' '), /read one by one/);
});

test('a year still running is called so, its last day included', () => {
  assert.match(yearEndView(report, '2026-03-31').warnings.join(' '), /has not ended/);
  assert.deepEqual(yearEndView(report, '2026-04-01').warnings, []);
});

test('what to look at names its account and keeps the reason a value is missing', () => {
  const view = yearEndView({
    ...report,
    look: [
      { key: 'credited', account: { code: '1500', name: 'Vehicles' } },
      { key: 'no_closing_value', account: null, why: 'there is no rate for USD' },
    ],
  }, '2026-12-28');
  assert.deepEqual(view.look.map(({ name, text }) => [name, text]), [
    ['1500 Vehicles', 'Money came back or was moved out of this account. Check boxes 54, 56 and 57 for it.'],
    ['', 'Foreign balances could not be valued at the end of the year: there is no rate for USD.'],
  ]);
});

test('books that start inside the year say from which day, and what to do about the time before', () => {
  const view = yearEndView({ ...report, look: [{ key: 'opened_in_year', account: null, day: '2026-08-01' }] }, '2026-12-28');
  assert.equal(view.look[0]!.text,
    'These books start on 1 Aug 2026. Income and expenses before that are not here: add them from your old records. Additions, dividends and drawings are not filled from them: type them.');
});

test('books whose opening balances hold income and expenses are told not to add them again', () => {
  const view = yearEndView({ ...report, look: [{ key: 'opened_with_figures', account: null, day: '2026-08-01' }] }, '2026-12-28');
  assert.equal(view.look[0]!.text,
    'These books start on 1 Aug 2026. The opening balances hold income and expenses from before that: do not add those again, only check that they are complete. Additions, dividends and drawings are not filled from them: type them.');
});

test('accounts without a report line are counted in a notice, which is gone when there are none', () => {
  const without = (code: string) => ({ key: 'no_report_line' as const, account: { code, name: 'x' } });
  assert.equal(yearEndView(report, '2026-12-28').unchosen, '');
  assert.equal(yearEndView({ ...report, look: [without('1')] }, '2026-12-28').unchosen,
    '1 account with figures has no report line chosen. Until it has one, boxes may be wrong, also one that reads 0.00.');
  assert.match(yearEndView({ ...report, look: [without('1'), without('2')] }, '2026-12-28').unchosen,
    /^2 accounts with figures have no report line chosen\. Until each has one,/);
});

test('an account to check names the movement box that lists it, not another box it is behind', () => {
  const held = [{ code: '1500', name: 'Vehicles', amount: money('100') }];
  const view = yearEndView({
    ...report,
    boxes: [
      { box: '36', name: 'Vehicles', amount: money('100'), accounts: held },
      { box: '54', name: 'Additions to fixed assets', amount: money('100'), accounts: held },
    ],
    look: [{ key: 'earlier_reversed', account: { code: '1500', name: 'Vehicles' } }],
  }, '2026-12-28');
  assert.equal(view.look[0]!.text, 'An entry of an earlier year was reversed on this account in this one. Check box 54 for it.');
});

test('a day that ends no financial year says when the year does end', () => {
  const refused = new ApiError(422, 'refused', 'r1', [{ code: 'not_year_end', value: '2027-03-31' }]);
  assert.equal(yearEndProblem(refused), 'That day does not end a financial year. The year holding it ends on 31 Mar 2027.');
});

const answering = (body: unknown, asked: string[] = []) =>
  new Api(async (path) => {
    asked.push(path);
    return new Response(JSON.stringify(body), { status: 200 });
  });

test('the empty boxes say which can be typed below', () => {
  const typed = { ...report, boxes: report.boxes.map((box) => (box.amount === null ? { ...box, typed: true } : box)) };
  assert.match(yearEndView(typed, '2026-12-29').empty, /Work them out yourself and type them below\.$/);
});

test('a kept version is asked for by its id, and marking and taking back send what the server reads', async () => {
  assert.equal(yearEndVersionExport('2026-03-31', 'a b'), '/api/reports/year-end/export?to=2026-03-31&version=a%20b');
  const sent: unknown[] = [];
  const api = { post: async (path: string, body: unknown) => (sent.push([path, body]), {}) } as unknown as Api;
  await takeBackYearEndFinal(api, 'v1').catch(() => {});
  await markYearEndFinal(api, { id: 'v2', to: '2026-03-31' }).catch(() => {});
  assert.deepEqual(sent, [
    ['/api/reports/year-end/versions/take-back', { id: 'v1' }],
    ['/api/reports/year-end/versions', { id: 'v2', to: '2026-03-31' }],
  ]);
});

test('with no day chosen none is sent, and an answer for another day is not shown', async () => {
  const asked: string[] = [];
  const page = { ...report, kept: { versions: [], final: null, changed: [], moved: [], holding: [] } };
  await assert.rejects(yearEndReport(answering(report), ''), ApiError);
  assert.equal((await yearEndReport(answering(page, asked), '')).to, '2026-03-31');
  await yearEndReport(answering(page, asked), '2026-03-31');
  assert.deepEqual(asked, ['/api/reports/year-end', '/api/reports/year-end?to=2026-03-31']);
  await assert.rejects(yearEndReport(answering(page), '2025-03-31'), ApiError);
  await assert.rejects(yearEndReport(answering({ ...page, boxes: [{ box: '2', name: 'Sales', accounts: [] }] }), ''), ApiError);
  assert.equal(yearEndExport('2026-03-31'), '/api/reports/year-end/export?to=2026-03-31');
});

test('entries opened from a year-end box stay under the year-end page in the menu', () => {
  assert.equal(listedAt('/reports/account-lines?account=4000&back=year-end'), 'reports/year-end');
});
