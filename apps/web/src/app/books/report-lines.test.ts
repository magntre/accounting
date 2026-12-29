import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { offered, ReportLinesStore } from './report-lines-state.ts';
import { emptyLabel, lineProblem, offerLabel, saveLabel, withoutWords } from './report-lines-texts.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const lines = [
  { key: 'other_expenses', name: 'Other expenses', type: 'expense', box: '24' },
  { key: 'insurance', name: 'Insurance', type: 'expense', box: '14' },
  { key: 'bank', name: 'Cash and deposits', type: 'asset', box: '31' },
];

const account = (code: string, more: object = {}) => ({ code, name: code, type: 'expense', line: 'other_expenses', chosen: false, general: false, given: false, suggested: null, fromName: false, ...more });

function books(refuse: Record<string, number> = {}, unread = false, unanswered = '') {
  const accounts = [account('100', { type: 'asset', line: 'bank', given: true }), account('400', { chosen: true }), account('500'), account('600')];
  const sent: unknown[] = [];
  const api = new Api(async (_path, init) => {
    if (init?.method !== 'POST') return unread && sent.length ? new Response('', { status: 503 }) : json({ lines, accounts });
    const { code, line } = JSON.parse(String(init.body)) as { code: string; line: string | null };
    sent.push([code, line]);
    if (refuse[code]) return new Response('', { status: refuse[code] });
    Object.assign(accounts.find((each) => each.code === code)!, { line: line ?? 'other_expenses', chosen: line !== null });
    return code === unanswered ? new Response('', { status: 504 }) : json({ changed: true });
  });
  return { accounts, sent, store: new ReportLinesStore(api) };
}

const codes = (store: ReportLinesStore) => {
  const now = store.shown();
  return now.kind === 'ready' ? now.accounts.map(({ code }) => code) : [];
};

test('accounts without a line are listed first and stay where they were once saved', async () => {
  const { store, sent } = books();
  await store.load();
  assert.deepEqual(codes(store), ['500', '600', '100', '400']);
  store.pick('500', 'insurance');
  store.pick('600', 'other_expenses');
  store.pick('400', '');
  store.pick('100', 'bank');
  store.pick('100', '');
  await store.save();
  assert.deepEqual(sent, [['500', 'insurance'], ['600', 'other_expenses'], ['400', null]]);
  assert.deepEqual(store.saving(), { kind: 'saved', count: 3 });
  assert.equal(store.picks().size, 0);
  assert.deepEqual(codes(store), ['500', '600', '100', '400']);
});

test('what was not saved stays picked, and what was saved does not', async () => {
  const { store, sent } = books({ '600': 422 });
  await store.load();
  store.pick('500', 'insurance');
  store.pick('600', 'insurance');
  store.pick('400', '');
  await store.save();
  assert.deepEqual(sent, [['500', 'insurance'], ['600', 'insurance']]);
  assert.deepEqual([...store.picks().keys()], ['600', '400']);
  const step = store.saving();
  assert.equal(step.kind === 'failed' && step.code, '600');
});

test('when the accounts cannot be read again, only what was not sent stays picked', async () => {
  const { store } = books({ '600': 504 }, true);
  await store.load();
  store.pick('500', 'insurance');
  store.pick('600', 'insurance');
  await store.save();
  assert.deepEqual([...store.picks().keys()], ['600']);
  assert.equal(store.saving().kind, 'failed');
});

test('a save whose answer was lost counts as saved when the books show it', async () => {
  const { store } = books({}, false, '600');
  await store.load();
  store.pick('600', 'insurance');
  await store.save();
  assert.equal(store.picks().size, 0);
  assert.deepEqual(store.saving(), { kind: 'saved', count: 1 });
});

test('an account without a line is offered the suggestion, or else the line it is counted in', () => {
  assert.deepEqual(offered(account('500', { suggested: 'insurance' })), { verb: 'Use', line: 'insurance' });
  assert.deepEqual(offered(account('600')), { verb: 'Keep', line: 'other_expenses' });
  assert.equal(offered(account('400', { chosen: true })), null);
  assert.equal(offered(account('100', { given: true })), null);
});

test('the lines are said in words', () => {
  assert.deepEqual([0, 1, 2].map(saveLabel), ['Save', 'Save 1 line', 'Save 2 lines']);
  assert.equal(emptyLabel(account('500'), lines), 'Not chosen');
  assert.equal(emptyLabel(account('100', { line: 'bank', given: true }), lines), 'By its use: Cash and deposits, box 31');
  assert.equal(emptyLabel(account('400', { chosen: true }), lines), 'Take the choice off');
  assert.equal(withoutWords(1), '1 account has no line chosen. It is listed first.');
  assert.match(lineProblem('500', new ApiError(504, 'bad_answer', '')), /could not tell/);
  assert.match(lineProblem('500', new ApiError(403, 'forbidden', '')), /not allowed/);
  assert.match(lineProblem('500', new ApiError(422, 'refused', '')), /account 500 was not saved/);
});

test('a line that only came from the name is waited on until it is kept', async () => {
  const fromName = account('700', { chosen: true, fromName: true });
  assert.deepEqual(offered(fromName), { verb: 'Keep it', line: 'other_expenses' });
  assert.equal(offerLabel(fromName, offered(fromName)!, lines), 'Keep it');
  assert.equal(offerLabel(account('600'), offered(account('600'))!, lines), 'Keep Other expenses, box 24');
  const { store, accounts, sent } = books();
  accounts.push(fromName);
  await store.load();
  const shown = store.shown();
  assert.equal(shown.kind === 'ready' && shown.accounts.findIndex(({ code }) => code === '700') < shown.accounts.findIndex(({ code }) => code === '400'), true);
  store.pick('700', 'other_expenses');
  assert.equal(store.picks().get('700'), 'other_expenses');
  await store.save();
  assert.deepEqual(sent, [['700', 'other_expenses']]);
});
