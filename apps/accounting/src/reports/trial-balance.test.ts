import { Metadata, status } from '@grpc/grpc-js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TrialBalanceRow } from '../../../../libs/ledger/src/index.ts';
import { buildTrialBalance, readRows, type ChartAccount, type Reads } from './trial-balance.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const account = (code: string, ledgerAccount: string | null): ChartAccount => ({
  id: `id-${code}`,
  code,
  name: `Name ${code}`,
  type: 'asset',
  ledgerAccount,
});
const chart = [account('200', 'ledger-200'), account('100', 'ledger-100'), account('300', null)];
const row = (account_id: string, debits: string, credits: string, currency = 'NZD', external_id = account_id) =>
  ({ account_id, external_id, currency, debits, credits }) as TrialBalanceRow;
const read = (rows: TrialBalanceRow[]) => ({ rows, oneMoment: true, final: false, lockedThrough: '' });
const at = { date: '2026-03-31', currency: 'NZD' };
const shown = (report: ReturnType<typeof buildTrialBalance>) =>
  report.accounts.map(({ code, currency, debit, credit }) => [code, currency, debit?.amount ?? null, credit?.amount ?? null]);

test('each account shows its net on one side, in code order, and the columns add', () => {
  const report = buildTrialBalance(
    chart,
    read([row('ledger-200', '40000', '150000'), row('ledger-100', '150000', '40000')]),
    at,
  );
  assert.deepEqual(shown(report), [
    ['100', 'NZD', '110000', null],
    ['200', 'NZD', null, '110000'],
  ]);
  const [total] = report.totals;
  assert.deepEqual([total.debits.amount, total.credits.amount, total.balanced], ['110000', '110000', true]);
});

test('a row that is not in the chart is kept, last, and an account is found by its key too', () => {
  const report = buildTrialBalance(
    chart,
    read([
      row('other', '500', '0', 'NZD', 'wallet:1'),
      row('unsaved', '0', '700', 'NZD', 'acc:acct/id-300'),
      row('ledger-100', '200', '0'),
    ]),
    at,
  );
  assert.deepEqual(shown(report), [
    ['100', 'NZD', '200', null],
    ['300', 'NZD', null, '700'],
    [null, 'NZD', '500', null],
  ]);
  assert.equal(report.accounts[2].ledgerKey, 'wallet:1');
});

test('each currency adds by itself, and a foreign one is marked as such', () => {
  const report = buildTrialBalance(
    chart,
    read([row('ledger-100', '100', '0', 'USD'), row('ledger-200', '0', '100', 'USD'), row('ledger-100', '5', '0')]),
    at,
  );
  assert.deepEqual(
    report.totals.map(({ currency, balanced, home }) => [currency, balanced, home]),
    [
      ['NZD', false, true],
      ['USD', true, false],
    ],
  );
});

test('amounts beyond a double keep every unit', () => {
  const report = buildTrialBalance(
    chart,
    read([row('ledger-100', '9007199254740993', '1'), row('ledger-200', '0', '9007199254740992')]),
    at,
  );
  assert.deepEqual(shown(report).map(([, , debit, credit]) => debit ?? credit), ['9007199254740992', '9007199254740992']);
  assert.ok(report.totals[0].balanced);
});

const tooLong = () => {
  const metadata = new Metadata();
  metadata.set('magntre-refusal', 'TOO_MANY_ROWS');
  return Object.assign(new Error('too long'), { code: status.FAILED_PRECONDITION, metadata });
};

