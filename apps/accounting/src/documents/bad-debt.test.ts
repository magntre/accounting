import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeBadDebt, judgeRecovery, readBadDebt, readBadDebtPlan, writable, type WrittenOff } from './bad-debt.ts';
import type { Creditable, CreditableLine } from './credits.ts';

const line = (gross: bigint, tax: bigint, rest: Partial<CreditableLine> = {}): CreditableLine => ({
  account: 'sales', code: 'standard_sale', tax, gross, creditedTax: 0n, creditedGross: 0n, dueGross: gross, dueTax: tax, unheld: false, written: false, pending: false, ...rest,
});
const invoice = (lines: CreditableLine[], paid = 0n, rest: Partial<Creditable> = {}): Creditable => ({
  of: 'invoice', currency: 'NZD', home: 'NZD', date: '2026-10-26', paid, released: 0n, openItem: false, dueSinceIssue: true, lines, ...rest,
});
const written = (amount: bigint, held: Creditable, date = '2027-03-10') =>
  judgeBadDebt({ date, amount, account: 'bad' }, held, { today: '2027-04-01' });
const figures = (result: ReturnType<typeof written>) => {
  assert.ok(!('refused' in result));
  return result.map(({ line, account, net, tax, gross }) => [line, account, net, tax, gross]);
};
const refusal = (result: ReturnType<typeof written>) => ('refused' in result ? [result.refused[0].code, result.refused[0].value] : result);

test('IR375 page 36: Brent writes off all of a $115 invoice and takes back $15.00', () => {
  assert.deepEqual(figures(written(11500n, invoice([line(11500n, 1500n)]))), [[1, 'bad', 10000n, 1500n, 11500n]]);
});

test('IR375 page 36: of $6,005.57 with $602.57 GST the hotel writes off $1,000 and takes back $100.33', () => {
  assert.deepEqual(figures(written(100000n, invoice([line(600557n, 60257n)], 500557n))), [[1, 'bad', 89967n, 10033n, 100000n]]);
});

test('a part written off spreads over the lines and never takes back more than the formula', () => {
  const lines = [line(11500n, 1500n), line(10000n, 0n, { code: 'zero_sale' }), line(-1150n, -150n)];
  assert.deepEqual(figures(written(10000n, invoice(lines))), [
    [1, 'bad', 4914n, 737n, 5651n],
    [2, 'bad', 4914n, 0n, 4914n],
    [3, 'bad', -491n, -74n, -565n],
  ]);
});

test('on the payments basis the split is over what is unpaid and its GST not yet returned', () => {
  const held = invoice([line(23000n, 3000n, { dueGross: 11500n, dueTax: 1500n })], 11500n, { dueSinceIssue: false });
  assert.deepEqual(figures(written(5750n, held)), [[1, 'bad', 5000n, 750n, 5750n]]);
});

test('no more than is owed is written off, after what was paid or credited', () => {
  const held = invoice([line(23000n, 3000n, { creditedGross: 2300n, creditedTax: 300n })], 11500n);
  assert.deepEqual(refusal(written(9201n, held)), ['write_off_amount', '9200']);
  assert.deepEqual(refusal(written(0n, held)), ['write_off_amount', '9200']);
  assert.deepEqual(refusal(written(-1n, held)), ['write_off_amount', '9200']);
  assert.deepEqual(refusal(written(1n, invoice([line(11500n, 1500n)], 11500n))), ['write_off_amount', '0']);
});

test('a write-off is dated from the invoice to today, of a home currency invoice with its payments booked', () => {
  const held = invoice([line(11500n, 1500n)]);
  assert.equal(refusal(written(100n, held, '2026-10-25'))[0], 'write_off_date');
  assert.equal(refusal(written(100n, held, '2027-04-02'))[0], 'write_off_date');
  assert.equal(refusal(written(100n, invoice(held.lines, 0n, { currency: 'AUD' })))[0], 'not-built');
  assert.equal(refusal(written(100n, invoice([line(11500n, 1500n, { pending: true })])))[0], 'not_booked');
});

test('the whole of what is owed is written off from the invoice date to today, and nothing dated in the opened books', () => {
  const held = invoice([line(11500n, 1500n)], 2300n);
  assert.deepEqual(figures(written(9200n, held, '2026-10-26')), [[1, 'bad', 8000n, 1200n, 9200n]]);
  assert.deepEqual(figures(written(9200n, held, '2027-04-01')), [[1, 'bad', 8000n, 1200n, 9200n]]);
  const opened = judgeBadDebt({ date: '2026-10-31', amount: 100n, account: 'bad' }, held, { today: '2027-04-01', openedOn: '2026-10-31' });
  assert.equal(refusal(opened)[0], 'write_off_date');
});

