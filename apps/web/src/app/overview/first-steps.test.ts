import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpeningEntry } from '../books/books-api.ts';
import { firstSteps, unfinished } from './first-steps.ts';

const account = { code: '1000', name: 'Everyday account', type: 'asset' };
const fromSetup = { code: 'OPENING', name: 'Opening balances', type: 'equity' };
const opening = (state: OpeningEntry['state'], reversed = false) => ({ state, reversed }) as OpeningEntry;
const registered = { registered: true, declined: false };
const states = (entry: OpeningEntry | null) => firstSteps([account], entry, 1, registered).map((step) => step.state);

test('new books have every step to do', () => {
  const steps = firstSteps([fromSetup], null, 0, { registered: false, declined: false });
  assert.deepEqual(steps.map((step) => step.state), ['To do', 'To do', 'To do', 'If it applies', 'To do']);
  assert.equal(firstSteps([account, account, fromSetup], null, 0, null)[0]?.state, 'Done: 2 accounts');
});

test('opening balances are done only once booked and not reversed', () => {
  assert.deepEqual(states(opening('booked')), ['Done: 1 account', 'Done: registered', 'Done', 'If it applies', 'Done: 1 account']);
  assert.deepEqual(states(opening('booked', true)), ['Done: 1 account', 'Done: registered', 'To do', 'If it applies', 'Done: 1 account']);
  assert.deepEqual(states(opening('pending')), ['Done: 1 account', 'Done: registered', 'Not yet sent', 'If it applies', 'Done: 1 account']);
  assert.deepEqual(states(opening('refused')), ['Done: 1 account', 'Done: registered', 'Refused by the books', 'If it applies', 'Done: 1 account']);
});

test('the steps stay until every one is done, and are not shown before they are read', () => {
  const left = (banks: number) => unfinished(firstSteps([account], opening('booked'), banks, registered));
  assert.deepEqual([left(0), left(1), unfinished(undefined)], [true, false, false]);
});

test('bank accounts that could not be read are not called to do or done', () => {
  const step = firstSteps([], null, null, null)[4]!;
  assert.deepEqual([step.state, step.done], ['Not read', false]);
});

test('GST is done once it is answered either way', () => {
  const gst = (answer: Parameters<typeof firstSteps>[3]) => {
    const step = firstSteps([], null, 0, answer)[1]!;
    return [step.state, step.done];
  };
  assert.deepEqual(gst({ registered: false, declined: true }), ['Done: not registered', true]);
  assert.deepEqual(gst({ registered: true, declined: false }), ['Done: registered', true]);
  assert.deepEqual(gst({ registered: false, declined: false }), ['To do', false]);
  assert.deepEqual(gst(null), ['Not read', false]);
});