test('a trial balance too long for one call is read account by account, and says so', async () => {
  const asked: string[] = [];
  const ledger = asTheLedger({
    getTrialBalance: async () => {
      throw tooLong();
    },
    getBalance: async (_tenant: string, _ledger: string, id: string) => {
      asked.push(id);
      const locked_through = id === 'ledger-200' ? '2026-03-31' : '2026-02-28';
      return { totals: [{ currency: 'NZD', debits: '3', credits: '1' }], final: id === 'ledger-100', locked_through };
    },
  }) as unknown as Reads;
  const found = await readRows(ledger, { tenant: 't', ledgerId: 'l', date: at.date, chart });
  assert.deepEqual(asked, ['ledger-200', 'ledger-100']);
  assert.deepEqual([found.oneMoment, found.final, found.lockedThrough], [false, false, '2026-02-28']);
  assert.deepEqual(found.rows[0], row('ledger-200', '3', '1', 'NZD', 'acc:acct/id-200'));
  assert.equal(buildTrialBalance(chart, found, at).totals[0].balanced, null);
});

test('another refusal of the ledger is passed on', async () => {
  const other = tooLong();
  other.metadata.set('magntre-refusal', 'PAGE_TOKEN_REFUSED');
  for (const refusal of [other, Object.assign(new Error('gone'), { code: status.UNAVAILABLE })]) {
    const ledger = asTheLedger({
      getTrialBalance: async () => {
        throw refusal;
      },
    }) as unknown as Reads;
    await assert.rejects(readRows(ledger, { tenant: 't', ledgerId: 'l', date: at.date, chart }), refusal);
  }
});

test('account by account reads every batch', async () => {
  const many = Array.from({ length: 19 }, (_, number) => account(String(number), `ledger-${number}`));
  const ledger = asTheLedger({
    getTrialBalance: async () => {
      throw tooLong();
    },
    getBalance: async (_tenant: string, _ledger: string, id: string) => ({
      totals: [{ currency: 'NZD', debits: id.slice(7), credits: '0' }],
      final: false,
      locked_through: '',
    }),
  }) as unknown as Reads;
  const found = await readRows(ledger, { tenant: 't', ledgerId: 'l', date: at.date, chart: many });
  assert.deepEqual(
    found.rows.map(({ debits }) => Number(debits)),
    many.map((_, number) => number),
  );
});

test('a chart with no opened account is not said to be final when it is read account by account', async () => {
  const ledger = asTheLedger({
    getTrialBalance: async () => {
      throw tooLong();
    },
  }) as unknown as Reads;
  const read = await readRows(ledger, { tenant: 't', ledgerId: 'l', date: at.date, chart: [] });
  assert.deepEqual([read.final, read.lockedThrough, read.rows], [false, '', []]);
});

test('rows and totals say the decimals of their currency, and nothing for one that is not known', () => {
  const report = buildTrialBalance(chart, read([row('ledger-100', '1', '0'), row('ledger-200', '0', '1', 'XXX')]), at);
  assert.deepEqual(report.accounts.map(({ decimals }) => decimals), [2, null]);
  assert.deepEqual(report.totals.map(({ currency, decimals }) => [currency, decimals]), [
    ['NZD', 2],
    ['XXX', null],
  ]);
});

test('a report read account by account is final when every account of it is', async () => {
  const ledger = asTheLedger({
    getTrialBalance: async () => {
      throw tooLong();
    },
    getBalance: async () => ({ totals: [], final: true, locked_through: '2026-03-31' }),
  }) as unknown as Reads;
  const read = await readRows(ledger, { tenant: 't', ledgerId: 'l', date: at.date, chart });
  assert.deepEqual([read.oneMoment, read.final, read.lockedThrough], [false, true, '2026-03-31']);
});

test('a locked period answered in one call is final, up to the lock', async () => {
  const ledger = { getTrialBalance: async () => ({ rows: [], final: true, locked_through: '2026-03-31' }) };
  const read = await readRows(asTheLedger(ledger) as unknown as Reads, { tenant: 't', ledgerId: 'l', date: at.date, chart });
  const { oneMoment, final, lockedThrough } = buildTrialBalance(chart, read, at);
  assert.deepEqual([oneMoment, final, lockedThrough], [true, true, '2026-03-31']);
});
