import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from './commands.ts';

async function ran(argv: string[], env: Record<string, string> = {}) {
  const lines: string[] = [];
  const status = await run(argv, env, { say: (line) => lines.push(line), warn: (line) => lines.push(line) }, async () => assert.fail('not to listen'));
  return { status, last: lines.at(-1) };
}

test('anything but a command alone prints the usage', async () => {
  for (const argv of [[], ['start'], ['check', '--tenant', 't']]) {
    const { status, last } = await ran(argv);
    assert.equal(status, 2);
    assert.match(last!, /^usage: payments migrate \| check \| listen \| serve\n {7}payments users add --tenant TENANT /);
  }
});

test('a missing setting is named, and the server never runs with the owner\'s', async () => {
  assert.deepEqual(await ran(['check']), { status: 2, last: 'PAYMENTS_DATABASE is not set' });
  assert.deepEqual(await ran(['listen']), { status: 2, last: 'PAYMENTS_DATABASE is not set' });
  assert.deepEqual(await ran(['migrate']), { status: 2, last: 'PAYMENTS_MIGRATOR_DATABASE is not set' });
  assert.deepEqual(await ran(['check'], { PAYMENTS_MIGRATOR_DATABASE: 'postgres://o@db/p' }), {
    status: 2,
    last: 'PAYMENTS_MIGRATOR_DATABASE must be set for migrate only',
  });
});
