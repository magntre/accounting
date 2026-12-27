import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Line } from './coding.ts';
import { exchange, pairProblem, type Exchange } from './conversion.ts';

const rate = { quoted: '1.8', quote: 'home_per_foreign', date: '2026-04-02', source: 'typed' } as const;
const books = { home: 'NZD', clearing: 'clearing', result: 'result' };
const side = (account: string, currency: string, amount: bigint) => ({ account, currency, amount });

function booked(given: Omit<Exchange, keyof typeof books> & Partial<typeof books>) {
  const exchanged = exchange({ ...books, ...given });
  assert.ok(!('refused' in exchanged), JSON.stringify(exchanged, (_, value) => String(value)));
  return {
    lines: exchanged.lines.map(({ account, side, amount, currency }) => `${account} ${side} ${amount} ${currency}`),
    movements: exchanged.movements.map(({ account, foreign, home, rate }) => `${account} ${foreign} ${home}${rate ? ' rated' : ''}`),
  };
}

test('foreign money sold for NZD gives up what it carried, and the difference is the gain', () => {
  const sold = { sold: side('usd', 'USD', 10_000n), bought: side('nzd', 'NZD', 17_000n) };
  assert.deepEqual(booked({ ...sold, released: 16_000n }), {
    lines: [
      'usd credit 10000 USD',
      'clearing debit 10000 USD',
      'clearing credit 16000 NZD',
      'nzd debit 17000 NZD',
      'result credit 1000 NZD',
    ],
    movements: ['usd -10000 -16000'],
  });
  assert.equal(booked({ ...sold, released: 17_500n }).lines.at(-1), 'result debit 500 NZD');
});

test('foreign money bought with NZD carries what was paid, with no gain', () => {
  assert.deepEqual(booked({ sold: side('nzd', 'NZD', 18_000n), bought: side('eur', 'EUR', 10_000n), result: undefined }), {
    lines: ['nzd credit 18000 NZD', 'eur debit 10000 EUR', 'clearing credit 10000 EUR', 'clearing debit 18000 NZD'],
    movements: ['eur 10000 18000'],
  });
});

test('one foreign currency for another is valued at the rate of the currency bought', () => {
  const given = {
    sold: side('usd', 'USD', 10_000n),
    bought: side('eur', 'EUR', 9_000n),
    released: 16_000n,
    rated: { value: 16_200n, rate },
  };
  assert.deepEqual(booked(given), {
    lines: [
      'usd credit 10000 USD',
      'clearing debit 10000 USD',
      'clearing credit 16000 NZD',
      'eur debit 9000 EUR',
      'clearing credit 9000 EUR',
      'clearing debit 16200 NZD',
      'result credit 200 NZD',
    ],
    movements: ['usd -10000 -16000', 'eur 9000 16200 rated'],
  });
  const lost = exchange({ ...books, ...given, result: undefined });
  assert.equal('refused' in lost && lost.refused[0].code, 'no_role');
  assert.equal('refused' in lost && lost.refused[0].value, 'fx_result');
});

test('a conversion is money out of one account and in to another of another currency, days apart at most', () => {
  const line = (account: string, currency: string, amount: string, date: string) =>
    ({ account, currency, amount, date }) as Line;
  const out = line('a', 'USD', '-100', '2026-04-01');
  const code = (into: Line, from = out, apart?: boolean) => pairProblem(from, into, apart)?.refused[0].code;
  assert.equal(code(line('b', 'NZD', '170', '2026-04-06')), undefined);
  assert.equal(code(line('b', 'NZD', '170', '2026-04-07')), 'apart');
  assert.equal(code(line('b', 'NZD', '170', '2026-03-26')), 'apart');
  assert.equal(code(line('b', 'NZD', '170', '2026-04-07'), out, true), undefined);
  assert.equal(code(line('b', 'NZD', '-170', '2026-04-01')), 'direction');
  assert.equal(code(line('b', 'NZD', '170', '2026-04-01'), line('a', 'USD', '100', '2026-04-01')), 'direction');
  assert.equal(code(line('a', 'NZD', '170', '2026-04-01')), 'same_account');
  assert.equal(code(line('b', 'USD', '100', '2026-04-01')), 'same_currency');
});
