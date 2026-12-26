import assert from 'node:assert/strict';
import { test } from 'node:test';
import { status } from '@grpc/grpc-js';
import type { Database } from '../database/database.ts';
import { accountLines, trialBalance, type LinesAsked } from './reports.ts';
import type { Reads } from './trial-balance.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

test('the count of unbooked postings is of all of them, not only of those listed', async () => {
  const waiting = { key: 'a', date: '2026-03-31', state: 'pending', refusal: null, count: 101 };
  const client = {
    query: async (text: string) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'l', currency: 'NZD' }] };
      return { rows: text.startsWith('SELECT external_id') ? [waiting] : [] };
    },
  };
  const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) };
  const ledger = { getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }) };
  const found = await trialBalance(database as unknown as Database, asTheLedger(ledger) as unknown as Reads, 't', '2026-03-31');
  assert.ok('unsettled' in found);
  assert.deepEqual([found.unsettled.count, found.unsettled.postings.length], [101, 1]);
});

const chart = [
  { id: 'a', code: '100', name: 'Bank', type: 'asset', ledgerAccount: 'held' },
  { id: 'b', code: '200', name: 'Unused', type: 'asset', ledgerAccount: null },
];

const database = (() => {
  const query = async (text: string) => {
    if (text.includes('FROM books')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
    if (text.includes('ledger_account_id')) return { rows: chart };
    return { rows: [] };
  };
  return { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
})();

async function asked(balances: [string, string][], given: Partial<LinesAsked> = {}) {
  const dates: string[] = [];
  const ledger = asTheLedger({
    getBalance: async (_: string, __: string, ___: string, date: string) => {
      const [debits, credits] = balances[dates.push(date) - 1];
      return { totals: [{ currency: 'NZD', debits, credits }], final: false, locked_through: '' };
    },
    listAccountLines: async () => ({ lines: [], next_page_token: '', final: false, locked_through: '' }),
  }) as unknown as Reads;
  const found = await accountLines(database, ledger, 'tenant', { code: '100', from: '2027-04-01', to: '2027-04-30', ...given });
  assert.ok(!('refused' in found), JSON.stringify(found));
  const sides = [found.balanceBefore, found.balanceAtEnd].map(
    (all) => all && all.map(({ debit, credit }) => [debit?.amount ?? null, credit?.amount ?? null]),
  );
  return { dates, sides, changed: found.changedWhileReading };
}

test('the balances are the net of each side before the range and at its end', async () => {
  const same: [string, string] = ['900', '400'];
  assert.deepEqual(await asked([same, ['400', '900'], same]), {
    dates: ['2027-03-31', '2027-04-30', '2027-03-31'],
    sides: [[['500', null]], [[null, '500']]],
    changed: false,
  });
  const nothing: [string, string] = ['7', '7'];
  assert.deepEqual((await asked([nothing, nothing, nothing])).sides[0], [['0', null]]);
});

test('a balance before the range that keeps changing is read again and said', async () => {
  const found = await asked([
    ['1', '0'],
    ['10', '0'],
    ['2', '0'],
    ['20', '0'],
    ['3', '0'],
    ['30', '0'],
  ]);
  assert.deepEqual(found.sides, [[['3', null]], [['30', null]]]);
  assert.equal(found.changed, true);
});

test('lines alone, or an account the ledger does not hold, read no balance', async () => {
  assert.deepEqual(await asked([], { code: '200' }), { dates: [], sides: [[], []], changed: false });
  for (const given of [{ linesOnly: true }, { page: 'next' }])
    assert.deepEqual(await asked([], given), { dates: [], sides: [null, null], changed: false });
});

test('the lines of an account the ledger cannot sum are still listed, without balances', async () => {
  const failing = (code: number) => {
    const ledger = asTheLedger({
      getBalance: async () => Promise.reject(Object.assign(new Error('no sum'), { code })),
      listAccountLines: async () => ({ lines: [], next_page_token: '', final: false, locked_through: '' }),
    }) as unknown as Reads;
    return accountLines(database, ledger, 'tenant', { code: '100', from: '2027-04-01', to: '2027-04-30' });
  };
  for (const code of [status.UNAVAILABLE, status.DEADLINE_EXCEEDED]) {
    const found = await failing(code);
    assert.ok(!('refused' in found) && found.balanceBefore === null && found.balanceAtEnd === null);
  }
  await assert.rejects(failing(status.PERMISSION_DENIED), /no sum/);
});

test('the lines are listed without balances when summing them takes longer than the page may wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sums: ((total: unknown) => void)[] = [];
  let listed = false;
  let answered = false;
  const ledger = asTheLedger({
    getBalance: () => new Promise((resolve) => sums.push(resolve)),
    listAccountLines: async () => {
      listed = true;
      return { lines: [], next_page_token: 'more', final: false, locked_through: '' };
    },
  }) as unknown as Reads;
  const asked = accountLines(database, ledger, 'tenant', { code: '100', from: '2027-04-01', to: '2027-04-30' });
  void asked.then(() => (answered = true));
  await new Promise(setImmediate);
  t.mock.timers.tick(4_999);
  await new Promise(setImmediate);
  assert.deepEqual([listed, answered], [true, false]);
  t.mock.timers.tick(1);
  const found = await asked;
  assert.ok(!('refused' in found) && found.balanceBefore === null && found.balanceAtEnd === null);
  assert.equal(found.next, 'more');
  sums[0]({ totals: [], final: false, locked_through: '' });
  await new Promise(setImmediate);
  assert.equal(sums.length, 1);
});

test('a report says the books are closed only when its last day is within the close', async () => {
  const client = {
    query: async (text: string) =>
      ({ rows: text.startsWith('SELECT ledger_id') ? [{ ledgerId: 'l', currency: 'NZD', closed: '2026-09-30' }] : [] }),
  };
  const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) };
  const ledger = { getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }) };
  const at = async (date: string) => {
    const found = await trialBalance(database as unknown as Database, asTheLedger(ledger) as unknown as Reads, 't', date);
    assert.ok('closedThrough' in found);
    return found.closedThrough;
  };
  assert.deepEqual([await at('2026-09-30'), await at('2026-10-01')], ['2026-09-30', null]);
});