const writtenOff = (...lines: [bigint, bigint][]): WrittenOff => ({
  date: '2027-03-10', currency: 'NZD', lines: lines.map(([gross, tax], index) => ({ line: index + 1, account: 'bad', gross, tax })),
});
const recovered = (amount: bigint, held: WrittenOff, date = '2027-06-01') => judgeRecovery({ date, amount }, held, { today: '2027-07-01' });

test('IR375 page 36: of $2,500 written off Manu recovers $1,600 and gives back $208.70', () => {
  assert.deepEqual(figures(recovered(160000n, writtenOff([250000n, 32609n]))), [[1, 'bad', -139130n, -20870n, -160000n]]);
});

test('what is recovered in parts adds up to what was written off, GST included', () => {
  assert.deepEqual(figures(recovered(30000n, writtenOff([90000n, 11739n]))), [[1, 'bad', -26087n, -3913n, -30000n]]);
  assert.deepEqual(figures(recovered(60000n, writtenOff([60000n, 7826n]))), [[1, 'bad', -52174n, -7826n, -60000n]]);
});

test('a recovery spreads over the written off lines, a discount line with them', () => {
  assert.deepEqual(figures(recovered(5000n, writtenOff([5651n, 737n], [4914n, 0n], [-565n, -74n]))), [
    [1, 'bad', -2457n, -369n, -2826n],
    [2, 'bad', -2457n, 0n, -2457n],
    [3, 'bad', 246n, 37n, 283n],
  ]);
});

test('a recovery splits the same way when a discount line comes first', () => {
  assert.deepEqual(figures(recovered(5000n, writtenOff([-565n, -74n], [5651n, 737n], [4914n, 0n]))), [
    [1, 'bad', 246n, 37n, 283n],
    [2, 'bad', -2457n, -369n, -2826n],
    [3, 'bad', -2457n, 0n, -2457n],
  ]);
});

test('no more than is left of the write-off is recovered, from its date to today', () => {
  const held = writtenOff([10000n, 1304n]);
  assert.deepEqual(refusal(recovered(10001n, held)), ['recovery_amount', '10000']);
  assert.deepEqual(refusal(recovered(0n, held)), ['recovery_amount', '10000']);
  assert.equal(refusal(recovered(1n, held, '2027-03-09'))[0], 'recovery_date');
  assert.equal(refusal(recovered(1n, held, '2027-07-02'))[0], 'recovery_date');
  assert.deepEqual(figures(recovered(10000n, held, '2027-03-10')), [[1, 'bad', -8696n, -1304n, -10000n]]);
});

test('what can be written off is what is owed, less nothing on the invoice basis and the paid part on the payments basis', () => {
  const lines = [line(23000n, 3000n, { dueGross: 11500n, dueTax: 1500n })];
  assert.equal(writable({ paid: 11500n, lines, dueSinceIssue: false }).most, 11500n);
  assert.equal(writable({ paid: 11500n, lines, dueSinceIssue: false }).whole.gross, 11500n);
  assert.equal(writable({ paid: 20000n, lines, dueSinceIssue: true }).most, 3000n);
});

test('a line credited for more than was unpaid on it is refused rather than split below nothing', () => {
  const held = invoice([
    line(11500n, 1500n, { creditedGross: 8000n, creditedTax: 1043n, dueGross: 5750n, dueTax: 750n }),
    line(5000n, 652n, { dueGross: 2500n, dueTax: 326n }),
  ], 8250n, { dueSinceIssue: false });
  assert.equal(refusal(written(250n, held))[0], 'not-built');
  assert.equal(writable(held).overCredited, true);
});

test('a preview may leave the amount out to take all that is owed, and saving may not', () => {
  const account = '470';
  const id = '00000000-0000-4000-8000-000000000002';
  const asked = { date: '2026-12-01', account };
  assert.deepEqual(readBadDebtPlan(asked), asked);
  assert.deepEqual(readBadDebt({ ...asked, id, amount: '500', reason: 'gone' }), { ...asked, id, amount: 500n, reason: 'gone' });
  for (const wrong of [{ ...asked, amount: '0' }, { ...asked, amount: 500 }, { ...asked, date: '1 Dec' }, { ...asked, account: 'x'.repeat(21) }]) {
    assert.equal(readBadDebtPlan(wrong), undefined);
  }
  assert.equal(readBadDebt({ ...asked, id, reason: 'gone' }), undefined);
  for (const wrong of [{ reason: '' }, { reason: 'x'.repeat(501) }, { id: '1' }, { amount: '0500' }, { amount: '1'.repeat(16) }]) {
    assert.equal(readBadDebt({ ...asked, id, amount: '500', reason: 'gone', ...wrong }), undefined);
  }
});

