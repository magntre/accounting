import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedTables, type Facts } from './database/check.ts';
import { loadMigrations } from './database/migrations.ts';
import { exit, run, type Host } from './commands.ts';
import type { Database } from './database/database.ts';

function capture() {
  const lines: string[] = [];
  return { lines, output: { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) } };
}

const unused: Host = {
  open: () => Promise.reject(new Error('must not connect')),
  input: () => Promise.reject(new Error('must not read')),
  serve: () => Promise.reject(new Error('must not serve')),
  listen: () => Promise.reject(new Error('must not serve')),
};

test('an unknown command or argument is refused before anything connects', async () => {
  for (const argv of [
    [],
    ['serve', 'now'],
    ['constructor'],
    ['check', 'now'],
    ['migrate', '--by', 'sam'],
    ['accounts', 'import'],
    ['accounts', 'import', '--tenant'],
    ['accounts', 'import', '--tenant', 'a', '--force'],
    ['accounts', 'import', '--tenant', 'a', '--by', ''],
  ]) {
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
      deletable: name === 'sessions',
      ...expected,
    })),
  };
  spoil(facts);
  const closed: boolean[] = [];
  const fake = { read: async () => facts, close: async () => closed.push(true) };
  const host: Host = { ...unused, open: async () => ({ database: fake as unknown as Database }) };
  return { closed, host };
}

test('check answers with its exit code and closes the database', async () => {
  const cases: [number, RegExp, (facts: Facts) => void][] = [
    [exit.done, /check passed/, () => {}],
    [exit.refusedByCheck, /check: the role owns books/, (facts) => facts.owned.push('books')],
  ];
  for (const [code, message, spoil] of cases) {
    const { output, lines } = capture();
    const { host, closed } = database(spoil);
    assert.equal(await run(['check'], {}, output, host), code);
    assert.match(lines.join(), message);
    assert.deepEqual(closed, [true]);
  }
});

test('a database that cannot be reached is a failure, not refused input', async () => {
  const { output } = capture();
  const host = { ...unused, open: () => Promise.reject(new Error('unreachable')) };
  assert.equal(await run(['check'], {}, output, host), exit.failed);
});

test('serve and listen start only on a database that passes check, and close it once stopped', async () => {
  for (const [command, code, spoil, expected] of [
    ['serve', exit.done, () => {}, ['serve']],
    ['serve', exit.refusedByCheck, (facts: Facts) => facts.owned.push('books'), []],
    ['listen', exit.done, () => {}, ['listen']],
    ['listen', exit.refusedByCheck, (facts: Facts) => facts.owned.push('books'), []],
  ] as const) {
    const { output } = capture();
    const { host, closed } = database(spoil);
    const served: string[] = [];
    const start = (name: string) => async () => void served.push(name);
    assert.equal(await run([command], {}, output, { ...host, serve: start('serve'), listen: start('listen') }), code);
    assert.deepEqual(served, expected);
    assert.deepEqual(closed, [true]);
  }
});

test('nothing is read or written where check refuses', async () => {
  const { output, lines } = capture();
  const { host, closed } = database((facts) => facts.owned.push('books'));
  assert.equal(await run(['accounts', 'import', '--tenant', 'a'], {}, output, host), exit.refusedByCheck);
  assert.match(lines.join(), /the role owns books/);
  assert.deepEqual(closed, [true]);
});
