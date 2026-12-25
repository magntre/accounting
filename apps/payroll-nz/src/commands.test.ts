import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from './commands.ts';

async function ran(argv: string[], env: Record<string, string> = {}) {
  const lines: string[] = [];
  const status = await run(argv, env, { say: (line) => lines.push(line), warn: (line) => lines.push(line), read: async () => '' });
  return { status, text: lines.join('\n') };
}

const tenant = '7b0c9a10-3c1e-4f43-9a3e-0d7b0a4f2c11';
const setupArguments = ['setup', '--tenant', tenant, '--time-zone', 'Pacific/Auckland'];
const at = (role: string) => `postgres://${role}@database:5432/payroll_nz`;

test('an unknown command or a missing or extra option shows the usage', async () => {
  for (const argv of [[], ['serve', 'now'], ['toString'], ['setup', '--tenant', tenant], ['check', '--tenant', tenant], ['migrate', 'now']]) {
    const { status, text } = await ran(argv);
    assert.equal(status, 2, argv.join(' '));
    assert.match(text, /^usage: payroll-nz /, argv.join(' '));
  }
});

test('each command names the setting it lacks, and only migrate may have the owner of the database', async () => {
  assert.deepEqual(await ran(['migrate']), { status: 2, text: 'PAYROLL_NZ_MIGRATOR_DATABASE is not set' });
  assert.deepEqual(await ran(setupArguments), { status: 2, text: 'PAYROLL_NZ_DATABASE is not set' });
  const both = { PAYROLL_NZ_DATABASE: at('payroll_nz_server'), PAYROLL_NZ_MIGRATOR_DATABASE: at('payroll_nz_migrator') };
  assert.deepEqual(await ran(['check'], both), { status: 2, text: 'PAYROLL_NZ_MIGRATOR_DATABASE must be set for migrate only' });
});
