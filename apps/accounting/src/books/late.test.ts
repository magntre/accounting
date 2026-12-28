import assert from 'node:assert/strict';
import test from 'node:test';
import type { Services } from '../command.ts';
import { today } from '../dates.ts';
import { documentMoved, lateFor, movedPlan, previewUndo } from './late.ts';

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
  const closed = (through: string) => [{ ...books, through }];
  assert.deepEqual(await lateFor(services(closed('2026-02-28'), locked), 't', undefined, warn), { lockedThrough: '2026-03-31', bookOn: undefined });
  assert.deepEqual(await lateFor(services(closed('2026-04-01'), locked), 't', undefined, warn), { lockedThrough: '2026-04-01', bookOn: undefined });
  assert.deepEqual(await lateFor(services(closed('2026-02-28'), down), 't', undefined, warn), { lockedThrough: '2026-02-28', ledgerUnread: true });
  const alone = (rows: object[]) => lateFor({ database: services(rows, down).database }, 't', undefined, warn);
  assert.deepEqual(await alone([books]), { bookOn: undefined });
  assert.deepEqual(await alone(closed('2026-02-28')), { lockedThrough: '2026-02-28', ledgerUnread: true, bookOn: undefined });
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

test('a moved booking says the year it counts in and whether the GST return of its true date is filed', async () => {
  const settings = { startsOn: '2025-04-01', registered: true, basis: 'payments', filingMonths: 2, cycleEndMonth: 3 };
  const asked = async (result: boolean, registered: boolean, filed: boolean, tax?: string[], taxDue?: 'issued') => {
    const query = async (text: string, values: unknown[]) => {
      if (text.startsWith('SELECT country')) return { rows: [{ country: 'NZ' }] };
      if (text.includes('FROM tax_registrations')) return { rows: registered ? [{ id: 'r', ...settings, rounding: 'per_line' }] : [] };
      if (text.includes('FROM tax_returns r')) return { rows: [{ filed: filed && values[2] === '2026-03-31' }] };
      return { rows: text.includes('FROM balance_dates') ? [{ startsOn: '2025-04-01', balanceMonth: 3 }] : [] };
    };
    const database = { withTenant: (_: string, work: (client: object) => unknown) => work({ query }) };
    const booking = { date: '2026-04-01', trueDate: '2026-03-15' };
    const stub = database as unknown as Services['database'];
    if (!tax) return movedPlan(stub, 't', booking, result, '2026-03-15');
    return documentMoved(stub, 't', booking, result, tax.map((amount) => ({ tax: { amount, currency: 'NZD' } })), taxDue);
  };
  const bookedOn = '2026-04-01';
  const gst = { periodEnd: '2026-03-31', filed: false };
  assert.deepEqual(await asked(false, true, false), { bookedOn, gst });
  assert.deepEqual(await asked(false, true, true), { bookedOn, gst: { ...gst, filed: true } });
  assert.deepEqual(await asked(true, false, false), { bookedOn, years: { counts: '2027-03-31', not: '2026-03-31' } });
  assert.deepEqual(await asked(false, true, true, ['0', '150']), { bookedOn, gst: { ...gst, filed: true, whenPaid: true } });
  for (const [registered, filed, tax] of [[true, false, ['150']], [true, true, ['0']], [true, true, []], [false, true, ['150']]] as const) {
    assert.deepEqual(await asked(false, registered, filed, [...tax]), { bookedOn });
  }
  for (const filed of [false, true])
    assert.deepEqual(await asked(false, true, filed, ['150'], 'issued'), { bookedOn, gst: { ...gst, filed } });
});
