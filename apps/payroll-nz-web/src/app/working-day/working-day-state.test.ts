import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import type { Screen } from '../screen-state.ts';
import { WorkingDayStore, type WorkingDayView } from './working-day-state.ts';
import { hoursLabels, offered, said, suggestion } from './working-day.ts';

type Ready = Extract<Screen<WorkingDayView, object>, { kind: 'ready' }>;

const asked = { employmentId: 'e', date: '2027-03-26' };
const typed = { working: 'yes', hours: '7.5', overtime: '', average: true, reason: 'most Fridays' };
const held = { id: 'a', working: true, payHundredths: '750', overtimeHundredths: null, partDay: null, averagePay: false, reason: 'x', confirmedBy: 'Wiremu' };

async function opened(answer: object | null = null, refusal?: string, partWorked: object | null = null) {
  const sent: unknown[] = [];
  const api = new Api(async (path, init) => {
    if (init.method !== 'GET') {
      sent.push(JSON.parse(String(init.body)));
      if (refusal) return Response.json({ error: { code: 'refused', details: [{ code: refusal }] } }, { status: 400 });
      return Response.json({ id: 'b' }, { status: 201 });
    }
    if (path.startsWith('/api/leave')) return Response.json({ from: '', to: '', entries: [], mayApprove: [] });
    return Response.json({ proposal: { from: 'nothing' }, answer, working: null, partWorked });
  });
  const store = new WorkingDayStore(api);
  await store.open(asked);
  return { store, sent, ready: () => store.state() as Ready };
}

test('an answer is sent as stated, and a change names the one it replaces', async () => {
  const first = await opened();
  await first.store.save(typed);
  assert.deepEqual(first.sent, [{ ...asked, working: true, reason: 'most Fridays', payHundredths: '750', averagePay: true }]);
  const change = await opened(held);
  await change.store.save({ ...typed, working: 'no' });
  assert.deepEqual(change.sent, [{ ...asked, working: false, reason: 'most Fridays', replaces: 'a' }]);
});

test('overtime is sent with the hours, and not with average daily pay', async () => {
  const sent = await opened();
  await sent.store.save({ ...typed, average: false, overtime: '2' });
  assert.deepEqual(sent.sent, [{ ...asked, working: true, reason: 'most Fridays', payHundredths: '750', overtimeHundredths: '200' }]);
  const both = await opened();
  await both.store.save({ ...typed, overtime: '2' });
  assert.match(both.ready().problem, /Average daily pay/);
  assert.deepEqual(both.sent, []);
});

test('an answer without yes or no, a reason or readable hours is not sent', async () => {
  for (const [wrong, words] of [[{ working: '' }, /whether/], [{ reason: ' ' }, /why/], [{ hours: 'x' }, /such as/], [{ hours: '25' }, /such as/], [{ hours: '7.555' }, /such as/], [{ overtime: 'x', average: false }, /such as/], [{ overtime: '25', average: false }, /such as/]] as const) {
    const { store, sent, ready } = await opened();
    await store.save({ ...typed, ...wrong });
    assert.match(ready().problem, words);
    assert.deepEqual(sent, []);
  }
});

test('a part day is not sent until the rest of it has a way of being paid', async () => {
  const { store, sent, ready } = await opened(null, undefined, { sickDay: true });
  await store.save(typed);
  assert.match(ready().problem, /rest of the day/);
  assert.deepEqual(sent, []);
  await store.save({ ...typed, partDay: 'paid' });
  assert.equal((sent[0] as { partDay: string }).partDay, 'paid');
});

test('hours and average daily pay left out are not sent', async () => {
  const { store, sent } = await opened();
  await store.save({ ...typed, hours: ' ', average: false });
  assert.deepEqual(sent, [{ ...asked, working: true, reason: 'most Fridays' }]);
});

test('a refusal is said in words, its own or the one every page of days uses', async () => {
  for (const [code, words] of [
    ['already_answered', /has an answer already/],
    ['unknown_employment', /no such employment/],
    ['bad_hours', /0\.05 to 24/],
    ['bad_reason', /200 characters/],
    ['not_current', /changed since/],
  ] as const) {
    const { store, ready } = await opened(null, code);
    await store.save(typed);
    assert.match(ready().problem, words);
  }
});

test('the suggestion and the answer on record are put in words', () => {
  assert.match(suggestion({ from: 'history', working: true, worked: 8, weeks: 13 }), /8 of the last 13 .* would have been/);
  assert.match(suggestion({ from: 'terms', working: false }), /terms of employment, it would not/);
  assert.equal(said({ ...held, averagePay: true }), 'Would have been worked, 7.5 hours, paid at average daily pay');
  assert.equal(said({ ...held, payHundredths: null }), 'Would have been worked');
  assert.equal(said({ ...held, overtimeHundredths: '200' }), 'Would have been worked, 7.5 hours, 2 hours of overtime');
  assert.equal(said({ ...held, working: false }), 'Would not have been worked');
  assert.match(said({ ...held, partDay: 'paid' }), /part day: pay the rest without taking leave$/);
});

test('the choices for a part day offer a day of sick leave only when there is one to take', () => {
  assert.deepEqual(offered(false).map(({ choice }) => choice), ['paid', 'unpaid']);
  assert.doesNotMatch(offered(false)[1]!.note, /ask for sick leave/);
  assert.deepEqual(offered(true).map(({ choice }) => choice), ['sick-day', 'paid', 'unpaid']);
  assert.match(offered(true)[2]!.note, /may ask for sick leave/);
});

test('on a part day the hours asked for are those of the whole day', () => {
  const terms = { from: 'terms', working: true } as const;
  assert.match(hoursLabels(false, terms).hours, /not actually worked/);
  assert.match(hoursLabels(true, { from: 'nothing' }).hours, /whole day .* already worked$/);
  assert.match(hoursLabels(true, terms).hours, /May be left empty/);
  assert.match(hoursLabels(true, { from: 'terms', working: false }).hours, /already worked$/);
  assert.match(hoursLabels(true, terms).overtime, /whole day/);
});
