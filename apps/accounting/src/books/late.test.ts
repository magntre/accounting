import assert from 'node:assert/strict';
import test from 'node:test';
import type { Services } from '../command.ts';
import { today } from '../dates.ts';
import { lateFor, previewUndo } from './late.ts';

const books = { ledger: 'l', account: 'a', timeZone: 'Pacific/Auckland' };

const services = (rows: object[], getBalance: (...asked: string[]) => Promise<object>) =>
  ({
    database: { withTenant: (_: string, work: (client: object) => unknown) => work({ query: async () => ({ rows }) }) },
    ledger: { getBalance },
  }) as unknown as Services;

const locked = async (...asked: string[]) => {
  assert.deepEqual(asked, ['t', books.ledger, books.account, today(books.timeZone, new Date())]);
  return { locked_through: '2026-03-31' };
};
const down = async () => {
  throw new Error('the ledger is away');
};

test('the lock is read from the ledger, and only a named day needs the ledger to answer', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-04-02T00:00:00Z') });
  const warned: string[] = [];
  const warn = (line: string) => warned.push(line);
  assert.deepEqual(await lateFor(services([books], locked), 't', undefined, warn), { lockedThrough: '2026-03-31', bookOn: undefined });
  assert.deepEqual(await lateFor(services([], down), 't', undefined, warn), { lockedThrough: '', bookOn: undefined });
  assert.deepEqual(await lateFor(services([books], down), 't', undefined, warn), {});
  await assert.rejects(lateFor(services([books], down), 't', '2026-04-01', warn), /away/);
  assert.equal(warned.length, 1);
  assert.match(warned[0]!, /could not be read.*away/);
});

test('a dry run of an undo says what would be booked, or that it is undone already', async () => {
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  const late = { lockedThrough: '2026-03-31', bookOn: '2026-04-01' };
  const preview = (original: { date: string; undone: boolean }) =>
    previewUndo(services([], locked), 't', original, late, output);
  assert.equal(await preview({ date: '2026-03-15', undone: true }), 0);
  assert.match(said.at(-1)!, /undone already/);
  await preview({ date: '2026-03-15', undone: false });
  assert.match(said.at(-1)!, /--book and --book-on=2026-04-01$/);
  await preview({ date: '2026-05-01', undone: false });
  assert.match(said.at(-1)!, /name no other/);
});
