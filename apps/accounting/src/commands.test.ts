import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { expectedTables, type Facts } from './database/check.ts';
import { loadMigrations } from './database/migrations.ts';
import { exit, run, type Host, type Services } from './commands.ts';
import type { Database } from './database/database.ts';
import { asTheLedger } from '../test/ledger-refusals.ts';

function capture() {
  const lines: string[] = [];
  return { lines, output: { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) } };
}

const unused: Host = {
  open: () => Promise.reject(new Error('must not connect')),
  input: () => Promise.reject(new Error('must not read')),
  serve: () => Promise.reject(new Error('must not serve')),
  listen: () => Promise.reject(new Error('must not serve')),
  stopSignal: () => AbortSignal.abort(),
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

test('a command of two words reaches the database', async () => {
  for (const what of ['position', 'check']) {
    const { output, lines } = capture();
    assert.equal(await run(['fx', what, '--tenant', 'a', '--date', '2026-03-31'], {}, output, unused), exit.failed);
    assert.deepEqual(lines, ['must not connect']);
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

test('outbox run sends for the tenant its file holds until stopped, and refuses a file without one', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'tenant-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'tenant');
  const tenant = '3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f';
  const cases: [string, number, RegExp, string[]][] = [
    [`${tenant}\n`, exit.done, /delivering what is pending for tenant 3f2b1c4a/, [tenant, tenant, tenant]],
    ['everyone\n', exit.refusedInput, /does not hold a tenant id/, []],
  ];
  for (const [held, code, message, looked] of cases) {
    writeFileSync(file, held);
    const { output, lines } = capture();
    const stopping = new AbortController();
    const asked: string[] = [];
    const fake = database(() => {});
    const host: Host = {
      ...fake.host,
      open: async (needs) => {
        const services = await fake.host.open(needs);
        services.database.withTenant = async <T>(owner: string) => {
          asked.push(owner);
          stopping.abort();
          return [] as T;
        };
        return services;
      },
      stopSignal: () => stopping.signal,
    };
    assert.equal(await run(['outbox', 'run', '--tenant-file', file], {}, output, host), code);
    assert.match(lines.join(), message);
    assert.deepEqual(asked, looked);
  }
});

test('nothing is read or written where check refuses', async () => {
  const { output, lines } = capture();
  const { host, closed } = database((facts) => facts.owned.push('books'));
  assert.equal(await run(['accounts', 'import', '--tenant', 'a'], {}, output, host), exit.refusedByCheck);
  assert.match(lines.join(), /the role owns books/);
  assert.deepEqual(closed, [true]);
});

test('a mapping that cannot be read refuses the import and the opening balances', async () => {
  const commands = [['accounts', 'import'], ['opening-balances', '--date', '2026-04-01'], ['compare', 'trial-balance', '--date', '2026-04-01']];
  for (const command of commands) {
    const { output, lines } = capture();
    const { host } = database(() => {});
    assert.equal(await run([...command, '--tenant', 'a', '--mapping', 'x'], {}, output, host), exit.refusedInput);
    assert.match(lines.join(), /the mapping is not JSON/);
  }
});

test('a mapping reaches the chart import and the opening balances', async () => {
  const books = { country: 'NZ', currency: 'NZD', timeZone: 'Pacific/Auckland', ledger: 'ledger' };
  const accounts = [
    { id: 'bank', code: '100', name: 'Bank', type: 'asset', role: null },
    { id: 'opening', code: '300', name: 'Opening balances', type: 'equity', role: 'opening_balances' },
  ];
  const rows = (sql: string) =>
    sql.includes('min(') ? [{ first: null }] : sql.includes('FROM books') ? [books] : sql.includes('FROM accounts') ? accounts : [];
  const client = { query: async (sql: string) => ({ rows: rows(sql) }) };
  const say = async (command: string[], file: string) => {
    const { output, lines } = capture();
    const fake = database(() => {});
    const host: Host = {
      ...fake.host,
      input: async () => Buffer.from(file),
      open: async (needs) => {
        const services = await fake.host.open(needs);
        services.database.withTenant = async <T>(_owner: string, work: (held: never) => Promise<T>) => work(client as never);
        return services;
      },
    };
    const tenant = '3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f';
    assert.equal(await run([...command, '--tenant', tenant], {}, output, host), exit.done);
    return lines;
  };
  const chart = ['accounts', 'import', '--mapping', '{"code":"No","name":"Is","type":"Kind"}'];
  assert.deepEqual(await say(chart, 'No,Is,Kind\n100,Bank,Asset'), ['accounts: 0 added, 0 renamed, 1 unchanged']);
  const opening = ['opening-balances', '--date', '2026-04-01', '--mapping', '{"code":"No","amount":"Balance"}'];
  const lines = await say(opening, 'No,Balance,Note\n100,$150,x\n300,0,');
  assert.deepEqual(lines.slice(0, 2), ['rows left out: 3', 'columns not read: Note']);
  assert.match(lines.at(-1)!, /--book --difference=150\.00 and the same --mapping$/);
});

test('the ledger check reads the books of the tenant from the ledger, and a refusal fails it', async () => {
  const tenant = '3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f';
  const denied = () => Promise.reject(new Error('7 PERMISSION_DENIED'));
  const read = () => Promise.resolve({ rows: [] });
  const books = [{ ledgerId: 'ledger', timeZone: 'Pacific/Auckland' }];
  const full = () =>
    Promise.reject(Object.assign(new Error('too many rows'), { code: 9, metadata: { get: () => ['TOO_MANY_ROWS'] } }));
  const cases = [
    [books, full, exit.done, /the ledger was read/, [[tenant, 'ledger']]],
    [books, read, exit.done, /the ledger was read/, [[tenant, 'ledger']]],
    [books, denied, exit.failed, /PERMISSION_DENIED/, [[tenant, 'ledger']]],
    [[], denied, exit.done, /not set up yet, so nothing was read/, []],
  ] as const;
  for (const [held, answer, code, message, expected] of cases) {
    const { output, lines } = capture();
    const fake = database(() => {});
    const asked: string[][] = [];
    const ledger = {
      getTrialBalance: (...[owner, ledgerId]: string[]) => {
        asked.push([owner, ledgerId]);
        return answer();
      },
      close: () => {},
    };
    const host: Host = {
      ...fake.host,
      open: async (needs) => {
        assert.deepEqual(needs, { ledger: true });
        const services = await fake.host.open(needs);
        services.database.withTenant = async <T>() => held as T;
        return { ...services, ledger: asTheLedger(ledger) as unknown as Services['ledger'] };
      },
    };
    assert.equal(await run(['books', 'ledger-check', '--tenant', tenant], {}, output, host), code);
    assert.match(lines.join(), message);
    assert.deepEqual(asked, expected);
  }
});

test('the settled check names each document marked wrongly and fails, and passes when none is', async () => {
  const tenant = '3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f';
  const cases = [
    [[], exit.done, /^every document is marked as its payments add up$/],
    [[{ id: 'd1', marked: '2026-01-01', day: null }], exit.failed, /^document d1 is marked 2026-01-01 and adds up to open$/],
  ] as const;
  for (const [found, code, message] of cases) {
    const { output, lines } = capture();
    const fake = database(() => {});
    const host: Host = {
      ...fake.host,
      open: async (needs) => {
        const services = await fake.host.open(needs);
        services.database.withTenant = async <T>() => found as T;
        return services;
      },
    };
    assert.equal(await run(['books', 'settled-check', '--tenant', tenant], {}, output, host), code);
    assert.match(lines.join(), message);
  }
});
