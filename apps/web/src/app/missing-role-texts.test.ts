import assert from 'node:assert/strict';
import { test } from 'node:test';
import { booksNeed, booksNeedSentence, pointsToChart } from './missing-role-texts.ts';

test('the missing accounts are named in words, with where to choose them', () => {
  assert.equal(booksNeed('tax'), 'the books need an account for GST. Choose it in Settings, Chart of accounts');
  assert.equal(
    booksNeedSentence('fx_clearing fx_result'),
    'The books need an account for money moving between currencies and an account for exchange gains and losses. Choose them in Settings, Chart of accounts.',
  );
  assert.equal(booksNeed(undefined), 'the books need an account. Choose it in Settings, Chart of accounts');
});

test('only a message that names the chart gets the link to it', () => {
  assert.ok(pointsToChart(['Part 1: ' + booksNeed('tax')]));
  assert.ok(pointsToChart(booksNeedSentence('tax')));
  assert.ok(!pointsToChart(['No account has this code.', null]));
  assert.ok(!pointsToChart(undefined));
});
