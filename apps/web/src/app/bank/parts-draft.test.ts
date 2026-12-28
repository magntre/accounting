import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comesBack, entered, mostParts, remaining, paidOutChange, sent, signedAs, restInLast, split, typedAmount, wireAmount } from './parts-draft.ts';

test('a typed amount is read with the decimals of the currency', () => {
  assert.equal(typedAmount(' 1,234.5 ', 2), 123450n);
  assert.equal(typedAmount('−0.05', 2), -5n);
  assert.equal(typedAmount('12.', 2), 1200n);
  assert.equal(typedAmount('7', 0), 7n);
  for (const text of ['', '1.234', '12,34', '1e3', '--1', '.5']) assert.equal(typedAmount(text, 2), undefined, text);
});

test('an amount goes on the wire as the text the books read', () => {
  assert.equal(wireAmount(-1250n, 2), '-12.50');
  assert.equal(wireAmount(5n, 3), '0.005');
  assert.equal(wireAmount(1200n, 0), '1200');
});

test('a typed amount goes the way of the line, and a minus the other way, for money in and out', () => {
  assert.equal(signedAs(-10000n, 2500n), -2500n);
  assert.equal(signedAs(-10000n, -2500n), 2500n);
  assert.equal(signedAs(10000n, 2500n), 2500n);
  assert.equal(signedAs(10000n, -2500n), -2500n);
  assert.deepEqual(sent(-10000n, [coded('110'), coded('-10')], 2, false), [
    { account: '6100', amount: '-110.00' },
    { account: '6100', amount: '10.00' },
  ]);
  assert.deepEqual(sent(10000n, [coded('110'), coded('-10')], 2, false), [
    { account: '6100', amount: '110.00' },
    { account: '6100', amount: '-10.00' },
  ]);
});

test('what is left of the line is unknown while a part cannot be read', () => {
  assert.equal(remaining(-10000n, [-2500n, -500n]), -7000n);
  assert.equal(remaining(-10000n, [-2500n, undefined]), undefined);
});

const coded = (amount: string, over: object = {}) => ({ ...entered(0n, 2), pays: { account: '6100' }, tax: 'standard', amount, ...over });

test('a split starts with what is left of the line, up to the most the books take', () => {
  const one = [entered(-10000n, 2)];
  assert.equal(one[0]!.amount, '-100.00');
  assert.equal(split(-10000n, [coded('25')], 2)[1]!.amount, '75.00');
  assert.equal(split(-10000n, [coded('150')], 2)[1]!.amount, '0.00');
  assert.equal(split(10000n, [coded('150')], 2)[1]!.amount, '0.00');
  assert.equal(split(-10000n, [coded('x')], 2)[1]!.amount, '0.00');
  const full = Array.from({ length: mostParts }, () => coded('1'));
  assert.equal(split(-10000n, full, 2), full);
});

test('parts are sent once they are whole, signed like the line', () => {
  const bill = { ...entered(0n, 2), pays: { document: 'b-1' }, amount: '40' };
  assert.deepEqual(sent(-10000n, [coded('60'), bill], 2, true), [
    { account: '6100', amount: '-60.00', tax: 'standard' },
    { document: 'b-1', amount: '-40.00' },
  ]);
  assert.deepEqual(sent(5000n, [coded('50', { reason: 'r', supplyInfo: 'held' })], 2, false), [{ account: '6100', amount: '50.00' }]);
});

test('what still stops a booking is named by its part and field', () => {
  assert.deepEqual(sent(-10000n, [entered(-10000n, 2)], 2, true), { row: 1, field: 'pays' });
  assert.deepEqual(sent(-10000n, [coded('100'), coded('0')], 2, true), { row: 2, field: 'amount' });
  assert.deepEqual(sent(-10000n, [coded('100', { tax: '' })], 2, true), { row: 1, field: 'tax' });
  assert.deepEqual(sent(-10000n, [coded('99.99')], 2, true), { left: 1n });
  assert.deepEqual(sent(-10000n, [coded('150')], 2, true), { left: -5000n });
  assert.deepEqual(sent(10000n, [coded('150')], 2, true), { left: -5000n });
});

test('amounts far past what a number holds keep every digit', () => {
  assert.equal(wireAmount(typedAmount('-90,071,992,547,409,931.23', 2)!, 2), '-90071992547409931.23');
});

