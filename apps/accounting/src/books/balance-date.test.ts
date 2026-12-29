import assert from 'node:assert/strict';
import test from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import type { Database } from '../database/database.ts';
import type { Dated } from '../tax/settings.ts';
import { setBalanceDate, unfitTax } from './balance-date.ts';

const sixMonthly: Dated = {
  startsOn: '2024-04-01',
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};
const twoMonthly = { ...sixMonthly, startsOn: '2027-04-01', filingMonths: 2 };
const registered = { country: newZealand, history: [sixMonthly, twoMonthly], balances: [] };

test('the first tax setting that a balance date leaves behind is named, from where it stops fitting', () => {
  assert.equal(unfitTax(registered, '2026-04-01', 9), undefined);
  assert.deepEqual(unfitTax(registered, '2026-04-01', 5)?.from, '2026-04-01');
  assert.equal(unfitTax(registered, '2026-04-01', 5)?.settingFrom, '2024-04-01');
  assert.deepEqual(unfitTax(registered, '2028-04-01', 4)?.settingFrom, '2027-04-01');
  assert.equal(unfitTax({ ...registered, history: [] }, '2026-04-01', 5), undefined);
  const later = unfitTax({ ...registered, history: [twoMonthly] }, '2026-04-01', 4);
  assert.deepEqual([later?.from, later?.settingFrom], ['2027-04-01', '2027-04-01']);
});

test('a date or month that cannot be one is refused before the database is asked', async () => {
  const database = { withTenant: () => assert.fail('the database is not asked') } as unknown as Database;
  for (const [from, month, code] of [['2026-02-30', '6', 'date'], ['2026-04-01', '13', 'balance_month'], ['2026-04-01', '0', 'balance_month']]) {
    const result = await setBalanceDate(database, 'tenant', { from, month }, { by: 'test', now: new Date() });
    assert.equal('refused' in result && result.refused[0].code, code);
  }
});

test('a later date in the month already in force adds nothing', async () => {
  const client = {
    query: async (sql: string) => {
      assert.ok(!sql.startsWith('INSERT'));
      const balances = [{ startsOn: '2026-04-01', balanceMonth: 6 }];
      return { rows: sql.includes('FROM balance_dates') ? balances : sql.includes('FROM books') ? [{ country: 'NZ' }] : [] };
    },
  };
  const database = { withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client) } as unknown as Database;
  const result = await setBalanceDate(database, 'tenant', { from: '2030-04-01', month: '6' }, { by: 'test', now: new Date() });
  assert.deepEqual(result, { changed: false });
});

test('a change that would leave booked tax under a setting it does not fit is refused and not written', async () => {
  for (const [booked, code] of [['2026-05-01', 'tax_booked'], ['2026-03-31', undefined]] as const) {
    let written = false;
    const answers: [string, object[]][] = [
      ['FROM books', [{ country: 'NZ' }]],
      ['FROM balance_dates', [{ startsOn: '2000-01-01', balanceMonth: 3 }]],
      ['FROM tax_registrations', [{ ...sixMonthly, id: 'registration' }]],
      ['FROM bank_matches', [{ date: booked }]],
    ];
    const client = {
      query: async (sql: string) => {
        if (sql.startsWith('INSERT INTO balance_dates')) written = true;
        return { rows: answers.find(([table]) => sql.includes(table))?.[1] ?? [] };
      },
    };
    const database = {
      withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client),
    } as unknown as Database;
    const given = { from: '2026-04-01', month: '5' };
    const result = await setBalanceDate(database, 'tenant', given, { by: 'test', now: new Date() });
    assert.equal('refused' in result ? result.refused[0].code : undefined, code);
    assert.equal(written, code === undefined);
  }
});
