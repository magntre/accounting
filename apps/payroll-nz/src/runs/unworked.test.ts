import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Employed, RunFacts } from './assemble.ts';
import { unworkedIn } from './unworked.ts';

const span = (from: string, to: string) => ({ from: parseDate(from), to: parseDate(to) });

const week = span('2027-03-01', '2027-03-07');

const worked = (date: string, ordinarySeconds = 28_800n) => ({ id: date, date, ordinarySeconds, overtimeSeconds: 0n, approved: true });

function found(over: Record<string, unknown> = {}) {
  const employed = {
    id: 'e',
    starts: '2026-01-05',
    ends: null,
    terms: [{ dated: '2026-01-05', workPattern: 'mon=8 tue=8 wed=0' }],
    hours: [worked('2027-03-01')],
    leave: [],
    answers: new Map(),
    ...over,
  } as unknown as Employed;
  return unworkedIn({ today: '2027-03-09', switchesOn: undefined, employments: [employed] } as unknown as RunFacts, week, ['e']);
}

test('a day the terms have them working, with neither hours nor leave, is named', () => {
  assert.deepEqual(found(), [{ employmentId: 'e', none: false, days: ['2027-03-02'], leave: [] }]);
  assert.deepEqual(found({ hours: [worked('2027-03-01'), worked('2027-03-02', 0n)] }), [{ employmentId: 'e', none: false, days: ['2027-03-02'], leave: [] }]);
});

test('hours, leave, an answer that the day was not worked and the end of the job each account for a day, and no day before its start is named', () => {
  assert.deepEqual(found({ hours: [worked('2027-03-01'), worked('2027-03-02')] }), []);
  const sick = (seconds: bigint | null) => [{ date: '2027-03-02', kind: 'sick', seconds, approved: true }] as unknown as Employed['leave'];
  assert.deepEqual(found({ leave: sick(28_800n) }), []);
  assert.deepEqual(found({ leave: sick(null) }), []);
  assert.deepEqual(found({ leave: sick(0n) }), [{ employmentId: 'e', none: false, days: ['2027-03-02'], leave: [] }]);
  assert.deepEqual(found({ answers: new Map([['2027-03-02', { working: false }]]) as unknown as Employed['answers'] }), []);
  assert.deepEqual(found({ hours: [], leave: sick(28_800n) }), [{ employmentId: 'e', none: false, days: ['2027-03-01'], leave: [] }]);
  assert.deepEqual(found({ hours: [], leave: [...sick(28_800n), { date: '2027-03-01', seconds: null }] as unknown as Employed['leave'] }), []);
  assert.deepEqual(found({ hours: [], answers: new Map([['2027-03-02', { working: false }]]) as unknown as Employed['answers'] }), [{ employmentId: 'e', none: true, days: ['2027-03-01'], leave: [] }]);
  assert.deepEqual(found({ ends: '2027-03-01' }), []);
  assert.deepEqual(found({ starts: '2027-03-02', hours: [] }), [{ employmentId: 'e', none: true, days: ['2027-03-02'], leave: [] }]);
});

test('a person with no hours at all is named where their terms set no days, with any leave in the period', () => {
  const unfixed = { terms: [{ dated: '2026-01-05', workPattern: 'not-specified' }] as unknown as Employed['terms'] };
  assert.deepEqual(found({ ...unfixed, hours: [] }), [{ employmentId: 'e', none: true, days: [], leave: [] }]);
  assert.deepEqual(found(unfixed), []);
  const annual = [{ date: '2027-03-03', seconds: null }, { date: '2027-03-02', seconds: 28_800n }, { date: '2027-02-26', seconds: 28_800n }] as unknown as Employed['leave'];
  assert.deepEqual(found({ ...unfixed, hours: [], leave: annual }), [{ employmentId: 'e', none: true, days: [], leave: ['2027-03-02', '2027-03-03'] }]);
  assert.deepEqual(found({ hours: [worked('2027-02-22')] }), [{ employmentId: 'e', none: true, days: ['2027-03-01', '2027-03-02'], leave: [] }]);
});

test('a public holiday is left to the run to pay', () => {
  const easter = span('2027-03-29', '2027-04-04');
  const employed = { id: 'e', starts: '2026-01-05', ends: null, terms: [{ dated: '2026-01-05', workPattern: 'mon=8 tue=8' }], hours: [], leave: [], answers: new Map() };
  const facts = { today: '2027-04-06', switchesOn: undefined, employments: [employed] } as unknown as RunFacts;
  assert.deepEqual(unworkedIn(facts, easter, ['e']), [{ employmentId: 'e', none: true, days: ['2027-03-30'], leave: [] }]);
  assert.deepEqual(unworkedIn(facts, easter, []), []);
});
