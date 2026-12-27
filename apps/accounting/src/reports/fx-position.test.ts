import assert from 'node:assert/strict';
import test from 'node:test';
import type { Stored } from '../fx/guard.ts';
import { fxPositionCsv } from './export.ts';
import { buildPosition, documentBalances, type Held } from './fx-position.ts';

const none = { paid: '0', released: '0', collected: '0', unvalued: '0', credited: '0', creditedHome: '0' };
const controls = [
  { role: 'receivable', code: '610', name: 'Owed to us' },
  { role: 'payable', code: '800', name: 'We owe' },
];

const rate = (currency: string, quoted: string): Stored => ({
  currency,
  date: '2026-03-30',
  quoted,
  quote: 'home_per_foreign',
  source: 'typed',
});
const rates = new Map([
  ['USD', rate('USD', '1.7')],
  ['EUR', rate('EUR', '2')],
]);

const account = { kind: 'account' as const, code: '190', name: 'Dollars', currency: 'USD', balance: 100000n, carried: 160000n };

test('open documents keep what their payments have not released, per side and currency', () => {
  const held = documentBalances(
    [
      { kind: 'invoice', currency: 'USD', total: '11500', home: '20000', ...none, paid: '2300', released: '4000' },
      { kind: 'invoice', currency: 'USD', total: '1000', home: '1501', ...none, collected: '500', unvalued: '500' },
      { kind: 'bill', currency: 'EUR', total: '400', home: '760', ...none },
    ],
    controls,
  );
  assert.deepEqual(held, [
    { kind: 'receivable', code: '610', name: 'Owed to us', currency: 'USD', balance: 9700n, carried: 16751n },
    { kind: 'payable', code: '800', name: 'We owe', currency: 'EUR', balance: 400n, carried: 760n },
  ]);
});

test('a balance is valued at the rate of the day, and owing more in our money is a loss', () => {
  const held: Held[] = [
    { kind: 'payable', code: '800', name: 'We owe', currency: 'EUR', balance: 400n, carried: 760n },
    { kind: 'receivable', code: '610', name: 'Owed to us', currency: 'USD', balance: 9700n, carried: 16751n },
    { ...account, code: '195', balance: 0n, carried: 0n },
    account,
  ];
  const built = buildPosition(held, rates, 'NZD');
  assert.ok(!('refused' in built));
  assert.deepEqual(
    built.rows.map(({ code, value, difference }) => [code, value.amount, difference.amount]),
    [
      ['190', '170000', '10000'],
      ['610', '16490', '-261'],
      ['800', '800', '-40'],
    ],
  );
  assert.deepEqual(built.difference, { amount: '9699', currency: 'NZD' });
});

test('a value too large for the books refuses the report', () => {
  const built = buildPosition([{ ...account, balance: 6_000_000_000_000_000_000n }], rates, 'NZD');
  assert.equal('refused' in built && built.refused[0]!.code, 'too_large');
});

test('the file has one row a balance, then the total difference', () => {
  const built = buildPosition([account], rates, 'NZD');
  assert.ok(!('refused' in built));
  const file = fxPositionCsv({ date: '2026-03-31', currency: 'NZD', ...built, unsettled: { count: 0, postings: [] }, closedThrough: null });
  assert.match(fxPositionCsv({ date: '2026-03-31', currency: 'NZD', ...built, unsettled: { count: 0, postings: [] }, closedThrough: '2026-03-31' }), /,the books are closed through 2026-03-31; an owner can open them again\r\n/);
  assert.deepEqual(file.split('\r\n'), [
    'kind,code,name,currency,balance,carried NZD,rate,quote,rate date,source,value NZD,difference NZD,note',
    'account,190,Dollars,USD,1000.00,1600.00,1.7,home_per_foreign,2026-03-30,typed,1700.00,100.00,',
    ',,Total,,,,,,,,,100.00,',
    '',
  ]);
});
