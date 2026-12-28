import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stillToBook } from './report.ts';
import { againSince, dueRuns, inTurn, refusedRuns, type Run } from './plan.ts';
import type { Answer, Posting } from './posting.ts';

const posting = (id: string, replaces?: string): Posting => ({
  id,
  pay_date: '2027-01-08',
  currency: 'NZD',
  lines: [{ role: 'ROLE_WAGES', amount: '1' }],
  ...(replaces && { replaces }),
});
const answer = (state: Answer['state']): Answer => ({ state, reason: '' });
const sent = (id: string, state: Answer['state'], replaces?: string): Run => ({
  id,
  approved: true,
  posting: posting(id),
  answer: answer(state),
  ...(replaces && { replaces }),
});
const approved = (id: string, replaces?: string): Run => ({ id, approved: true, ...(replaces && { replaces }) });

test('only an approved run is sent, and a sent one until it is booked or refused', () => {
  assert.deepEqual(dueRuns([{ id: 'a', approved: false }, approved('b')]), [{ run: 'b' }]);
  for (const state of ['SAVED', 'HELD', 'NOT_SAVED'] as const) {
    assert.deepEqual(dueRuns([sent('a', state)]), [{ run: 'a', posting: posting('a') }]);
  }
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), sent('b', 'REFUSED')]), []);
  assert.deepEqual(dueRuns([{ ...sent('a', 'NOT_SAVED'), answer: { state: 'NOT_SAVED', reason: 'BEFORE_OPENING' } }]), []);
});

test('a run with nothing to book is sent only to replace what stands', () => {
  const nothing: Run = { ...approved('b', 'a'), nothingToBook: true };
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), nothing]), [{ run: 'b', replaces: 'a' }]);
  assert.deepEqual(dueRuns([sent('a', 'REFUSED'), nothing]), []);
  assert.deepEqual(dueRuns([approved('a'), nothing]), [{ run: 'a' }]);
});

test('a correction names the nearest earlier posting that still stands', () => {
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), approved('b', 'a')]), [{ run: 'b', replaces: 'a' }]);
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), sent('b', 'REFUSED', 'a'), approved('c', 'b')]), [{ run: 'c', replaces: 'a' }]);
  assert.deepEqual(dueRuns([sent('a', 'REFUSED'), approved('b', 'a')]), [{ run: 'b' }]);
  const reversal: Run = { ...sent('b', 'BOOKED', 'a'), posting: { ...posting('b'), lines: [] } };
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), reversal, approved('c', 'b')]), [{ run: 'c' }]);
  for (const state of ['SAVED', 'HELD'] as const) {
    assert.deepEqual(dueRuns([sent('a', state), approved('b', 'a')]), [
      { run: 'a', posting: posting('a') },
      { run: 'b', replaces: 'a' },
    ]);
  }
  assert.deepEqual(dueRuns([approved('b', 'a'), approved('a')]), [{ run: 'a' }, { run: 'b' }], 'the corrected run goes first');
  assert.deepEqual(dueRuns([approved('a'), sent('b', 'BOOKED', 'a')]), [], 'skipped by an earlier version, and stays so');
  assert.deepEqual(dueRuns([sent('a', 'BOOKED'), { id: 'b', approved: false, replaces: 'a' }, approved('c', 'b')]), [
    { run: 'c', replaces: 'a' },
  ]);
});

test('a correction waits for an earlier posting that has no answer, which goes first', () => {
  const unanswered: Run = { id: 'a', approved: true, posting: posting('a') };
  assert.deepEqual(dueRuns([approved('b', 'a'), unanswered]), [{ run: 'a', posting: posting('a') }]);
});

test('a run that accounting never saved is dropped once a correction of it is approved', () => {
  assert.deepEqual(dueRuns([sent('a', 'NOT_SAVED'), approved('b', 'a')]), [{ run: 'b' }]);
});

