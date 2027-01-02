import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { boxNumbers } from './return-api.ts';
import { closedWords, withdrawProblem, WithdrawStore } from './withdraw-state.ts';

const money = { amount: '1500', currency: 'NZD' };
const record = { id: 'r', period: { start: '2026-01-01', end: '2026-02-28' }, state: 'withdrawn', filedOn: '2026-03-20', reference: null, note: null, boxes: Object.fromEntries(boxNumbers.map((box) => [box, money])) };
const done: [number, unknown] = [200, { returns: [record], next: null }];
const refused = (code: string, value?: string): [number, unknown] => [409, { error: { code: 'conflict', requestId: 'q', details: [{ code, value }] } }];
const said = { was: 'never_sent', reason: ' Recorded early ' } as const;

const answering = (...answers: Array<[number, unknown]>) => {
  const bodies: unknown[] = [];
  const api = new Api(async (_, init) => {
    bodies.push(JSON.parse(init.body as string));
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  return { store: new WithdrawStore(api, () => 'NZD', () => 'UTC'), bodies };
};

test('a closed period names the day, which the next try sends, also after a wrong code', async () => {
  const { store, bodies } = answering(refused('period_locked', '2026-04-01'), refused('code_wrong'), done);
  assert.equal(await store.withdraw('r', said, '111 111'), false);
  assert.equal(store.problem(), closedWords('2026-04-01'));
  assert.equal(await store.withdraw('r', said, '222222'), false);
  assert.equal(store.bookOn(), '2026-04-01');
  assert.equal(await store.withdraw('r', said, '333333'), true);
  assert.deepEqual(bodies, [
    { was: 'never_sent', reason: 'Recorded early', code: '111111' },
    { was: 'never_sent', reason: 'Recorded early', code: '222222', bookOn: '2026-04-01' },
    { was: 'never_sent', reason: 'Recorded early', code: '333333', bookOn: '2026-04-01' },
  ]);
});

test('when the day is open again, the next try names no day', async () => {
  const { store, bodies } = answering(refused('period_locked', '2026-04-01'), refused('book_on'), done);
  await store.withdraw('r', said, '111111');
  await store.withdraw('r', said, '222222');
  assert.match(store.problem(), /What is closed has changed/);
  assert.equal(await store.withdraw('r', said, '333333'), true);
  assert.equal(store.problem(), '');
  assert.deepEqual(bodies.at(-1), { was: 'never_sent', reason: 'Recorded early', code: '333333' });
});

test('a second press while the first is on its way sends nothing', async () => {
  const { store, bodies } = answering(done);
  const first = store.withdraw('r', said, '111111');
  assert.equal(await store.withdraw('r', said, '111111'), false);
  assert.equal(await first, true);
  assert.equal(bodies.length, 1);
});

test('a refusal says why', () => {
  const at = (status: number, code: string) => withdrawProblem(new ApiError(status, 'conflict', 'q', [{ code }]), 'UTC');
  assert.match(at(409, 'later_return'), /later period/);
  assert.match(at(409, 'amended'), /amendment/);
  assert.match(at(409, 'withdrawn'), /already withdrawn/);
  assert.match(at(409, 'rounding_unsettled'), /not in the ledger yet/);
  assert.match(at(403, 'forbidden'), /not allowed/);
  assert.match(at(409, 'code_wrong'), /newest one/);
  assert.match(withdrawProblem(new ApiError(0, 'no_answer', ''), 'UTC'), /may or may not/);
});
