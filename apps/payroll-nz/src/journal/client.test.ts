import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Metadata, status } from '@grpc/grpc-js';
import { contract, journalPost, type Send } from './client.ts';
import type { Posting } from './posting.ts';
import { needsAPerson, reportLine } from './report.ts';

const posting: Posting = {
  id: 'b',
  pay_date: '2027-01-08',
  currency: 'NZD',
  replaces: 'a',
  lines: [{ role: 'ROLE_WAGES', amount: '100000' }],
};
const failed = (code: status, refusal?: string) => {
  const metadata = new Metadata();
  if (refusal) metadata.set('magntre-refusal', refusal);
  return Object.assign(new Error('failed'), { code, metadata });
};
const token = async (wanted: { target: string; tenant: string; methods: string[] }, fresh?: boolean) => {
  assert.deepEqual(wanted, { target: 'accounting', tenant: 't', methods: ['/magntre.payroll.v1.PayrollService/PostPayRun'] });
  return fresh ? 'new' : 'old';
};
const sendWith = (send: Send) => journalPost(send, token, 't')(posting);

test('the request and the answer are those of the contract', () => {
  const method = contract().service.PostPayRun as any;
  const received = method.requestDeserialize(method.requestSerialize(posting));
  assert.deepEqual([received.id, received.pay_date, received.replaces, received.lines[0].role, received.lines[0].amount], [
    'b',
    '2027-01-08',
    'a',
    'ROLE_WAGES',
    '100000',
  ]);
  const answered = method.responseDeserialize(method.responseSerialize({ state: 'POSTING_STATE_BOOKED' }));
  assert.equal(answered.state, 'POSTING_STATE_BOOKED');
});

test('a token the service no longer takes is asked for again, once', async () => {
  const used: string[] = [];
  const answer = await sendWith(async (request, authorization) => {
    assert.equal(request, posting);
    used.push(authorization);
    if (used.length === 1) throw failed(status.UNAUTHENTICATED);
    return { state: 'POSTING_STATE_SAVED' };
  });
  assert.deepEqual([answer.state, used], ['SAVED', ['Bearer old', 'Bearer new']]);
  let calls = 0;
  await assert.rejects(
    sendWith(() => {
      calls++;
      return Promise.reject(failed(status.UNAUTHENTICATED));
    }),
    /failed/,
  );
  assert.equal(calls, 2);
});

test('a refused request was not saved, and any other failure is thrown', async () => {
  assert.deepEqual(await sendWith(() => Promise.reject(failed(status.FAILED_PRECONDITION, 'NO_BOOKS'))), {
    state: 'NOT_SAVED',
    reason: 'NO_BOOKS',
  });
  assert.deepEqual(await sendWith(() => Promise.reject(failed(status.UNIMPLEMENTED))), {
    state: 'NOT_SAVED',
    reason: 'UNIMPLEMENTED',
  });
  await assert.rejects(sendWith(() => Promise.reject(failed(status.UNAVAILABLE))), /failed/);
  const notACorrection = journalPost(() => Promise.reject(failed(status.UNIMPLEMENTED)), token, 't');
  await assert.rejects(notACorrection({ ...posting, replaces: undefined }), /failed/);
  const noToken = () => Promise.reject(failed(status.FAILED_PRECONDITION, 'NOT_LINKED'));
  await assert.rejects(journalPost(() => Promise.reject(new Error('sent')), noToken, 't')(posting), /failed/);
});

test('a report names a booked date that is not the pay date, and no amount', () => {
  const sent = { run: 'b', payDate: '2027-01-08' };
  const moved = { ...sent, answer: { state: 'BOOKED', reason: '', bookedDate: '2027-02-01', reversalDate: '2027-02-01' } } as const;
  assert.equal(
    reportLine(moved),
    'run b paid 2027-01-08: BOOKED, booked on 2027-02-01, not on the pay date, what it replaces was reversed on 2027-02-01',
  );
  assert.equal(needsAPerson(moved), false);
  assert.equal(reportLine({ ...sent, answer: { state: 'BOOKED', reason: '', bookedDate: sent.payDate } }), 'run b paid 2027-01-08: BOOKED');
  const held = { ...sent, answer: { state: 'HELD', reason: 'UNMAPPED_ROLE' } } as const;
  assert.equal(reportLine(held), 'run b paid 2027-01-08: HELD UNMAPPED_ROLE');
  assert.equal(needsAPerson(held), true);
});

test('a person is needed unless a run is saved or booked, and a reason cannot drive the terminal', () => {
  const sent = (state: 'SAVED' | 'BOOKED' | 'HELD' | 'REFUSED' | 'NOT_SAVED', reason = '') => ({
    run: 'b',
    payDate: '2027-01-08',
    answer: { state, reason },
  });
  assert.deepEqual(
    (['SAVED', 'BOOKED', 'HELD', 'REFUSED', 'NOT_SAVED'] as const).map((state) => needsAPerson(sent(state))),
    [false, false, true, true, true],
  );
  assert.equal(reportLine(sent('REFUSED', '\u001b[2J')), 'run b paid 2027-01-08: REFUSED ?[2J');
});
