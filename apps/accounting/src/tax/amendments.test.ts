import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import { claimable, judgeDecision, judgeRequest, type Version } from './amendments.ts';
import type { StoredDue } from './returns.ts';
import type { Registration } from './settings.ts';

const code = (refusal: ReturnType<typeof judgeRequest>) => refusal?.refused[0].code;

test('a change is asked for after the period, one request at a time, with everything booked', () => {
  const asking = { end: '2025-03-31', today: '2025-05-01', requestedOn: '2025-04-20', open: false, waiting: 0 };
  assert.equal(judgeRequest(asking), undefined);
  assert.equal(code(judgeRequest({ ...asking, open: true })), 'requested');
  assert.equal(code(judgeRequest({ ...asking, requestedOn: '2025-03-31' })), 'requested_on');
  assert.equal(code(judgeRequest({ ...asking, requestedOn: '2025-05-02' })), 'requested_on');
  assert.equal(code(judgeRequest({ ...asking, waiting: 1 })), 'unsettled');
});

test('an outcome is recorded once, for a request, from the day it was sent to today', () => {
  const version: Version = {
    registrationId: 'b', start: '2024-10-01', end: '2025-03-31', version: 2,
    state: 'requested', requestedOn: '2025-04-20', outcome: null,
  };
  assert.equal(judgeDecision(version, '2025-04-20', '2025-05-01'), undefined);
  assert.equal(code(judgeDecision({ ...version, state: 'filed' }, '2025-04-20', '2025-05-01')), 'not_requested');
  assert.equal(code(judgeDecision({ ...version, outcome: 'declined' }, '2025-04-20', '2025-05-01')), 'decided');
  assert.equal(code(judgeDecision(version, '2025-04-19', '2025-05-01')), 'decided_on');
  assert.equal(code(judgeDecision(version, '2025-05-02', '2025-05-01')), 'decided_on');
});

test('a purchase is claimed once its supply information is held, or when it has no tax', () => {
  const found: Registration = {
    country: newZealand,
    balances: [{ startsOn: '1900-01-01', balanceMonth: 3 }],
    history: [{
      startsOn: '2024-04-01', registered: true, basis: 'payments', filingMonths: 6,
      cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line',
    }],
  };
  const due = (posting: string, code: string, tax: bigint, supplyInfo: string) =>
    ({ posting, code, tax, supplyInfo }) as unknown as StoredDue;
  const taken = claimable(found, '2025-03-31', [
    due('sale', 'standard_sale', 1500n, 'not_held'),
    due('held', 'standard_purchase', 1500n, 'held'),
    due('unheld', 'standard_purchase', 1500n, 'not_held'),
    due('untaxed', 'standard_purchase', 0n, 'not_held'),
  ]);
  assert.ok(Array.isArray(taken));
  assert.deepEqual(taken.map(({ posting }) => posting), ['sale', 'held', 'untaxed']);
});