test('a document in another currency also sends what it settles, the way the amount goes', () => {
  const part = { ...coded('165'), pays: { document: 'u', currency: 'USD' } };
  assert.deepEqual(sent(-16500n, [{ ...part, settles: '100' }], 2, true), [{ document: 'u', amount: '-165.00', settles: '-100.00' }]);
  assert.deepEqual(sent(16500n, [{ ...part, settles: '100' }], 2, true), [{ document: 'u', amount: '165.00', settles: '100.00' }]);
  for (const settles of ['100', '-100']) {
    const back = [{ ...part, amount: '200', settles: '120' }, { ...part, amount: '-35', settles }];
    assert.deepEqual(sent(-16500n, back, 2, true), [{ document: 'u', amount: '-200.00', settles: '-120.00' }, { document: 'u', amount: '35.00', settles: '100.00' }], settles);
  }
  for (const settles of ['', '0', 'x']) assert.deepEqual(sent(-16500n, [{ ...part, settles }], 2, true), { row: 1, field: 'settles' }, settles);
});

test('money comes back on a part when its signed amount is money in', () => {
  assert.deepEqual(
    [comesBack(11500n, '115.00', 2), comesBack(-11500n, '115.00', 2), comesBack(-10000n, '-15.00', 2), comesBack(90000n, '-100.00', 2), comesBack(11500n, '', 2)],
    [true, false, true, false, false],
  );
});

test('a payout of another currency sends what was taken, and the fee with its account and tax code only when there is one', () => {
  const gateway = { ...entered(131600n, 2), pays: { account: '620' }, payout: 'USD', taken: '1,000' };
  const holding = new Set(['620']);
  const read = (part: typeof gateway) => sent(131600n, [part], 2, true, holding);
  assert.deepEqual(read(gateway), [{ account: '620', amount: '1316.00', currency: 'USD', taken: '1000.00' }]);
  assert.deepEqual(read({ ...gateway, fee: '30', feeAccount: '404', tax: 'exempt' }), [
    { account: '620', amount: '1316.00', currency: 'USD', taken: '1000.00', fee: '30.00', feeAccount: '404', tax: 'exempt' },
  ]);
  assert.deepEqual(read({ ...gateway, payout: '' }), { row: 1, field: 'payout' });
  assert.deepEqual(read({ ...gateway, taken: '' }), { row: 1, field: 'taken' });
  assert.deepEqual(read({ ...gateway, taken: '-5' }), { row: 1, field: 'taken' });
  assert.deepEqual(read({ ...gateway, fee: 'x' }), { row: 1, field: 'fee' });
  assert.deepEqual(read({ ...gateway, fee: '30' }), { row: 1, field: 'feeAccount' });
  assert.deepEqual(read({ ...gateway, fee: '30', feeAccount: '404' }), { row: 1, field: 'tax' });
  assert.deepEqual(read({ ...gateway, fee: '30', feeAccount: '404', payout: 'home', tax: 'outside' }), [{ account: '620', amount: '1316.00', tax: 'outside' }]);
  assert.deepEqual(sent(131600n, [{ ...gateway, tax: 'outside' }], 2, true), [{ account: '620', amount: '1316.00', tax: 'outside' }]);
});

test('the tax code stays only while the payout stays in the home currency', () => {
  const cleared = { tax: '', reason: '', supplyInfo: '' };
  assert.deepEqual(paidOutChange('', 'home'), { payout: 'home' });
  assert.deepEqual(paidOutChange('', 'USD'), { payout: 'USD', ...cleared });
  assert.deepEqual(paidOutChange('USD', 'home'), { payout: 'home', ...cleared });
});

test('the last part takes what is left until someone types in it', () => {
  const part = (amount: string, typed?: boolean) => ({ ...entered(0n, 2), amount, ...(typed && { typed }) });
  const rest = (parts: ReturnType<typeof part>[]) => restInLast(-13800n, parts, 2).map(({ amount }) => amount);
  assert.deepEqual(rest([part('100', true), part('0.00')]), ['100', '38.00']);
  assert.deepEqual(rest([part('150', true), part('0.00')]), ['150', '0.00']);
  assert.deepEqual(rest([part('100', true), part('20', true)]), ['100', '20']);
  assert.deepEqual(rest([part('', true), part('38.00')]), ['', '38.00']);
  assert.deepEqual(rest([part('100', true)]), ['100']);
  assert.deepEqual(rest([part('100')]), ['138.00']);
});

test('a minus part comes only from typing: parts over the line leave nothing in the last one', () => {
  const part = (amount: string, typed?: boolean) => ({ ...entered(0n, 2), pays: { account: '400' }, amount, ...(typed && { typed }) });
  for (const line of [-10000n, 10000n]) {
    const parts = restInLast(line, [part('1000', true), part('0.00')], 2);
    assert.equal(parts.at(-1)!.amount, '0.00');
    assert.deepEqual(sent(line, parts, 2, true), { left: -90000n });
    assert.equal(restInLast(line, [part('-20', true), part('0.00')], 2).at(-1)!.amount, '120.00');
  }
});