test('a correction waits while the run it corrects has its id in use', () => {
  const clash: Run = { ...sent('a', 'NOT_SAVED'), answer: { state: 'NOT_SAVED', reason: 'ID_IN_USE' } };
  assert.deepEqual(dueRuns([clash, approved('b', 'a')]), [{ run: 'a', posting: posting('a') }]);
});

test('a refused run is reported until a correction of it is approved', () => {
  assert.deepEqual(refusedRuns([sent('a', 'REFUSED'), sent('b', 'BOOKED')]), [
    { run: 'a', payDate: '2027-01-08', answer: answer('REFUSED') },
  ]);
  assert.deepEqual(refusedRuns([sent('a', 'REFUSED'), approved('b', 'a')]), []);
});

const booked = (id: string, answeredOn: string, replaces?: string): Run => ({
  ...sent(id, 'BOOKED'),
  posting: posting(id, replaces),
  ...(replaces && { replaces }),
  answeredOn,
});
const again = (runs: Run[], since: string) => againSince(runs, since).map((one) => [one.posting.id, one.booked]);

test('runs booked since a day are sent again, a replaced one before its correction', () => {
  const runs = [
    booked('c', '2027-01-12', 'b'),
    booked('b', '2027-01-11'),
    booked('early', '2027-01-09'),
    { ...sent('held', 'HELD'), answeredOn: '2027-01-12' },
    { ...sent('refused', 'REFUSED'), answeredOn: '2027-01-12' },
    approved('unsent'),
  ];
  assert.deepEqual(again(runs, '2027-01-10'), [['b', true], ['c', true]]);
  assert.deepEqual(again(runs, '2027-01-13'), []);
});

test('a run corrected before it was booked goes with its correction, one booked before the day does not', () => {
  const held = { ...sent('held', 'HELD'), answeredOn: '2027-01-08' };
  assert.deepEqual(again([booked('fix', '2027-01-11', 'held'), held], '2027-01-10'), [['held', false], ['fix', true]]);
  assert.deepEqual(again([booked('fix', '2027-01-11', 'old'), booked('old', '2027-01-08')], '2027-01-10'), [['fix', true]]);
});

test('a correction is not sent again before the booked run it replaces answers booked', async () => {
  const chain = [posting('a'), posting('b', 'a'), posting('c', 'b'), posting('other')];
  const sentAgain = async (unbooked: string[], neverBooked: string[] = [], state: Answer['state'] = 'SAVED') => {
    const posted: string[] = [];
    const told: string[] = [];
    await inTurn(
      chain.map((one) => ({ run: one.id, posting: one, booked: !neverBooked.includes(one.id) })),
      async ({ id }) => {
        posted.push(id);
        return answer(unbooked.includes(id) ? state : 'BOOKED');
      },
      ({ posting: { id } }, { state }) => told.push(`${id} ${state}`),
    );
    return { posted, told };
  };
  assert.deepEqual(await sentAgain(['a']), {
    posted: ['a', 'other'],
    told: ['a SAVED', 'b NOT_SAVED', 'c NOT_SAVED', 'other BOOKED'],
  });
  assert.deepEqual((await sentAgain([])).posted, ['a', 'b', 'c', 'other']);
  assert.deepEqual((await sentAgain(['a'], [], 'REFUSED')).posted, ['a', 'other']);
  assert.deepEqual((await sentAgain(['a'], ['a'])).posted, ['a', 'b', 'c', 'other']);
  assert.deepEqual((await sentAgain(['a'], ['b'])).posted, ['a', 'other'], 'what follows a held one is held too');
});

test('books are not restored while a run that was booked answers anything but booked', () => {
  const one = (booked: boolean, state: Answer['state']) => ({ run: 'a', payDate: '2027-01-13', booked, answer: answer(state) });
  assert.equal(stillToBook([one(true, 'BOOKED'), one(false, 'REFUSED')]), false);
  for (const state of ['SAVED', 'HELD', 'REFUSED', 'NOT_SAVED'] as const) {
    assert.equal(stillToBook([one(true, 'BOOKED'), one(true, state)]), true, state);
  }
});
