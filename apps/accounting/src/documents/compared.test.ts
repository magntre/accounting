import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compared } from './compared.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const usd = (amount: string) => ({ amount, currency: 'USD' });

test('puts each side of the file beside the opening balances, a foreign currency also at its home value', () => {
  const foreign = [{ currency: 'USD', receivable: 100_00n, payable: 0n, receivableHome: 165_00n, payableHome: 0n }];
  const totals = { receivable: 1150_00n, payable: 230_00n, taxPending: 0n, foreign };
  const opening = { receivable: 1000_00n, payable: 230_00n, taxPending: 0n, foreign: [] };

  assert.deepEqual(compared({ totals, opening, currency: 'NZD' }), [
    { side: 'receivable', file: nzd('115000'), opening: nzd('100000'), difference: nzd('15000') },
    { side: 'payable', file: nzd('23000'), opening: nzd('23000'), difference: nzd('0') },
    {
      side: 'receivable',
      file: usd('10000'),
      opening: usd('0'),
      difference: usd('10000'),
      atHome: { file: nzd('16500'), opening: nzd('0'), difference: nzd('16500') },
    },
  ]);
});

test('shows a currency only the opening balances hold, and no row for a side with nothing', () => {
  const foreign = [{ currency: 'EUR', receivable: 0n, payable: 40_00n, receivableHome: 0n, payableHome: 80_00n }];
  const none = { receivable: 0n, payable: 0n, taxPending: 0n, foreign: [] };

  const rows = compared({ totals: none, opening: { ...none, foreign }, currency: 'NZD' });

  assert.deepEqual(rows.slice(2), [
    {
      side: 'payable',
      file: { amount: '0', currency: 'EUR' },
      opening: { amount: '4000', currency: 'EUR' },
      difference: { amount: '-4000', currency: 'EUR' },
      atHome: { file: nzd('0'), opening: nzd('8000'), difference: nzd('-8000') },
    },
  ]);
});

test('keeps a foreign side whose amounts cancel out but whose home values do not', () => {
  const none = { receivable: 0n, payable: 0n, taxPending: 0n, foreign: [] };
  const foreign = [{ currency: 'USD', receivable: 0n, payable: 0n, receivableHome: 15_00n, payableHome: 0n }];

  assert.deepEqual(compared({ totals: { ...none, foreign }, opening: none, currency: 'NZD' }).slice(2), [
    {
      side: 'receivable',
      file: usd('0'),
      opening: usd('0'),
      difference: usd('0'),
      atHome: { file: nzd('1500'), opening: nzd('0'), difference: nzd('1500') },
    },
  ]);
});
