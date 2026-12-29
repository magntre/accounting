import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpenDocument } from '../bank/allocation.ts';
import { newZealand } from '../countries/nz/index.ts';
import { judgeSetOff, readSetOff, settlement } from './set-off.ts';

const owing = (gross: bigint, paid: bigint): OpenDocument => ({
  dueSinceIssue: false,
  supplied: '2025-04-01',
  id: 'bill',
  kind: 'bill',
  number: '1',
  currency: 'NZD',
  paid,
  lines: [{ taxRow: 'row', gross, tax: 0n, dueGross: 0n, dueTax: 0n, supplyInfo: null }],
});

test('a set-off is at most what the supplier owes and what is owing on the bill', () => {
  const code = (amount: bigint, bill: OpenDocument, from: OpenDocument) => judgeSetOff(amount, bill, from)?.refused[0]!.code;
  const credited = owing(92000n, 115000n);
  assert.equal(code(23000n, owing(57500n, 0n), credited), undefined);
  assert.equal(code(23001n, owing(57500n, 0n), credited), 'outstanding');
  assert.equal(code(11501n, owing(11500n, 0n), credited), 'outstanding');
  assert.equal(code(11500n, owing(11500n, 0n), credited), undefined);
  assert.equal(code(1n, owing(57500n, 57500n), credited), 'paid_already');
  assert.equal(code(1n, owing(57500n, 0n), owing(57500n, 57500n)), 'not_owed');
});

test('a set-off names a new id, a day, the credited bill and whole minor units', () => {
  const id = '3f7a2b90-6d1e-4a55-b3c8-1d9e4f6a7b33';
  const asked = { id, date: '2027-04-02', from: id, amount: '1' };
  assert.deepEqual(readSetOff(asked), asked);
  assert.equal(readSetOff({ ...asked, from: id.toUpperCase() }), undefined);
  for (const amount of ['0', '01', '2.30', '-1', '1234567890123456', 1]) {
    assert.equal(readSetOff({ ...asked, amount }), undefined);
  }
  assert.equal(readSetOff({ ...asked, from: 'bill' }), undefined);
  assert.equal(readSetOff({ ...asked, date: '2027-02-30' }), undefined);
  assert.equal(readSetOff(null), undefined);
});

const books = {
  terms: { currency: 'NZD', country: newZealand, registered: true },
  accounts: ['payable 800', 'tax 820', 'tax_pending 830', 'fx_clearing 630', 'fx_result 840'].map((each) => {
    const [role, code] = each.split(' ');
    return { id: code!, code: code!, role: role!, bank: false };
  }),
};
const abroad = (gross: bigint, tax: bigint, atHome: [bigint, bigint], paid = 0n, released = 0n): OpenDocument => ({
  ...owing(gross, paid),
  currency: 'USD',
  released,
  lines: [{
    taxRow: 'row', gross, tax, dueGross: 0n, dueTax: 0n, supplyInfo: 'held',
    home: { gross: atHome[0], tax: atHome[1], dueGross: 0n, dueTax: 0n },
  }],
});
const unclaimed = abroad(92000n, 12000n, [148000n, 19304n], 115000n, 185000n);
const creditedAbroad: OpenDocument = {
  ...unclaimed,
  lines: unclaimed.lines.map((line) => ({
    ...line, dueGross: 115000n, dueTax: 15000n, home: { ...line.home!, dueGross: 185000n, dueTax: 24130n },
  })),
};
const settled = (paying: OpenDocument, credited: OpenDocument, amount = 23000n, given = books) => {
  const result = settlement(given, paying, credited, amount);
  assert.ok(!('refused' in result), JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  return result.lines.map(({ account, side, amount, currency }) => `${side} ${account} ${amount} ${currency}`);
};

test('a set-off in another currency moves payable in it, claims tax at the rate of the bill and books the difference', () => {
  const within = ['debit 800 23000 USD', 'credit 830 5217 NZD', 'debit 820 5217 NZD', 'credit 800 23000 USD'];
  assert.deepEqual(settled(abroad(57500n, 7500n, [100000n, 13043n]), creditedAbroad), [
    ...within, 'debit 630 3000 NZD', 'credit 840 3000 NZD',
  ]);
  assert.deepEqual(settled(abroad(57500n, 7500n, [80000n, 10435n]), creditedAbroad).slice(4), [
    'credit 630 5000 NZD', 'debit 840 5000 NZD',
  ]);
  assert.deepEqual(settled(abroad(57500n, 7500n, [92500n, 12065n]), creditedAbroad), [
    'debit 800 23000 USD', 'credit 830 4826 NZD', 'debit 820 4826 NZD', 'credit 800 23000 USD',
  ]);
});

test('a set-off in another currency is refused without the home value or an account for the difference', () => {
  const refusal = (paying: OpenDocument, given = books, credited = creditedAbroad) => {
    const result = settlement(given, paying, credited, 23000n);
    return 'refused' in result ? result.refused[0]!.code : 'booked';
  };
  const bill = abroad(57500n, 7500n, [100000n, 13043n]);
  const without = (role: string) => ({ ...books, accounts: books.accounts.filter((each) => each.role !== role) });
  assert.equal(refusal(bill, without('fx_result')), 'no_role');
  assert.equal(refusal(bill, without('fx_clearing')), 'no_role');
  assert.equal(refusal({ ...bill, lines: [{ ...bill.lines[0]!, home: undefined }] }), 'not-built');
  const unvalued = { ...creditedAbroad, lines: [{ ...creditedAbroad.lines[0]!, home: undefined }] };
  assert.equal(refusal(bill, books, unvalued), 'not-built');
  const code = judgeSetOff(1n, { ...bill, currency: 'EUR' }, creditedAbroad)?.refused[0]!.code;
  assert.equal(code, 'not-built');
});
