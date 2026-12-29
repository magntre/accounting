import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { figure, reportProblem, standing, today, worthRetrying } from './report-texts.ts';
import { ReportStore } from './report-state.ts';
import { trialBalance, trialBalanceExport } from './reports-api.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const row = { code: '1000', name: 'Everyday account', type: 'asset', ledgerKey: 'a', currency: 'NZD', decimals: 2, debit: money('100'), credit: null };
const total = { currency: 'NZD', decimals: 2, debits: money('100'), credits: money('100'), balanced: true, home: true };
const report = { date: '2026-03-31', currency: 'NZD', oneMoment: true, final: false, lockedThrough: '', accounts: [row], totals: [total], unsettled: { count: 0, postings: [] } };

function store(answer: (path: string) => unknown) {
  const api = new Api(async (path) => Response.json(await answer(path)));
  return new ReportStore((date: string) => trialBalance(api, date));
}

test('the report for the day asked is shown, and a late answer for another day is dropped', async () => {
  let release = () => {};
  const slow = new Promise<void>((resolve) => (release = resolve));
  const paths: string[] = [];
  const shown = store(async (path) => {
    paths.push(path);
    if (path.endsWith('2026-03-01')) await slow;
    return { ...report, date: path.slice(-10) };
  });
  const first = shown.load('2026-03-01');
  await shown.load('2026-03-31');
  release();
  await first;
  const now = shown.state();
  assert.equal(now.kind === 'ready' && now.report.date, '2026-03-31');
  assert.equal(paths[1], '/api/reports/trial-balance?date=2026-03-31');
});

test('a report that is not as agreed is a bad answer', async () => {
  const wrong = [
    { date: '2026-03-30' },
    { oneMoment: undefined },
    { unsettled: {} },
    { unsettled: { count: 0 } },
    { currency: undefined },
    { accounts: [{ ...row, debit: money('1.50') }] },
    { accounts: [{ ...row, debit: money('1', 'EUR') }] },
    { accounts: [{ ...row, decimals: 9 }] },
    { accounts: [{ ...row, currency: 'EUR', debit: null }] },
    { totals: [{ ...total, balanced: 'yes' }] },
    { totals: [{ ...total, balanced: undefined }] },
    { totals: [{ ...total, debits: money('100', 'EUR') }] },
    { totals: [{ ...total, credits: money('') }] },
    { accounts: [{ ...row, debit: money('1'.repeat(31)) }] },
  ];
  for (const change of wrong) {
    const shown = store(() => ({ ...report, ...change }));
    await shown.load(report.date);
    const now = shown.state();
    assert.equal(now.kind === 'failed' && now.error.code, 'bad_answer', JSON.stringify(change));
  }
});

test('a total that could not be checked is shown, not refused', async () => {
  const shown = store(() => ({ ...report, oneMoment: false, totals: [{ ...total, balanced: null }] }));
  await shown.load(report.date);
  const now = shown.state();
  assert.equal(now.kind === 'ready' && now.report.totals[0]?.balanced, null);
});

test('figures keep every digit, the day follows the time zone, and a failure says what happened', () => {
  assert.equal(figure(money('-123456789012345678'), 2), '−1,234,567,890,123,456.78');
  assert.equal(figure(money('1500', 'XXX'), null), '1,500');
  assert.equal(figure(null, 2), '');
  assert.equal(today('Pacific/Auckland', new Date('2026-03-31T12:00:00Z')), '2026-04-01');
  assert.equal(reportProblem(new ApiError(409, 'conflict', '', [{ code: 'no_books' }])), 'The books are not set up yet.');
  assert.match(reportProblem(new ApiError(400, 'bad_request', '', [{ code: 'date' }])), /not a date/);
  assert.match(reportProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
  assert.match(reportProblem(new ApiError(0, 'unreachable', '')), /not answering/);
  assert.equal(reportProblem(new ApiError(500, 'internal', '')), 'The report could not be loaded.');
  assert.equal(trialBalanceExport('2026-03-31'), '/api/reports/trial-balance/export?date=2026-03-31');
  assert.match(reportProblem(new ApiError(503, 'unavailable', '')), /did not answer in time/);
  assert.match(reportProblem(new ApiError(503, 'reports_not_set_up', '')), /not set up on this server/);
});

test('a day in closed books says so instead of saying the figures may change, and final stays the ledger lock', () => {
  const open = { final: false, closedThrough: '2026-11-30' };
  assert.equal(standing(open, '2026-11-30', 'day'), 'The books are closed through 30 Nov 2026. They can be opened again in Settings, Close the books.');
  assert.equal(standing(open, '2026-12-01', 'day'), 'These figures may still change.');
  const shut = 'The books are closed through 30 Nov 2026. They can be opened again in Settings, Close the books.';
  const abroad = { ...open, converted: [{}], unconverted: [] };
  assert.equal(standing(abroad, '2026-11-30', 'day'), `${shut} These figures may still change: a rate can be added or corrected later.`);
  assert.equal(standing({ ...open, unconverted: [{}] }, '2026-11-30', 'day'), shut);
  const imported = { ...abroad, imported: { amount: true, earlier: false, notAdded: false } };
  assert.equal(standing(imported, '2026-11-30', 'day'), `${shut} These figures may still change: an import can be withdrawn.`);
  assert.match(standing({ ...open, final: true }, '2026-11-30', 'day'), /^Final/);
});

test('trying again is not offered when the same request would be refused again', () => {
  const retry = (status: number, code?: string) => worthRetrying(new ApiError(status, 'refused', '', code ? [{ code }] : []));
  const hopeless = ['date', 'range', 'before_opening', 'opening_split', 'no_balance_date', 'no_books', 'no_account', 'too_large', 'too_many_months', 'too_large_for_months', 'no_months_in_imported_year', 'imported_year'];
  assert.deepEqual(hopeless.filter((code) => retry(422, code)), []);
  assert.equal(retry(400, 'no_role'), false);
  assert.equal(worthRetrying(new ApiError(503, 'reports_not_set_up', '', [])), false);
  assert.deepEqual([retry(403), retry(503), retry(0), retry(422, 'page_token')], [false, true, true, true]);
});

test('a refresh keeps the report shown, and says it is refreshing until the latest answer', async () => {
  const releases: (() => void)[] = [];
  const shown = store(async (path) => {
    await new Promise<void>((resolve) => releases.push(resolve));
    return { ...report, date: path.slice(-10) };
  });
  const loading = shown.load('2026-03-01');
  releases[0]!();
  await loading;
  const first = shown.refresh('2026-03-01');
  const second = shown.refresh('2026-03-31');
  assert.deepEqual([shown.state().kind, shown.refreshing()], ['ready', true]);
  releases[1]!();
  await first;
  assert.equal(shown.refreshing(), true);
  releases[2]!();
  await second;
  assert.equal(shown.refreshing(), false);
});
