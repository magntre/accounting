import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedClearing, fxCheckLines, mismatches } from './fx-check.ts';
import type { Held } from './fx-position.ts';

const held = (kind: Held['kind'], currency: string, balance: bigint, carried: bigint): Held => ({ kind, currency, balance, carried, code: '1', name: 'x' });

test('clearing holds the other side of what is held, less what is owed, and their carried values', () => {
  const expected = expectedClearing(
    [held('account', 'USD', 5000n, 10870n), held('receivable', 'USD', 6500n, 13000n), held('payable', 'EUR', 400n, 760n)],
    'NZD',
  );
  assert.deepEqual([...expected], [
    ['USD', -11500n],
    ['NZD', 23110n],
    ['EUR', 400n],
  ]);
});

test('only the currencies in which the ledger and the records differ are listed', () => {
  const records = new Map([
    ['USD', -11500n],
    ['NZD', 23110n],
  ]);
  const totals = [
    { currency: 'USD', debits: '0', credits: '11500' },
    { currency: 'NZD', debits: '23000', credits: '0' },
    { currency: 'EUR', debits: '1', credits: '1' },
  ];
  const found = mismatches(records, totals);
  assert.deepEqual(found, [{ currency: 'NZD', ledger: 23000n, records: 23110n }]);
  const unsettled = { count: 1, postings: [{ key: 'acc:bill/1/1', date: '2026-03-31', state: 'pending' as const, refusal: null }] };
  assert.deepEqual(fxCheckLines({ date: '2026-03-31', mismatches: found, repriced: [], unsettled }), [
    'clearing in NZD at 2026-03-31: the ledger has 230.00 NZD, the records expect 231.10 NZD',
    '1 postings up to 2026-03-31 are not booked, a difference may be theirs: acc:bill/1/1',
  ]);
});

test('agreement is said, and a corrected rate is listed beside it', () => {
  const repriced = [{ booking: 'invoice 7', currency: 'USD', date: '2026-03-02', used: '0.6 foreign_per_home', now: '0.61 foreign_per_home' }];
  assert.deepEqual(fxCheckLines({ date: '2026-03-31', mismatches: [], repriced, unsettled: { count: 0, postings: [] } }), [
    'the clearing account agrees with the records at 2026-03-31',
    'invoice 7 was booked at 0.6 foreign_per_home for USD on 2026-03-02, the table now has 0.61 foreign_per_home',
  ]);
});
