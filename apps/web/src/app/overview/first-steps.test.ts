import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpeningEntry } from '../books/books-api.ts';
import { firstSteps, summaryLine } from './first-steps.ts';

const account = { code: '1000', name: 'Everyday account', type: 'asset' };
const fromSetup = { code: 'OPENING', name: 'Opening balances', type: 'equity' };
const opening = (state: OpeningEntry['state'], reversed = false) => ({ state, reversed }) as OpeningEntry;
const states = (entry: OpeningEntry | null) => firstSteps([account], entry).map((step) => step.state);

test('new books have both steps to do', () => {
  const steps = firstSteps([fromSetup], null);
  assert.deepEqual(steps.map((step) => step.state), ['To do', 'To do']);
  assert.equal(summaryLine(steps), 'First steps');
  assert.equal(firstSteps([account, account, fromSetup], null)[0]?.state, 'Done: 3 accounts');
});

test('opening balances are done only once booked and not reversed', () => {
  assert.deepEqual(states(opening('booked')), ['Done: 1 account', 'Done']);
  assert.deepEqual(states(opening('booked', true)), ['Done: 1 account', 'To do']);
  assert.deepEqual(states(opening('pending')), ['Done: 1 account', 'Not yet sent']);
  assert.deepEqual(states(opening('refused')), ['Done: 1 account', 'Refused by the books']);
  assert.equal(summaryLine(firstSteps([account], opening('pending'))), 'First steps');
});

test('when both steps are done the page says so', () => {
  assert.equal(summaryLine(firstSteps([account], opening('booked'))), 'Set-up is done.');
});
