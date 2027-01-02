import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refused } from '../../../../libs/signin/src/refused.ts';
import { answersAsked, calculationAsked, markAsked, payRunRoutes, worked } from './pay-runs.ts';

const asked = { frequency: 'fortnightly', from: '2027-03-01', payDate: '2027-03-17' };

test('a run is asked for by its cycle and first day, and the last day follows', () => {
  assert.deepEqual(calculationAsked(asked), { ...asked, to: '2027-03-14' });
  assert.equal(calculationAsked({ ...asked, frequency: 'monthly' }).to, '2027-03-31');
  assert.equal(calculationAsked({ ...asked, to: '2027-03-30' }).to, '2027-03-14');
  const replaces = '11111111-1111-4111-8111-111111111111';
  assert.equal(calculationAsked({ ...asked, replaces }).replaces, replaces);
  for (const wrong of [{ frequency: 'daily' }, { frequency: 'constructor' }, { from: 'March' }, { replaces: 'r' }]) {
    assert.throws(() => calculationAsked({ ...asked, ...wrong }), { code: 'bad_request' });
  }
});

test('people to leave out are named by their employment, each with a short note or none', () => {
  const employment = '11111111-1111-4111-8111-111111111111';
  const left = (note?: unknown) => calculationAsked({ ...asked, leaveOut: [{ employment, note }] }).leaveOut;
  const so = (paidElsewhere: unknown) => calculationAsked({ ...asked, leaveOut: [{ employment, paidElsewhere }] }).leaveOut;
  assert.deepEqual(so(true), [{ employmentId: employment, note: null, paidElsewhere: true }]);
  assert.throws(() => so('yes'), { code: 'bad_request' });
  assert.deepEqual([left(), left('  '), left(' away ')].map((all) => all![0]!.note), [null, null, 'away']);
  for (const wrong of ['all', [{ employment: 'kiri' }], [{ employment, note: 7 }], [{ employment, note: 'x'.repeat(201) }]]) {
    assert.throws(() => calculationAsked({ ...asked, leaveOut: wrong }), { code: 'bad_request' });
  }
});

test('an approval says what happened to each pay too high, in the words the database takes', () => {
  const employment = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(answersAsked(undefined), []);
  assert.deepEqual(answersAsked([{ employment, answer: 'agreed' }]), [{ employmentId: employment, answer: 'agreed' }]);
  for (const wrong of ['agreed', [{ employment, answer: 'forgiven' }], [{ employment: 'kiri', answer: 'agreed' }], [{ employment }]]) {
    assert.throws(() => answersAsked(wrong), { code: 'bad_request' });
  }
});

test('a mark names the run, what happened and the day, or no day to take it back', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(markAsked({ id, kind: 'paid', on: '2027-03-10' }), { runId: id, kind: 'paid', on: '2027-03-10' });
  assert.deepEqual(markAsked({ id, kind: 'filed', on: null }), { runId: id, kind: 'filed', on: null });
  for (const wrong of [{ id: 'r' }, { kind: 'sent' }, { kind: 'constructor' }, { on: 'today' }, { on: undefined }]) {
    assert.throws(() => markAsked({ id, kind: 'paid', on: null, ...wrong }), { code: 'bad_request' });
  }
});

test('why a run is not worked out is told, and another refusal by its code alone', () => {
  assert.throws(() => worked(refused('not_worked_out', 'E1 as Cook: has overtime')), {
    code: 'refused',
    details: [{ code: 'not_worked_out', value: 'E1 as Cook: has overtime' }],
  });
  for (const code of ['cannot_pay', 'cannot_correct']) {
    assert.throws(() => worked(refused(code, 'a E1 as Cook: has no terms')), { code: 'refused', details: [{ code, value: 'a E1 as Cook: has no terms' }] });
  }
  assert.throws(() => worked(refused('already_paid', 'a run already pays some')), { details: [{ code: 'already_paid' }] });
  assert.throws(() => worked(refused('not_allowed', 'no')), { code: 'forbidden' });
});

test('nothing is thrown away without the id of a run', async () => {
  const discard = payRunRoutes({} as never)['POST /api/pay-runs/discards']!;
  await assert.rejects(async () => discard.act({ body: {} } as never, {} as never, {} as never), { code: 'bad_request' });
});

test('every pay run route names a permission to do with pay', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(payRunRoutes({} as never)).map(([route, { needs }]) => [route, needs])), {
    'GET /api/pay-runs': 'pay.read',
    'GET /api/pay-run': 'pay.read',
    'POST /api/pay-runs': 'pay.run',
    'POST /api/pay-runs/approvals': 'pay.approve',
    'POST /api/pay-runs/marks': 'pay.run',
    'GET /api/pay-runs/paid-elsewhere': 'pay.run',
    'POST /api/pay-runs/paid-elsewhere': 'pay.run',
    'POST /api/pay-runs/discards': 'pay.run',
  });
});
