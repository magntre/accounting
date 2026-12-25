import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountLinesPage, TrialBalance } from '../../../../libs/api/src/routes.ts';
import { writeCsv } from '../csv.ts';
import { accountLinesCsv, trialBalanceCsv } from './export.ts';

const unsettled = { count: 0, postings: [] };
const money = (amount: string, currency = 'NZD') => ({ amount, currency });

test('a text cell that a sheet would run is made text, and a negative number stays one', () => {
  const written = writeCsv(['a', 'b'], [['=1+1', { number: '-5.00' }], ['-x', 'say "a, b"'], ['\tx', '@y']]);
  assert.equal(written, `a,b\r\n'=1+1,-5.00\r\n'-x,"say ""a, b"""\r\n'\tx,'@y\r\n`);
  assert.throws(() => writeCsv(['a'], [[{ number: '=1' }]]));
});

test('a trial balance is written with its amounts, its foreign rows and its warnings', () => {
  const account = { type: 'asset', ledgerKey: 'k', currency: 'NZD', debit: null, credit: null };
  const report = {
    oneMoment: false,
    final: false,
    unsettled: { count: 2, postings: [] },
    totals: [{ currency: 'NZD', debits: money('110000'), credits: money('110000') }],
    accounts: [
      { ...account, code: '100', name: '+Bank', debit: money('110000') },
      { ...account, code: null, name: null, type: null, ledgerKey: 'wallet:1', currency: 'XYZ', credit: money('7', 'XYZ') },
    ],
  } as unknown as TrialBalance;
  const note = '2 postings up to this date are not booked in the ledger; not final: the period is not locked; accounts of the chart only, read one by one and not at one moment';
  assert.deepEqual(trialBalanceCsv(report).split('\r\n'), [
    'code,name,type,currency,debit,credit,note',
    `100,'+Bank,asset,NZD,1100.00,,"${note}"`,
    `,not ours: wallet:1,,XYZ,,7 minor units,"${note}"`,
    `,Total,,NZD,1100.00,1100.00,"${note}"`,
    '',
  ]);
});

test('the lines of every page are written one after another', () => {
  const page = (key: string, side: 'debit' | 'credit') =>
    ({
      account: { code: '100', name: 'Bank', type: 'asset' },
      unsettled,
      final: true,
      lines: [{ date: '2026-04-01', entryId: 'e', key, kind: null, debit: null, credit: null, [side]: money('5') }],
    }) as unknown as AccountLinesPage;
  assert.deepEqual(accountLinesCsv([page('a', 'debit'), page('b', 'credit')]).split('\r\n'), [
    'date,code,name,entry,entry id,currency,debit,credit,note',
    '2026-04-01,100,Bank,a,e,NZD,0.05,,',
    '2026-04-01,100,Bank,b,e,NZD,,0.05,',
    '',
  ]);
});

test('the note of the account lines says what the last page says', () => {
  const line = { date: '2026-04-01', entryId: 'e', key: 'a', kind: null, debit: money('5'), credit: null };
  const page = (final: boolean) =>
    ({ account: { code: '100', name: 'Bank', type: 'asset' }, unsettled, final, lines: [line] }) as unknown as AccountLinesPage;
  const [, first] = accountLinesCsv([page(true), page(false)]).split('\r\n');
  assert.ok(first.endsWith(',not final: the period is not locked'), first);
});
