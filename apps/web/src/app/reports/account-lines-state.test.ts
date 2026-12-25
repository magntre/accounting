import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { AccountLinesStore } from './account-lines-state.ts';
import { reportProblem } from './report-texts.ts';
import { accountLinesExport } from './reports-api.ts';

const asked = { code: '1000', from: '2025-04-01', to: '2026-03-31' };
const line = { date: '2026-03-02', entryId: 'e1', key: 'k', kind: null, description: null, bankLineId: null, documents: [], decimals: 2, debit: { amount: '100', currency: 'NZD' }, credit: null };
const body = { account: { code: '1000', name: 'Everyday account', type: 'asset' }, from: asked.from, to: asked.to, balanceBefore: [{ currency: 'NZD', decimals: 2, debit: { amount: '500', currency: 'NZD' }, credit: null }], balanceAtEnd: [], changedWhileReading: false, lines: [line], next: 'a b', final: false, lockedThrough: '', unsettled: { count: 0, postings: [] } };

function store(answer: (path: string) => Response) {
  return new AccountLinesStore(new Api(async (path) => answer(path)));
}

test('more lines are added under those shown, and a failure keeps them', async () => {
  const paths: string[] = [];
  let fail = true;
  const unsettled = { count: 1, postings: [] };
  const shown = store((path) => {
    paths.push(path);
    if (!path.includes('page=')) return Response.json({ ...body, unsettled });
    if (fail) return Response.json({}, { status: 503 });
    return Response.json({ ...body, balanceBefore: null, balanceAtEnd: null, lines: [{ ...line, entryId: 'e2' }], next: null });
  });
  await shown.load(asked);
  await shown.more();
  let now = shown.state();
  assert.equal(now.kind === 'ready' && now.page.lines.length, 1);
  assert.ok(now.kind === 'ready' && typeof now.more === 'object');
  fail = false;
  await shown.more();
  now = shown.state();
  assert.deepEqual(now.kind === 'ready' && now.page.lines.map(({ entryId }) => entryId), ['e1', 'e2']);
  assert.equal(now.kind === 'ready' && now.page.next, null);
  assert.deepEqual(now.kind === 'ready' && now.page.unsettled, unsettled);
  assert.deepEqual(now.kind === 'ready' && now.page.balanceBefore, body.balanceBefore);
  assert.equal(paths[2], '/api/reports/account-lines?code=1000&from=2025-04-01&to=2026-03-31&page=a%20b');
});

test('a late answer for another period is dropped', async () => {
  let release = () => {};
  const slow = new Promise<void>((resolve) => (release = resolve));
  const shown = new AccountLinesStore(
    new Api(async (path) => {
      const from = new URL(path, 'https://app').searchParams.get('from');
      if (from === asked.from) await slow;
      return Response.json({ ...body, from });
    }),
  );
  const first = shown.load(asked);
  await shown.load({ ...asked, from: '2025-05-01' });
  release();
  await first;
  const now = shown.state();
  assert.equal(now.kind === 'ready' && now.page.from, '2025-05-01');
});

test('a late further page is not added to another period', async () => {
  let release = () => {};
  const slow = new Promise<void>((resolve) => (release = resolve));
  const shown = new AccountLinesStore(
    new Api(async (path) => {
      const query = new URL(path, 'https://app').searchParams;
      if (query.has('page')) await slow;
      return Response.json({ ...body, from: query.get('from') });
    }),
  );
  await shown.load(asked);
  const further = shown.more();
  await shown.load({ ...asked, from: '2025-05-01' });
  release();
  await further;
  const now = shown.state();
  assert.deepEqual(now.kind === 'ready' && [now.page.from, now.page.lines.length], ['2025-05-01', 1]);
});

test('lines that are not as agreed are a bad answer', async () => {
  const wrong = [{ account: { code: '2000', name: 'x', type: 'asset' } }, { to: '2026-04-30' }, { next: undefined }, { lines: [{ ...line, debit: { amount: '1.5', currency: 'NZD' } }] }, { unsettled: undefined }, { unsettled: { count: 1 } }, { balanceBefore: undefined }, { balanceAtEnd: [{ currency: 'NZD', decimals: 2, debit: { amount: '1.5', currency: 'NZD' }, credit: null }] }, { changedWhileReading: undefined }, { lines: [{ ...line, documents: undefined }] }, { lines: [{ ...line, description: 7 }] }, { lines: [{ ...line, documents: [{ id: 'd', kind: 'bill', number: 5, party: 'x' }] }] }];
  for (const changed of wrong) {
    const shown = store(() => Response.json({ ...body, ...changed }));
    await shown.load(asked);
    const now = shown.state();
    assert.equal(now.kind === 'failed' && now.error.code, 'bad_answer', JSON.stringify(changed));
  }
});

test('a refusal is worded, and the download names the account and period', async () => {
  const shown = store(() => Response.json({ error: { code: 'refused', requestId: 'r', details: [{ code: 'no_account' }] } }, { status: 422 }));
  await shown.load(asked);
  const now = shown.state();
  assert.equal(now.kind === 'failed' && reportProblem(now.error), 'There is no account with this code.');
  const worded = (code: string) => reportProblem(new ApiError(422, 'refused', 'r', [{ code }]));
  assert.match(worded('range'), /ten years/);
  assert.match(worded('page_token'), /Press Show/);
  assert.equal(accountLinesExport(asked), '/api/reports/account-lines/export?code=1000&from=2025-04-01&to=2026-03-31');
});
