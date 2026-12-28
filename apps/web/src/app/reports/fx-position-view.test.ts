import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FxPosition, FxPositionRow } from '../../../../../libs/api/src/routes.ts';
import { ApiError, Api } from '../api.ts';
import { fxPositionView } from './fx-position-view.ts';
import { positionProblem } from './report-texts.ts';
import { fxPosition } from './reports-api.ts';
import { unrated } from '../rates/rates-texts.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });

const row = (kind: FxPositionRow['kind'], code: string, value: string, difference: string): FxPositionRow => ({
  kind,
  code,
  name: 'US dollar account',
  currency: 'USD',
  decimals: 2,
  balance: money('146000', 'USD'),
  carried: money('240000'),
  rate: '1.65000000',
  quote: 'home_per_foreign',
  rateDate: '2026-03-30',
  source: 'entered by hand',
  value: money(value),
  difference: money(difference),
});

const report: FxPosition = {
  date: '2026-03-31',
  currency: 'NZD',
  rows: [row('payable', '2000', '241500', '-1500'), row('account', '1010', '240900', '900')],
  difference: money('-600'),
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
};

test('money held comes before what is owed, with the rate and a gain or a loss in words', () => {
  const view = fxPositionView(report, 2);
  assert.deepEqual(view.groups.map((group) => group.heading), ['Money held', 'You owe']);
  assert.deepEqual(view.groups[0]!.rows[0], {
    key: 'account 1010 USD',
    name: '1010 US dollar account',
    balance: '1,460.00 USD',
    carried: '2,400.00',
    rate: '1 USD = 1.6500 NZD',
    from: '30 Mar 2026, entered by hand',
    value: '2,409.00',
    difference: '9.00 gain',
  });
  assert.equal(view.groups[1]!.rows[0]!.difference, '15.00 loss');
  assert.equal(view.total, 'In all, a loss of 6.00 NZD against what was booked, at these rates.');
  assert.equal(fxPositionView({ ...report, rows: [], difference: money('0') }, 2).total, '');
});

test('large figures stay exact, and what is missing from them or closed is said', () => {
  const view = fxPositionView(
    {
      ...report,
      difference: money('900719925474099301'),
      unsettled: { count: 1, postings: [{ key: 'bank:1', date: '2026-03-30', state: 'refused', refusal: null }] },
      closedThrough: '2026-03-31',
    },
    2,
  );
  assert.equal(view.total, 'In all, a gain of 9,007,199,254,740,993.01 NZD against what was booked, at these rates.');
  assert.deepEqual(view.warnings, ['1 booking refused by the ledger is not in these figures. See Bookings the books refused, from Summary.']);
  assert.match(view.closed, /closed through 31 Mar 2026/);
});

test('a rate quoted the other way reads that way, and figures that cancel show neither gain nor loss', () => {
  const view = fxPositionView({ ...report, rows: [{ ...row('receivable', '1100', '240000', '0'), quote: 'foreign_per_home', rate: '0.60600000' }], difference: money('0') }, 2);
  assert.equal(view.groups[0]!.rows[0]!.rate, '1 NZD = 0.6060 USD');
  assert.equal(view.groups[0]!.rows[0]!.difference, '0.00');
  assert.equal(view.total, 'No gain or loss in all.');
});

test('an answer that is not the report of the day asked is refused', async () => {
  const answering = (body: object) => new Api(async () => new Response(JSON.stringify(body)));
  assert.equal((await fxPosition(answering(report), '2026-03-31')).rows.length, 2);
  for (const bad of [{ ...report, date: '2026-03-30' }, { ...report, rows: [{ ...report.rows[0], value: money('1', 'USD') }] }]) {
    await assert.rejects(fxPosition(answering(bad), '2026-03-31'), ApiError);
  }
});

test('each currency without a rate is named once', () => {
  assert.deepEqual(unrated([{ code: 'no_rate', value: 'USD' }, { code: 'no_rate', value: 'EUR' }, { code: 'no_rate', value: 'USD' }, { code: 'no_rate' }, { code: 'too_large', value: 'AUD' }]), ['USD', 'EUR']);
});

test('a missing rate says what to do', () => {
  assert.match(positionProblem(new ApiError(400, 'refused', 'r', [{ code: 'no_rate' }])), /an owner adds the rate in Settings, Exchange rates/);
  assert.match(positionProblem(new ApiError(400, 'refused', 'r', [{ code: 'no_rate', value: 'USD' }, { code: 'no_rate', value: 'EUR' }])), /no exchange rate for USD or EUR/);
  assert.match(positionProblem(new ApiError(413, 'too_large', 'r', [{ code: 'too_large' }])), /value is too large/);
  assert.equal(positionProblem(new ApiError(403, 'forbidden', 'r')), 'You are not allowed to see this report.');
});
