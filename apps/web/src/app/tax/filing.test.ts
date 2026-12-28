import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { FilingStore } from './filing-state.ts';
import { dayAfter, filingOf, filingProblem, problemWords, recordView, standingOf, recordViews } from './filing-view.ts';
import { boxNumbers, taxReturns } from './return-api.ts';
import { returnProblem } from './return-view.ts';
import type { TaxReturnRecord } from '../../../../../libs/api/src/routes.ts';

const period = { start: '2026-01-01', end: '2026-02-28', due: '2026-03-28' };
const filed: TaxReturnRecord = {
  id: 'r',
  period,
  version: 1,
  state: 'filed',
  changeOnly: false,
  requestedOn: null,
  decidedOn: null,
  boxes: Object.fromEntries(boxNumbers.map((box) => [box, { amount: box === '15' ? '147596' : '0', currency: 'NZD' }])),
  filedOn: '2026-03-05',
  reference: 'IR-1',
  note: null,
};
const filing = { previewId: 'p', filedOn: '2026-03-05', reference: 'IR-1' };

const answering = (...answers: Array<[number, unknown]>) => {
  const sent: string[] = [];
  const bodies: unknown[] = [];
  const api = new Api(async (path, init) => {
    const { method } = init;
    sent.push(`${method} ${path}`);
    if (typeof init.body === 'string') bodies.push(JSON.parse(init.body));
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  return { api, sent, bodies };
};

const refused = (code: string, status = 400) => [status, { error: { code: 'refused', requestId: 'q', details: [{ code }] } }] as [number, unknown];

test('a filing answers the records and the one just filed', async () => {
  const { api, sent, bodies } = answering([200, { returns: [filed], next: null }]);
  const store = new FilingStore(api, () => 'NZD');
  assert.equal(await store.file(period.end, filing), 'filed');
  assert.deepEqual(bodies, [filing]);
  assert.equal(store.filed()?.id, 'r');
  assert.equal(store.sending(), false);
  assert.deepEqual(sent, ['POST /api/tax/returns']);
});

test('a changed preview reads the records again and asks for a new preview', async () => {
  const { api, sent } = answering(refused('no_preview'), [200, { returns: [], next: period }]);
  const store = new FilingStore(api, () => 'NZD');
  assert.equal(await store.file(period.end, filing), 'stale');
  assert.match(store.problem()!.words, /has changed/);
  assert.equal(store.problem()!.end, period.end);
  assert.equal(sent.length, 2);
});

test('a period found recorded or blocked is read again', async () => {
  for (const code of ['filed', 'earlier_period']) {
    const { api, sent } = answering(refused(code), [200, { returns: [], next: period }]);
    assert.equal(await new FilingStore(api, () => 'NZD').file(period.end, filing), 'stale');
    assert.equal(sent.length, 2);
  }
});

test('a lost answer for a return that was recorded is confirmed from the list', async () => {
  const lost: [number, unknown] = [503, { error: { code: 'unavailable', requestId: 'req-1' } }];
  const found = answering(lost, [200, { returns: [filed], next: null }]);
  const store = new FilingStore(found.api, () => 'NZD');
  assert.equal(await store.file(period.end, filing), 'filed');
  assert.equal(store.problem(), undefined);
  for (const unlike of [{ state: 'external', boxes: null }, { filedOn: '2026-03-04' }, { reference: null }, { note: 'by someone else' }]) {
    const theirs = answering(lost, [200, { returns: [{ ...filed, ...unlike }], next: null }]);
    assert.equal(await new FilingStore(theirs.api, () => 'NZD').file(period.end, filing), 'refused');
  }
  const missing = answering(lost, lost);
  const other = new FilingStore(missing.api, () => 'NZD');
  assert.equal(await other.file(period.end, filing), 'refused');
  assert.match(other.problem()!.words, /only recorded once\. Reference: req-1$/);
});

test('a refusal keeps the form, and forgetting clears the words', async () => {
  const { api } = answering(refused('rounding'));
  const store = new FilingStore(api, () => 'NZD');
  assert.equal(await store.file(period.end, filing), 'refused');
  assert.match(store.problem()!.words, /Add a note/);
  store.forget();
  assert.equal(store.problem(), undefined);
});

test('a second press while sending does nothing', async () => {
  const { api, sent } = answering([200, { returns: [filed], next: null }]);
  const store = new FilingStore(api, () => 'NZD');
  const first = store.file(period.end, filing);
  assert.equal(await store.file(period.end, filing), 'refused');
  await first;
  assert.equal(sent.length, 1);
});

test('a slow first read does not undo a filing', async () => {
  let answerFirst = (_: Response) => {};
  const api = new Api((_, { method }) =>
    method === 'GET'
      ? new Promise<Response>((resolve) => (answerFirst = resolve))
      : Promise.resolve(new Response(JSON.stringify({ returns: [filed], next: null }))),
  );
  const store = new FilingStore(api, () => 'NZD');
  const reading = store.load();
  await store.file(period.end, filing);
  answerFirst(new Response(JSON.stringify({ returns: [], next: period })));
  await reading;
  const now = store.recorded();
  assert.equal(now.kind === 'ready' && now.returns.length, 1);
});

test('empty fields are not sent, and the others are trimmed', () => {
  assert.deepEqual(filingOf('p', '2026-03-05', '  ', ''), { previewId: 'p', filedOn: '2026-03-05' });
  assert.deepEqual(filingOf('p', '2026-03-05', ' IR-1 ', ' late '), { ...filing, note: 'late' });
});

test('each failure has words', () => {
  assert.match(filingProblem(new ApiError(0, 'unreachable', '')), /only recorded once/);
  assert.match(filingProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
  assert.match(filingProblem(new ApiError(400, 'refused', '', [{ code: 'no_role', value: 'tax_rounding' }])), /an account for GST rounding.*Chart of accounts/);
  assert.equal(filingProblem(new ApiError(400, 'bad_request', '')), 'The return was not recorded. Show the period again and look at it before you record it.');
  assert.equal(filingProblem(new ApiError(400, 'refused', '', [{ code: 'constructor' }])), 'The return was not recorded. Show the period again and look at it before you record it.');
  for (const code of ['no_preview', 'period_open', 'filed', 'earlier_period', 'incomplete', 'unsettled', 'rounding', 'filed_on', 'no_books', 'not-registered', 'not-built', 'unknown-tax-code', 'period', 'date', 'length']) {
    assert.notEqual(filingProblem(new ApiError(400, 'refused', '', [{ code }])), 'The return was not recorded. Show the period again and look at it before you record it.', code);
  }
  assert.match(returnProblem(new ApiError(400, 'refused', '', [{ code: 'filed' }])), /Recorded returns/);
});

test('records that are not of the promised shape are refused', async () => {
  const elsewhere = answering([200, { returns: [{ ...filed, state: 'external', boxes: null }], next: null }]);
  assert.equal((await taxReturns(elsewhere.api, 'NZD')).returns.length, 1);
  const dollars = { ...filed, boxes: { ...filed.boxes, '5': { amount: '1', currency: 'AUD' } } };
  for (const bad of [{ returns: [dollars], next: null }, { returns: [{ ...filed, boxes: null }], next: null }, { returns: [{ ...filed, state: 'draft' }], next: null }, { returns: [{ ...filed, filedOn: null }], next: null }, { returns: [{ ...filed, state: 'external' }], next: null }, ...[1475.96, '14.76'].map((amount) => ({ returns: [{ ...filed, boxes: { ...filed.boxes, '5': { amount, currency: 'NZD' } } }], next: null })), { returns: [] }]) {
    const { api } = answering([200, bad]);
    await assert.rejects(taxReturns(api, 'NZD'), ApiError);
  }
});

test('a list that cannot be read is said to be so, and one already read is kept but marked', async () => {
  const lost: [number, unknown] = [503, { error: { code: 'unavailable' } }];
  const { api } = answering(lost, [200, { returns: [filed], next: null }], lost);
  const store = new FilingStore(api, () => 'NZD');
  await store.load();
  assert.equal(store.recorded().kind, 'failed');
  await store.load();
  await store.load();
  assert.deepEqual(store.recorded(), { kind: 'ready', returns: [filed], next: null, stale: true });
});

test('only the earliest unrecorded period that has ended can be recorded', () => {
  assert.equal(standingOf(period, period.end, '2026-03-01').kind, 'due');
  assert.equal(standingOf(period, period.end, period.end).kind, 'open');
  assert.equal(standingOf(period, '2026-04-30', '2026-05-01').kind, 'earlier');
  assert.equal(standingOf(period, '2026-04-30', '2026-02-01').kind, 'open');
  assert.equal(standingOf(period, '2025-12-31', '2026-05-01').kind, 'none');
  assert.equal(standingOf(null, period.end, '2026-05-01').kind, 'none');
  assert.equal(dayAfter('2026-12-31'), '2027-01-01');
});

test('a list with versions of a period is read and each says where it stands', async () => {
  const version = { ...filed, version: 2, filedOn: null, requestedOn: '2026-04-01' };
  const versions: TaxReturnRecord[] = [
    { ...version, state: 'requested' },
    { ...version, state: 'accepted', decidedOn: '2026-04-09', changeOnly: true },
    { ...version, state: 'declined', decidedOn: '2026-04-09' },
  ];
  const { api } = answering([200, { returns: [filed, ...versions], next: null }]);
  assert.equal((await taxReturns(api, 'NZD')).returns.length, 4);
  assert.deepEqual(
    versions.map((record) => recordView(record, 2).state),
    ['Amendment requested 1 Apr 2026', 'Amendment accepted 9 Apr 2026', 'Amendment declined 9 Apr 2026'],
  );
});

test('a record shows its boxes, and one filed elsewhere has none', () => {
  const view = recordView(filed, 2);
  assert.equal(view.state, 'Filed 5 Mar 2026');
  assert.equal(view.boxes!.at(-1)!.amount, '1,475.96');
  const elsewhere = recordView({ ...filed, state: 'external', boxes: null, filedOn: null, reference: null }, 2);
  assert.equal(elsewhere.state, 'Filed elsewhere');
  assert.equal(elsewhere.boxes, null);
});

test('why a return was not recorded names its period once another is shown', () => {
  const problem = { end: '2026-02-28', words: 'Not recorded.' };
  assert.equal(problemWords(problem, '2026-02-28'), 'Not recorded.');
  assert.equal(problemWords(problem, '2026-04-30'), 'For the period ending 28 Feb 2026: Not recorded.');
});

test('a refusal for a changed lock asks for the preview again', async () => {
  for (const code of ['period_locked', 'book_on']) {
    const { api } = answering(refused(code), [200, { returns: [], next: period }]);
    assert.equal(await new FilingStore(api, () => 'NZD').file(period.end, { ...filing, bookOn: '2026-04-01' }), 'stale');
  }
});

test('the day the preview named is sent with the filing', () => {
  assert.deepEqual(filingOf('p', '2026-03-05', '', '', '2026-04-01'), { previewId: 'p', filedOn: '2026-03-05', bookOn: '2026-04-01' });
});

test('an amended period says which return is the amendment, what it changes and which one it replaces', () => {
  const record = (version: number, state: 'filed' | 'accepted' | 'declined' | 'requested', toPay: string) => ({
    id: String(version), period: { start: '2026-11-01', end: '2026-11-30' }, version, state, boxes: Object.fromEntries(['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'].map((box) => [box, { amount: box === '15' ? toPay : '0', currency: 'NZD' }])),
    changeOnly: false, filedOn: '2026-12-05', requestedOn: '2026-12-09', decidedOn: '2026-12-10', reference: null, note: null,
  });
  const states = (...records: ReturnType<typeof record>[]) => recordViews(records, 2).map(({ state }) => state);
  assert.deepEqual(states(record(2, 'accepted', '149100'), record(1, 'filed', '17543')), [
    'Amendment accepted 10 Dec 2026: 1,315.57 more to pay than before',
    'Filed 5 Dec 2026, superseded by an amendment',
  ]);
  assert.deepEqual(states(record(2, 'requested', '10000'), record(1, 'filed', '17543')), ['Amendment requested 9 Dec 2026: 75.43 less to pay than before', 'Filed 5 Dec 2026']);
  assert.deepEqual(states(record(2, 'declined', '10000'), record(1, 'filed', '17543')), ['Amendment declined 10 Dec 2026', 'Filed 5 Dec 2026']);
});
