import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedAgain, codesFor, copied, difference, emptyLine, pickable, proposed, request, totals, typedSide, type DraftLine } from './journal-draft.ts';

const line = (key: number, patch: Partial<DraftLine> = {}): DraftLine => ({ ...emptyLine(key), ...patch });
const choices = {
  accounts: [
    { code: '6100', name: 'Rent', type: 'expense' as const, role: null },
    { code: '2200', name: 'GST', type: 'liability' as const, role: 'tax' as const },
    { code: '1200', name: 'Gateway', type: 'asset' as const, role: 'gateway_clearing' as const },
  ],
  taxCodes: [
    { code: 'standard_purchase', label: 'Standard', direction: 'purchase' as const, reasons: [], supplyInfo: true },
    { code: 'outside', label: 'Outside GST', direction: 'none' as const, reasons: [], supplyInfo: false },
  ],
};

test('a journal cannot pick the account for money held for customers', () => {
  const held = { code: '2220', name: 'Money held for customers', type: 'liability' as const, role: 'money_held' as const };
  assert.deepEqual(pickable([...choices.accounts, held]), choices.accounts);
});

test('typing on one side clears the other, clearing a field keeps it', () => {
  const debit = typedSide(line(0, { credit: '5.00' }), 'debit', '2');
  assert.deepEqual([debit.debit, debit.credit], ['2', '']);
  const emptied = typedSide(line(0, { credit: '5.00' }), 'debit', '');
  assert.deepEqual([emptied.debit, emptied.credit], ['', '5.00']);
});

test('totals and the difference count only what reads as an amount', () => {
  const lines = [line(0, { debit: '2,300.00' }), line(1, { credit: '2000' }), line(2, { credit: 'abc' })];
  assert.deepEqual(totals(lines, 2), { debit: 230000n, credit: 200000n });
  assert.match(difference(lines, 2), /^Line 3: write the amount/);
  assert.deepEqual(totals([line(0, { debit: '10' }), line(1, { debit: '-5' })], 2), { debit: 1000n, credit: 0n });
  assert.match(difference(lines.slice(0, 2), 2), /^Credits are 300\.00 short\./);
  assert.match(difference([line(0, { credit: '1.05' }), line(1, { debit: '1' })], 2), /^Debits are 0\.05 short\./);
  assert.equal(difference([line(0, { debit: '1' }), line(1, { credit: '1.00' })], 2), '');
});

test('a later empty line is offered the missing amount, the first and a filled one are left alone', () => {
  const lines = [line(0, { debit: '100.50' }), line(1)];
  assert.deepEqual(proposed(lines, 1, 2)[1], line(1, { credit: '100.50' }));
  assert.deepEqual(proposed([line(0), line(1, { credit: '7' })], 0, 2)[0], line(0));
  assert.deepEqual(proposed([line(0, { debit: '9' }), line(1, { credit: '4' })], 1, 2)[1], line(1, { credit: '4' }));
  assert.deepEqual(proposed([line(0), line(1, {})], 1, 2)[1], line(1));
});

test('the tax account takes only the code outside', () => {
  assert.deepEqual(codesFor(choices, '2200').map(({ code }) => code), ['outside', 'input_adjustment']);
  assert.equal(codesFor(choices, '6100').length, 2);
  assert.deepEqual(codesFor(choices, '1200').map(({ code }) => code), ['outside']);
  assert.deepEqual(codesFor({ ...choices, taxCodes: [] }, '2200'), []);
});

test('the request leaves out the empty lines at the end, keeps the line numbers and, when not registered, the codes', () => {
  const lines = [
    line(0, { account: '6100', debit: '1,000', tax: 'standard_purchase', supplyInfo: 'held' }),
    line(1, { account: '2200', credit: '1000.5', tax: 'outside' }),
    line(2),
  ];
  assert.deepEqual(request('id', '2026-03-31', 'Accrual', lines, true, 2).lines, [
    { account: '6100', side: 'debit', amount: '1000.00', tax: 'standard_purchase', supplyInfo: 'held' },
    { account: '2200', side: 'credit', amount: '1000.50', tax: 'outside' },
  ]);
  assert.deepEqual(request('id', '2026-03-31', 'Accrual', lines, false, 2).lines[0], { account: '6100', side: 'debit', amount: '1000.00' });
  assert.equal(request('id', '', '', [line(0, { account: '6100', debit: ' 1.234 ' })], true, 2).lines[0]?.amount, '1.234');
});

test('a written journal is copied back into the fields it was typed in', () => {
  const lines = copied([{ account: '6100', side: 'credit', amount: { amount: '5', currency: 'NZD' }, tax: 'outside' }], 2);
  assert.deepEqual(lines, [line(0, { account: '6100', credit: '0.05', tax: 'outside' })]);
});

test('an answer about a tax invoice is dropped when the line changes side, and kept otherwise', () => {
  const debit = { ...emptyLine(0), debit: '10', supplyInfo: 'held' };
  const answer = (before: DraftLine, after: DraftLine) => askedAgain([before], [after])[0]!.supplyInfo;
  assert.equal(answer(debit, typedSide(debit, 'debit', '12')), 'held');
  assert.equal(answer(debit, typedSide(debit, 'credit', '10')), '');
  assert.equal(answer({ ...debit, debit: '' }, typedSide(debit, 'credit', '1')), '');
  assert.equal(askedAgain([], [{ ...debit }])[0]!.supplyInfo, 'held');
});
