import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpeningEntry } from '../books/books-api.ts';
import { firstSteps, summaryLine } from './first-steps.ts';

const account = { code: '1000', name: 'Everyday account', type: 'asset' };
const fromSetup = { code: 'OPENING', name: 'Opening balances', type: 'equity' };
const opening = (state: OpeningEntry['state'], reversed = false) => ({ state, reversed }) as OpeningEntry;
const states = (entry: OpeningEntry | null) => firstSteps([account], entry, 1).map((step) => step.state);

test('new books have every step to do', () => {
  const steps = firstSteps([fromSetup], null, 0);
  assert.deepEqual(steps.map((step) => step.state), ['To do', 'To do', 'To do']);
  assert.equal(summaryLine(steps), 'First steps');
  assert.equal(firstSteps([account, account, fromSetup], null, 0)[0]?.state, 'Done: 3 accounts');
});

test('opening balances are done only once booked and not reversed', () => {
  assert.deepEqual(states(opening('booked')), ['Done: 1 account', 'Done', 'Done: 1 account']);
  assert.deepEqual(states(opening('booked', true)), ['Done: 1 account', 'To do', 'Done: 1 account']);
  assert.deepEqual(states(opening('pending')), ['Done: 1 account', 'Not yet sent', 'Done: 1 account']);
  assert.deepEqual(states(opening('refused')), ['Done: 1 account', 'Refused by the books', 'Done: 1 account']);
  assert.equal(summaryLine(firstSteps([account], opening('pending'), 1)), 'First steps');
});

test('when every step is done the page says so', () => {
  assert.equal(summaryLine(firstSteps([account], opening('booked'), 1)), 'Set-up is done.');
  assert.equal(summaryLine(firstSteps([account], opening('booked'), 0)), 'First steps');
});

test('bank accounts that could not be read are not called to do or done', () => {
  const step = firstSteps([], null, null)[2]!;
  assert.deepEqual([step.state, step.done], ['Not read', false]);
});
