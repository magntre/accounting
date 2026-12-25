import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { LeaveStore } from './leave-state.ts';

function store(status: number, body?: unknown) {
  const sent: unknown[] = [];
  const api = new Api(async (_path, init) => {
    const asked = JSON.parse(String(init.body)) as object;
    sent.push(asked);
    return new Response(JSON.stringify(body ?? asked), { status });
  });
  return { leave: new LeaveStore(api, 'b'), sent };
}

const refusal = (code: string) => ({ error: { code: 'conflict', requestId: 'r', details: [{ code }] } });

test('a reason is trimmed and sent once, and none puts the line back', async () => {
  for (const [entered, reason] of [[' entered twice ', 'entered twice'], [null, null]] as const) {
    const { leave, sent } = store(200);
    const [first, second] = await Promise.all([leave.mark(entered), leave.mark(entered)]);
    assert.deepEqual(first, { reason });
    assert.equal(second, 'stays');
    assert.deepEqual(sent, [{ reason }]);
  }
});

test('an empty reason is not sent', async () => {
  const { leave, sent } = store(200);
  assert.equal(await leave.mark('  '), 'stays');
  assert.deepEqual(sent, []);
  assert.deepEqual(leave.state().problems, ['Say why the line is left out.']);
});

test('a line coded or removed elsewhere has moved, and anything else stays with words', async () => {
  for (const code of ['coded', 'no_line']) {
    const outcome = await store(409, refusal(code)).leave.mark('twice');
    assert.ok(typeof outcome === 'object' && 'gone' in outcome);
  }
  for (const [status, body, words] of [
    [409, refusal('reason'), /1 to 200 characters/],
    [403, { error: { code: 'forbidden', requestId: 'r' } }, /not allowed/],
    [503, {}, /Press the button again/],
    [200, { reason: 'something else' }, /Press the button again/],
  ] as const) {
    const { leave } = store(status, body);
    assert.equal(await leave.mark('twice'), 'stays');
    assert.match(leave.state().problems[0]!, words);
    assert.equal(leave.state().busy, false);
  }
});
