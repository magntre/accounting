import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeWithdrawal } from './withdraw.ts';

const newest = { state: 'filed', withdrawn: false, later: false, amended: false };

const why = (changed: Partial<typeof newest>) => judgeWithdrawal({ ...newest, ...changed })?.refused[0].code;

test('only the newest return recorded here, with no amendment, is withdrawn, and only once', () => {
  assert.equal(why({}), undefined);
  assert.equal(why({ withdrawn: true, later: true }), 'withdrawn');
  assert.equal(why({ state: 'external' }), 'filed_elsewhere');
  assert.equal(why({ state: 'requested' }), 'amended');
  assert.equal(why({ amended: true }), 'amended');
  assert.equal(why({ later: true }), 'later_return');
});
