import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lateChoices, leftOutWords, none, oldGroups, shared, withReason } from './late-reasons.ts';
import type { TaxLateItem } from '../../../../../libs/api/src/routes.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });

const item = (id: string, advice: TaxLateItem['advice'], ground: string): TaxLateItem => ({
  id, date: '2025-05-01', code: 'standard_purchase', net: money('10000'), tax: money('1500'), gross: money('11500'),
  bankLineId: null, description: 'HARBOUR HARDWARE', document: null, advice, ground, included: advice === 'include',
});

const groups = oldGroups({
  lateReasons: ['mistake', 'price_dispute'],
  late: [
    { period: { start: '2025-04-01', end: '2025-09-30', due: '2025-10-28' }, items: [item('a', 'reason_needed', 'over_two_years'), item('b', 'include', 'mistake'), item('c', 'include', 'small')] },
    { period: { start: '2025-10-01', end: '2026-03-31', due: '2026-05-07' }, items: [item('d', 'include', 'within_two_years')] },
  ],
}, 2);

test('only the items that need a reason are asked about, chosen or not', () => {
  assert.deepEqual(groups.map(({ end, ending, items }) => [end, ending, items.map(({ id }) => id)]), [['2025-09-30', '30 Sep 2025', ['a', 'b']]]);
  assert.match(groups[0]!.items[0]!.words, /HARBOUR HARDWARE: GST 15\.00$/);
});

test('one choice covers all of a period until the items differ, and none of these sends nothing', () => {
  const both = withReason({}, '2025-09-30', ['a', 'b'], 'mistake');
  assert.equal(shared(both, groups[0]!), 'mistake');
  const apart = withReason(both, '2025-09-30', ['b'], none);
  assert.equal(shared(apart, groups[0]!), undefined);
  assert.equal(shared({}, groups[0]!), undefined);
  assert.deepEqual(lateChoices(apart), [{ periodEnd: '2025-09-30', reasons: { a: 'mistake' } }]);
  assert.deepEqual(lateChoices(withReason({}, '2025-09-30', ['a'], none)), []);
});

test('what none of these leaves out is said with its GST', () => {
  assert.equal(leftOutWords(groups, {}, 2), '');
  assert.equal(
    leftOutWords(groups, withReason({}, '2025-09-30', ['a', 'b'], none), 2),
    'Left out of this return: 30.00 of GST from 2 items. Inland Revenue can tell you whether it can still be claimed.',
  );
});
