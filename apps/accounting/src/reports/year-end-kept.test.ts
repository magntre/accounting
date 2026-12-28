import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { YearEnd, YearEndBox } from '../../../../libs/api/src/routes.ts';
import { changesSince, markFinal, unfit } from './year-end-kept.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const box = (number: string, amount: string | null, accounts: [string, string, string][] = []): YearEndBox => ({
  box: number,
  name: `Box ${number}`,
  amount: amount === null ? null : nzd(amount),
  accounts: accounts.map(([code, name, held]) => ({ code, name, amount: nzd(held) })),
});
const figures = (...boxes: YearEndBox[]) => ({ currency: 'NZD', boxes });

test('a box with the same total and other accounts behind it has not changed, but its accounts have moved', () => {
  const then = figures(box('10', '500', [['400', 'Rent', '500']]), box('24', '90', [['420', 'Power', '60'], ['430', 'Phone', '30']]));
  const now = figures(box('10', '500', [['400', 'Rent', '500']]), box('24', '90', [['420', 'Power', '30'], ['430', 'Phone', '60']]));
  assert.deepEqual(changesSince(then, now), { changed: [], moved: [{
    box: '24',
    name: 'Box 24',
    then: nzd('90'),
    now: nzd('90'),
    accounts: [
      { code: '420', name: 'Power', then: nzd('60'), now: nzd('30') },
      { code: '430', name: 'Phone', then: nzd('30'), now: nzd('60') },
    ],
  }] });
});

test('a changed box shows then, now and only the accounts that moved', () => {
  const then = figures(box('10', '700', [['400', 'Rent', '500'], ['420', 'Power', '200']]));
  const now = figures(box('10', '950', [['400', 'Rent', '500'], ['420', 'Power', '350'], ['430', 'Water', '100']]));
  assert.deepEqual(changesSince(then, now).changed, [{
    box: '10',
    name: 'Box 10',
    then: nzd('700'),
    now: nzd('950'),
    accounts: [
      { code: '420', name: 'Power', then: nzd('200'), now: nzd('350') },
      { code: '430', name: 'Water', then: null, now: nzd('100') },
    ],
  }]);
});

test('the parts of one account in a box count together, and typed rows go by their label', () => {
  const then = figures(box('10', '400', [['400', 'Rent', '500'], ['400', 'Flood (to box 26)', '-100']]), box('55', '30', [['', 'Sold the van', '30']]));
  const now = figures(box('10', '500', [['400', 'Rent', '500']]), box('55', '80', [['', 'Sold the van', '30'], ['', 'Sold a saw', '50']]));
  assert.deepEqual(changesSince(then, now).changed.map(({ box: number, accounts }) => [number, accounts]), [
    ['10', [{ code: '400', name: 'Rent', then: nzd('400'), now: nzd('500') }]],
    ['55', [{ code: '', name: 'Sold a saw', then: null, now: nzd('50') }]],
  ]);
});

test('a box that was not filled and is now zero has changed, and boxes are in number order', () => {
  const { changed } = changesSince(figures(box('9', null), box('25', '1')), figures(box('25', '2'), box('9', '0')));
  assert.deepEqual(changed.map((one) => [one.box, one.then, one.now]), [['9', null, nzd('0')], ['25', nzd('1'), nzd('2')]]);
});

test('an account at nothing that is no longer listed has not moved', () => {
  const [changed] = changesSince(figures(box('10', '0', [['400', 'Rent', '0']])), figures(box('10', '50', [['410', 'Lease', '50']]))).changed;
  assert.deepEqual(changed!.accounts.map(({ code }) => code), ['410']);
});

const pack = (over: Partial<YearEnd>) => ({ to: '2026-03-31', look: [], changedWhileReading: false, ...over }) as unknown as YearEnd;

test('a year is marked final only after it has ended', () => {
  assert.equal(unfit(pack({}), '2026-03-31')?.code, 'year_not_ended');
  assert.equal(unfit(pack({}), '2026-04-01'), undefined);
});

test('an account with no report line refuses, by its code', () => {
  const look: YearEnd['look'] = [{ key: 'netted', account: null }, { key: 'no_report_line', account: { code: '499', name: 'Odd' } }];
  assert.deepEqual(unfit(pack({ look }), '2026-04-01'), { code: 'no_report_line', message: 'give every account a report line first: 499', value: '499' });
});

test('books that changed while they were read are not kept', () => {
  assert.equal(unfit(pack({ changedWhileReading: true }), '2026-04-01')?.code, 'changed_while_reading');
});

test('a note over 200 characters or of two lines is refused before anything is read', async () => {
  for (const note of ['x'.repeat(201), 'one\ntwo', 'one\ttwo']) {
    const done = await markFinal(null as never, 'tenant', { id: '00000000-0000-0000-0000-000000000000', to: '2026-03-31', note }, {
      by: { user: 'user' },
      now: new Date(),
      pack: async () => assert.fail('read'),
    });
    assert.match(JSON.stringify(done), /"code":"note"/);
  }
});
