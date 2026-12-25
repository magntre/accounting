import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedTables, type Facts } from './database/check.ts';
import { loadMigrations } from './database/migrations.ts';
import { exit, run } from './commands.ts';
import type { Database } from './database/database.ts';

function capture() {
  const lines: string[] = [];
  return { lines, output: { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) } };
}

const unused = (): Promise<Database> => Promise.reject(new Error('must not connect'));

test('an unknown command or argument is refused before anything connects', async () => {
  for (const argv of [[], ['serve'], ['check', 'now']]) {
    const { output, lines } = capture();
    assert.equal(await run(argv, {}, output, unused), exit.refusedInput);
    assert.match(lines.join(), /usage/);
  }
});

test('a missing setting is refused input, and an unprotected connection is warned about', async () => {
  const { output, lines } = capture();
  const env = { ACCOUNTING_INSECURE_DATABASE_CONNECTION: '1' };
  assert.equal(await run(['migrate'], env, output, unused), exit.refusedInput);
  assert.match(lines[0], /not protected/);
  assert.match(lines[1], /ACCOUNTING_MIGRATOR_DATABASE is not set/);
});

function database(spoil: (facts: Facts) => void) {
  const facts: Facts = {
    roles: [],
    owned: [],
    creates: [],
    historyWritable: false,
    applied: loadMigrations(),
    tables: Object.entries(expectedTables).map(([name, expected]) => ({
      name,
      enabled: true,
      forced: true,
      rewritable: false,
      ...expected,
    })),
  };
  spoil(facts);
  const closed: boolean[] = [];
  const fake = { read: async () => facts, close: async () => closed.push(true) };
  return { closed, server: async () => fake as unknown as Database };
}

test('check answers with its exit code and closes the database', async () => {
  const cases: [number, RegExp, (facts: Facts) => void][] = [
    [exit.done, /check passed/, () => {}],
    [exit.refusedByCheck, /check: the role owns books/, (facts) => facts.owned.push('books')],
  ];
  for (const [code, message, spoil] of cases) {
    const { output, lines } = capture();
    const { server, closed } = database(spoil);
    assert.equal(await run(['check'], {}, output, server), code);
    assert.match(lines.join(), message);
    assert.deepEqual(closed, [true]);
  }
});

test('a database that cannot be reached is a failure, not refused input', async () => {
  const { output } = capture();
  assert.equal(await run(['check'], {}, output, () => Promise.reject(new Error('unreachable'))), exit.failed);
});
