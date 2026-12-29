import assert from 'node:assert/strict';
import test from 'node:test';
import type { Account } from './opening-balances.ts';
import { bookedFigures, changesOf, judgeReason, movesIn, restingOnIt, typedFigures, type EntryLine } from './opening-correction.ts';

const account = (code: string, role: string | null = null): Account => ({ id: code, code, role, foreignCurrency: null, stopped: false });
const accounts = [account('100'), account('610', 'receivable'), account('620', 'gateway_clearing'), account('830', 'fx_clearing')];
const line = (entry: string, id: string, side: 'debit' | 'credit', amount: bigint, extra: Partial<EntryLine> = {}): EntryLine => ({
  entry,
  key: entry,
  added: false,
  held: null,
  account: id,
  role: accounts.find((one) => one.id === id)?.role ?? null,
  side,
  amount,
  currency: 'NZD',
  ...extra,
});

test('what is booked is netted by account and currency, a foreign row with its home value and without the clearing pair', () => {
  const figures = bookedFigures(
    [
      line('a', '100', 'debit', 500n),
      line('a', '620', 'debit', 1000n, { currency: 'USD', held: '1600' }),
      line('a', '830', 'credit', 1000n, { currency: 'USD', role: 'fx_clearing' }),
      line('a', '830', 'debit', 1600n, { role: 'fx_clearing' }),
      line('b', '100', 'credit', 200n, { added: true }),
    ],
    'NZD',
  );

  assert.deepEqual(figures, [
    { account: '100', currency: 'NZD', amount: 300n, value: 0n },
    { account: '620', currency: 'USD', amount: 1000n, value: 1600n },
  ]);
  const typed = typedFigures(
    [
      { account: '100', side: 'debit', amount: 300n },
      { account: '620', side: 'debit', amount: 1000n, currency: 'USD', held: { code: '620', home: 1500n } },
      { account: '830', side: 'credit', amount: 1000n, currency: 'USD' },
    ],
    accounts,
    'NZD',
  );
  assert.deepEqual(changesOf(figures, typed), [
    { account: '620', currency: 'USD', before: figures[1], after: { account: '620', currency: 'USD', amount: 1000n, value: 1500n } },
  ]);
  assert.deepEqual(changesOf(figures, figures), []);
  assert.deepEqual(changesOf([], figures)[0]!.before, { account: '100', currency: 'NZD', amount: 0n, value: 0n });
});

test('only an added entry with an unpaid GST line is a move, which stays standing', () => {
  const moved = line('moved', '100', 'debit', 1n, { added: true, role: 'tax_pending' });

  assert.deepEqual([...movesIn([moved, { ...moved, entry: 'first', added: false }, line('more', '100', 'debit', 1n, { added: true })])], ['moved']);
});

test('later entries are named once each, on an owed account only in the currency that changes', () => {
  const change = (id: string) => {
    const figure = { account: id, currency: 'USD', amount: 0n, value: 0n };
    return { account: id, currency: 'USD', before: figure, after: figure };
  };
  const later = (id: string, currency: string, date: string) => ({ account: id, currency, date, kind: 'bank line' });
  const found = restingOnIt(
    [change('610'), change('620')],
    [later('610', 'NZD', '2026-04-02'), later('620', 'NZD', '2026-04-03'), later('620', 'NZD', '2026-04-03')],
    accounts,
  );

  assert.deepEqual(found.map(({ value, on }) => [value, on]), [['620 bank line', '2026-04-03']]);
  const many = Array.from({ length: 9 }, (_, day) => later('610', 'USD', `2026-04-0${day + 1}`));
  assert.equal(restingOnIt([change('610')], many, accounts).length, 5);
});

test('a reason is kept trimmed, and must say something on one line', () => {
  assert.equal(judgeReason('  late bills '), 'late bills');
  assert.equal(judgeReason('x'.repeat(200)), 'x'.repeat(200));
  assert.equal(judgeReason('😀'.repeat(200)), '😀'.repeat(200));
  for (const reason of [undefined, 7, '   ', 'a\nb', 'x'.repeat(201)]) {
    const judged = judgeReason(reason);
    assert.equal(typeof judged === 'object' && judged.refused[0]!.code, 'bad_reason', String(reason));
  }
});