const valued = (gross: bigint, tax: bigint, home: [bigint, bigint], rest: Partial<CreditableLine> = {}) =>
  line(gross, tax, { home: { gross: home[0], tax: home[1], creditedGross: 0n, creditedTax: 0n, dueGross: home[0], dueTax: home[1] }, ...rest });
const foreign = (lines: CreditableLine[]) => invoice(lines, 0n, { currency: 'USD' });
const inBoth = (result: ReturnType<typeof written>) => {
  assert.ok(!('refused' in result));
  return result.map(({ gross, tax, home }) => [gross, tax, home!.gross, home!.tax]);
};

test('a part written off a USD invoice takes the same part of what the books carry', () => {
  assert.deepEqual(inBoth(written(57500n, foreign([valued(115000n, 15000n, [184000n, 24000n])]))), [[57500n, 7500n, 92000n, 12000n]]);
});

test('a discount line of a USD invoice comes off in both currencies', () => {
  const lines = [valued(115000n, 15000n, [184000n, 24000n]), valued(-23000n, -3000n, [-36800n, -4800n])];
  assert.deepEqual(inBoth(written(92000n, foreign(lines))), [
    [115000n, 15000n, 184000n, 24000n],
    [-23000n, -3000n, -36800n, -4800n],
  ]);
});

test('a recovery of a USD write-off gives back the same part of its value in the books', () => {
  const held: WrittenOff = { date: '2027-03-10', currency: 'USD', lines: [{ line: 1, account: 'bad', gross: 34500n, tax: 4500n, home: { gross: 55200n, tax: 7200n } }] };
  const half = recovered(17250n, held);
  assert.ok(!('refused' in half));
  assert.deepEqual(half.map(({ gross, tax, home }) => [gross, tax, home]), [[-17250n, -2250n, { net: -24000n, tax: -3600n, gross: -27600n }]]);
});


test('a part paid discount line of a USD invoice gives up the same part of what is unpaid', () => {
  const half = (home: [bigint, bigint]) => ({ gross: home[0], tax: home[1], creditedGross: 0n, creditedTax: 0n, dueGross: home[0] / 2n, dueTax: home[1] / 2n });
  const lines = [
    line(115000n, 15000n, { dueGross: 57500n, dueTax: 7500n, home: half([184000n, 24000n]) }),
    line(-23000n, -3000n, { dueGross: -11500n, dueTax: -1500n, home: half([-36800n, -4800n]) }),
  ];
  const held = invoice(lines, 46000n, { currency: 'USD', released: 73600n, dueSinceIssue: false });
  assert.deepEqual(inBoth(written(23000n, held)), [[28750n, 3750n, 46000n, 6000n], [-5750n, -750n, -9200n, -1200n]]);
});

test('a line with GST left to return and nothing left unpaid on it does not stop a write-off', () => {
  const lines = [
    line(10000n, 0n, { dueGross: 0n, home: { gross: 16000n, tax: 0n, creditedGross: 0n, creditedTax: 0n, dueGross: 0n, dueTax: 0n } }),
    line(5750n, 750n, { dueTax: 749n, home: { gross: 9200n, tax: 1200n, creditedGross: 0n, creditedTax: 0n, dueGross: 9200n, dueTax: 1199n } }),
  ];
  const held = invoice(lines, 5750n, { currency: 'USD', released: 9200n, dueSinceIssue: false });
  assert.deepEqual(inBoth(written(10000n, held)), [[10000n, 0n, 16000n, 0n], [0n, 1n, 0n, 0n]]);
});

test('a cent of value on a line too small to recover from goes with a line that is recovered from', () => {
  const each = (line: number, home: bigint) => ({ line, account: 'bad', gross: 100n, tax: 0n, home: { gross: home, tax: 0n } });
  const back = recovered(1n, { date: '2027-03-10', currency: 'USD', lines: [each(1, 90n), each(2, 210n)] });
  assert.ok(!('refused' in back));
  assert.deepEqual(back.map(({ line, gross, home }) => [line, gross, home!.gross]), [[1, -1n, -2n]]);
});
