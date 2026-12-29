import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareProblem } from './reports/compare-texts.ts';
import { registrationProblem } from './tax/registration-texts.ts';
import { ApiError } from './api.ts';
import { booksNeed, booksNeedSentence, pointsToBusiness, pointsToChart, pointsToGateways, pointsToUnpaid } from './missing-role-texts.ts';
import { alikeWords, neverHadWords, reasonWords } from './sales/held-texts.ts';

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

test('held words that send the reader to the unpaid invoices get the link there', () => {
  for (const said of [neverHadWords, alikeWords(['INV-1'], 'INV-2'), reasonWords('PAID_BEFORE_OPENING')]) assert.ok(pointsToUnpaid(said), said);
  assert.ok(!pointsToUnpaid(reasonWords('LINES_TOTAL')));
  assert.ok(pointsToGateways(reasonWords('UNKNOWN_GATEWAY')));
});

test('a missing balance date leads to the page that records it', () => {
  assert.ok(!pointsToBusiness('The books have no balance date.'));
  assert.ok(pointsToBusiness(compareProblem({ code: 'no_balance_date' })));
  assert.ok(pointsToBusiness(registrationProblem(new ApiError(400, 'refused', '', [{ code: 'no_balance_date' }]))));
});
