import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paidInPart } from '../countries/nz/tax.ts';
import { adjustedAtHome, closingGst, creditable, entriesOf, freed, owedBack, judgeCredit, readCredit, readCreditPlan, type Creditable, type CreditableLine } from './credits.ts';

const line = (rest: Partial<CreditableLine> = {}): CreditableLine => ({
  account: 'sales',
  code: 'standard_sale',
  tax: 15000n,
  gross: 115000n,
  creditedTax: 0n,
  creditedGross: 0n,
  dueGross: 0n,
  dueTax: 0n,
  unheld: false, written: false, pending: false,
  ...rest,
});
const invoice = (rest: Partial<Creditable> = {}): Creditable => ({
  of: 'invoice',
  currency: 'NZD',
  home: 'NZD',
  date: '2026-07-01',
  paid: 0n,
  released: 0n,
  openItem: false,
  dueSinceIssue: false,
  lines: [line()],
  ...rest,
});
const when = { date: '2026-07-10', openedOn: '2026-03-31', today: '2026-08-10', spread: paidInPart };
const credit = (gross: bigint, held = invoice(), given: Parameters<typeof judgeCredit>[2] = when) => judgeCredit([{ line: 1, gross }], held, given);
const refusedAs = (result: ReturnType<typeof judgeCredit>) => ('refused' in result ? result.refused[0].code : undefined);

function closed(held: Creditable, wanted: { line: number; gross: bigint }[]) {
  const judged = judgeCredit(wanted, held, when);
  assert.ok(!('refused' in judged), 'refused' in judged ? judged.refused[0].message : '');
  const spread = freed(held, judged, paidInPart);
  assert.ok(!('refused' in spread));
  return { judged, ...adjustedAtHome(held, judged, spread) };
}
const closingRows = (held: Creditable, wanted: { line: number; gross: bigint }[]) =>
  closed(held, wanted).closing.map(({ line, tax, gross }) => [line, tax, gross]);

test('a credit takes its share of the tax of the line', () => {
  assert.deepEqual(credit(23000n), [{ line: 1, account: 'sales', net: 20000n, tax: 3000n, gross: 23000n, excess: 0n }]);
  assert.deepEqual(credit(115000n), [{ line: 1, account: 'sales', net: 100000n, tax: 15000n, gross: 115000n, excess: 0n }]);
});

test('a bill says why a credit is refused in its own words', () => {
  const bill = invoice({ of: 'bill', paid: 46000n, lines: [line({ dueGross: 46000n, dueTax: 6000n })] });
  const said = (result: ReturnType<typeof judgeCredit>) => ('refused' in result ? result.refused[0].message : '');
  assert.match(said(credit(115001n, bill)), /at most 1,?150\.00/);
  assert.equal(said(credit(115000n, bill)), '');
  assert.match(said(credit(100n, bill, { ...when, date: '2026-06-30' })), /bill date/);
  assert.match(said(judgeCredit([{ line: 2, gross: 1n }], bill, when)), /the bill has no line 2/);
});

test('more than an open item held is money paid before the books started', () => {
  const open = invoice({ of: 'bill', openItem: true, lines: [line({ creditedGross: 23000n })] });
  assert.equal(refusedAs(credit(115000n, open)), 'credit_amount');
  assert.equal(refusedAs(credit(115001n, open)), 'credit_opening');
  assert.equal(refusedAs(credit(115001n, { ...open, openItem: false })), 'credit_amount');
  assert.equal(refusedAs(credit(115001n, invoice({ openItem: true, lines: [line({ gross: 0n })] }))), 'credit_amount');
});

test('a credit of money paid on a bill gives back what was claimed beyond the tax that is left', () => {
  const after = (paid: bigint, dueTax: bigint) => {
    const bill = invoice({ of: 'bill', paid, lines: [line({ dueGross: paid, dueTax })] });
    const made = credit(23000n, bill);
    assert.ok(!('refused' in made));
    return [made[0]!.tax, made[0]!.excess];
  };
  assert.deepEqual(after(40000n, 5217n), [3000n, 0n]);
  assert.deepEqual(after(100000n, 13043n), [3000n, 1043n]);
  assert.deepEqual(after(115000n, 15000n), [3000n, 3000n]);
});

type Share = { gross: bigint; tax: bigint; excess: bigint };

test('money a credit frees on a bill pays the lines still unpaid, and their tax is claimed', () => {
  const zero = { code: 'zero_purchase', tax: 0n, gross: 100000n };
  const exempt = { code: 'outside', tax: 0n, gross: 5000n };
  const odd = { tax: 1307n, gross: 10019n };
  const cases = [
    { lines: [{}, {}], paid: [23000n, 23000n], gross: 92000n, moves: [] },
    { lines: [{}, zero, exempt, {}], paid: [50001n, 43480n, 2174n, 50001n], gross: 90000n, moves: ['2 11364 0', '3 568 0', '4 13069 1705'] },
    { lines: [zero, {}], paid: [50000n, 57500n], gross: 80000n, moves: ['2 30000 3913'] },
    { lines: [odd, odd, odd], paid: [3333n, 3334n, 3333n], gross: 9999n, moves: ['2 1656 216', '3 1657 216'] },
    { lines: [{}, {}], paid: [115000n, 40000n], gross: 115000n, moves: ['2 75000 9783'] },
  ];
  for (const { lines, paid, gross, moves } of cases) {
    const held = lines.map((rest, index) => {
      const each = line(rest);
      const dueGross = paid[index]!;
      return { ...each, dueGross, dueTax: (2n * each.tax * dueGross + each.gross) / (2n * each.gross) };
    });
    const bill = invoice({ of: 'bill', paid: paid.reduce((sum, each) => sum + each, 0n), lines: held });
    const made = judgeCredit([{ line: 1, gross }], bill, when);
    assert.ok(!('refused' in made), JSON.stringify(made, (_, value) => String(value)));
    const moved = freed(bill, made, paidInPart);
    assert.ok(!('refused' in moved));
    assert.deepEqual(moved.map((due) => `${due.line} ${due.gross} ${due.tax}`), moves);
    let money = 0n;
    for (const [index, each] of held.entries()) {
      const taken: Share = index === 0 ? made[0]! : { gross: 0n, tax: 0n, excess: 0n };
      const extra: Pick<Share, 'gross' | 'tax'> = moved.find((due) => due.line === index + 1) ?? { gross: 0n, tax: 0n };
      const holds = each.gross - taken.gross;
      const covered = (each.dueGross > holds ? holds : each.dueGross) + extra.gross;
      const claimable = (2n * (each.tax - taken.tax) * covered + holds) / (2n * holds || 1n);
      assert.equal(each.dueTax - taken.excess + extra.tax, holds ? claimable : 0n);
      money += covered;
    }
    const left = held.reduce((sum, each) => sum + each.gross, 0n) - gross;
    assert.equal(money, bill.paid < left ? bill.paid : left);
  }
});

test('money moves from a line only once the books have the payment that claimed its tax', () => {
  const lines = [line({ dueGross: 23000n, dueTax: 3000n, pending: true }), line({ dueGross: 23000n, dueTax: 3000n })];
  const bill = invoice({ of: 'bill', paid: 46000n, lines });
  assert.equal(refusedAs(judgeCredit([{ line: 1, gross: 103500n }], bill, when)), 'not_booked');
});

test('a bill takes no credit of money paid while the tax paid cannot be claimed or has not been booked', () => {
  const two = invoice({ of: 'bill', paid: 100000n, lines: [line(), line()] });
  const both = (second: bigint) => judgeCredit([{ line: 1, gross: 115000n }, { line: 2, gross: second }], two, when);
  assert.ok(!('refused' in both(14000n)));
  assert.equal(refusedAs(both(115001n)), 'credit_amount');
  const part = invoice({ of: 'bill', paid: 46000n, lines: [line({ dueGross: 46000n, dueTax: 6000n }), line()] });
  const paid = (rest: Partial<CreditableLine>) =>
    invoice({ of: 'bill', paid: 115000n, lines: [line({ dueGross: 115000n, dueTax: 15000n, ...rest })] });
  assert.ok(!('refused' in credit(23000n, paid({}))));
  assert.ok(!('refused' in credit(23000n, paid({ unheld: true }))));
  assert.equal(refusedAs(credit(23000n, paid({ written: true }))), 'not-built');
  const waiting = invoice({ of: 'bill', paid: 115000n, lines: [line({ dueGross: 115000n, dueTax: 15000n, pending: true })] });
  assert.equal(refusedAs(credit(23000n, waiting)), 'not_booked');
});

test('a zero-rated line is credited without tax', () => {
  const zero = invoice({ lines: [line({ tax: 0n, gross: 50000n })] });
  assert.deepEqual(credit(10000n, zero), [{ line: 1, account: 'sales', net: 10000n, tax: 0n, gross: 10000n, excess: 0n }]);
});

test('credits of one line round on what is left, so their tax adds up to the line', () => {
  const small = line({ tax: 13n, gross: 100n });
  let held = small;
  const taxes = [33n, 33n, 34n].map((gross) => {
    const made = credit(gross, invoice({ lines: [held] }));
    assert.ok(!('refused' in made));
    held = { ...held, creditedGross: held.creditedGross + gross, creditedTax: held.creditedTax + made[0]!.tax };
    return made[0]!.tax;
  });
  assert.equal(taxes.reduce((sum, tax) => sum + tax, 0n), 13n);
});

test('a part paid invoice takes a credit of the whole line, past what is still owed', () => {
  const part = invoice({ paid: 46000n, lines: [line({ dueGross: 46000n, dueTax: 6000n })] });
  assert.deepEqual(credit(69000n, part), [{ line: 1, account: 'sales', net: 60000n, tax: 9000n, gross: 69000n, excess: 0n }]);
  assert.ok(!('refused' in credit(115000n, part)));
  assert.equal(refusedAs(credit(115001n, part)), 'credit_amount');
});

test('a credit never takes tax that is already due', () => {
  const small = invoice({ paid: 2n, lines: [line({ tax: 1n, gross: 4n, dueGross: 2n, dueTax: 1n })] });
  assert.deepEqual(credit(2n, small), [{ line: 1, account: 'sales', net: 2n, tax: 0n, gross: 2n, excess: 0n }]);
});

test('a line takes no more than it holds after earlier credits', () => {
  const credited = invoice({ lines: [line({ creditedGross: 115000n, creditedTax: 15000n })] });
  assert.equal(refusedAs(credit(1n, credited)), 'credit_amount');
  assert.equal(refusedAs(credit(0n)), 'credit_amount');
  assert.equal(refusedAs(credit(-1n)), 'credit_amount');
});

test('a refused amount names its line and the most it takes', () => {
  const refusal = credit(115001n);
  assert.ok('refused' in refusal);
  assert.deepEqual([refusal.refused[0].row, refusal.refused[0].value], [1, '115000']);
});

test('a credit note is dated between the invoice, the opening date and today', () => {
  const on = (date: string, openedOn = '2026-03-31') => refusedAs(credit(100n, invoice(), { ...when, date, openedOn }));
  assert.equal(on('2026-06-30'), 'credit_date');
  assert.equal(on('2026-08-11'), 'credit_date');
  assert.equal(on('2026-07-10', '2026-07-10'), 'credit_date');
  assert.equal(on('2026-07-01'), undefined);
});

test('only a supplier’s credit is received on a later day, not before its date or after today', () => {
  const on = (received: string, of: 'bill' | 'invoice' = 'bill') => refusedAs(credit(100n, invoice({ of }), { ...when, received }));
  assert.equal(on('2026-07-09'), 'received_date');
  assert.equal(on('2026-08-11'), 'received_date');
  assert.equal(on('2026-07-10', 'invoice'), 'received_date');
  assert.equal(on('2026-07-10'), undefined);
  assert.equal(on('2026-08-10'), undefined);
});

test('an invoice with no home value, a line that is not there and a line named twice are refused', () => {
  assert.equal(refusedAs(credit(100n, invoice({ currency: 'AUD' }))), 'not-built');
  for (const wanted of [[{ line: 2, gross: 1n }], [{ line: 1, gross: 1n }, { line: 1, gross: 1n }]]) {
    const result = judgeCredit(wanted, invoice(), when);
    assert.ok('refused' in result);
    assert.deepEqual([result.refused[0].code, result.refused[0].row], ['credit_lines', wanted[0]!.line]);
  }
});

test('a credit of money already paid takes the rest of the tax, to be given back by a refund', () => {
  const paid = invoice({ paid: 115000n, lines: [line({ dueGross: 115000n, dueTax: 15000n })] });
  assert.deepEqual(credit(23000n, paid), [{ line: 1, account: 'sales', net: 20000n, tax: 3000n, gross: 23000n, excess: 0n }]);
  const part = invoice({ paid: 46000n, lines: [line({ dueGross: 46000n, dueTax: 6000n })] });
  assert.deepEqual(credit(92000n, part), [{ line: 1, account: 'sales', net: 80000n, tax: 12000n, gross: 92000n, excess: 0n }]);
  assert.equal(refusedAs(credit(115001n, part)), 'credit_amount');
});

test('a second credit that passes what is unpaid ends with the tax of the whole line', () => {
  const after = line({ creditedGross: 46000n, creditedTax: 6000n, dueGross: 46000n, dueTax: 6000n });
  const second = credit(69000n, invoice({ paid: 46000n, lines: [after] }));
  assert.deepEqual(second, [{ line: 1, account: 'sales', net: 60000n, tax: 9000n, gross: 69000n, excess: 0n }]);
});

test('a whole line is credited on a part paid invoice, the books left to count what is kept', () => {
  const half = { dueGross: 57500n, dueTax: 7500n };
  const zero = { tax: 0n, dueTax: 0n };
  const paid = (second: Partial<CreditableLine>) =>
    invoice({ paid: 115000n, lines: [line(half), line({ ...half, ...second })] });
  const whole = (held: Creditable) => judgeCredit([{ line: 2, gross: 115000n }], held, when);
  assert.ok(!('refused' in whole(paid({}))));
  const mixed = invoice({ paid: 115000n, lines: [line({ ...half, ...zero, code: 'zero_sale' }), line(half)] });
  assert.deepEqual(closingRows(mixed, [{ line: 2, gross: 115000n }]), [[1, 0n, 57500n], [2, -7500n, -57500n]]);
  const rounded = line({ gross: 100n, tax: 13n, dueGross: 50n, dueTax: 6n });
  const cent = invoice({ paid: 100n, lines: [rounded, rounded] });
  assert.deepEqual(closingRows(cent, [{ line: 2, gross: 100n }]), [[1, 7n, 50n], [2, -6n, -50n]]);
  const discounted = [line(), line({ code: 'zero_sale', gross: 30000n, tax: 0n }), line({ gross: -11500n, tax: -1500n })];
  const sent = invoice({ lines: discounted });
  const matched = [{ line: 1, gross: 103500n }, { line: 2, gross: 30000n }];
  assert.deepEqual(closingRows(sent, matched), [[1, 1500n, 11500n], [3, -1500n, -11500n]]);
  const oneCode = invoice({ lines: [line(), line({ gross: 23000n, tax: 3000n }), discounted[2]!] });
  const cancelled = countedPerCode(oneCode, [{ line: 1, gross: 115000n }, { line: 2, gross: 11500n }]);
  assert.ok(Object.keys(cancelled).length);
  for (const { counted, kept } of Object.values(cancelled)) assert.deepEqual(counted, kept);
  const untaxed = (code: string) => line({ code, tax: 0n, gross: 100000n, dueGross: 50000n });
  const untaxedPair = invoice({ paid: 100000n, lines: [untaxed('zero_sale'), untaxed('exempt')] });
  assert.deepEqual(closingRows(untaxedPair, [{ line: 2, gross: 100000n }]), [[1, 0n, 50000n], [2, 0n, -50000n]]);
  assert.deepEqual(closingGst(closed(untaxedPair, [{ line: 2, gross: 100000n }]), untaxedPair.lines), { tax: 0n, box: true });
});

test('the credits under one tax code never pass what the document holds under it, discounts included', () => {
  const off = line({ gross: -11500n, tax: -1500n });
  const zero = line({ code: 'zero_rated', gross: 50000n, tax: 0n });
  const said = (result: ReturnType<typeof judgeCredit>) =>
    'refused' in result ? result.refused.map(({ code, row, value }) => [code, row, value]) : 'taken';
  for (const kind of ['invoice', 'bill'] as const) {
    const sent = invoice({ of: kind, paid: 50000n, lines: [line(), off, zero] });
    assert.equal(creditable(sent), true);
    assert.deepEqual(said(credit(115000n, sent)), [['credit_discount', 1, '103500'], ['discount', undefined, '11500']]);
    assert.deepEqual(said(credit(120000n, sent))[0], ['credit_discount', 1, '103500']);
    assert.equal(said(judgeCredit([{ line: 1, gross: 103500n }, { line: 3, gross: 50000n }], sent, when)), 'taken');
    const once = invoice({ of: kind, lines: [line({ creditedGross: 60000n, creditedTax: 7826n }), off, zero] });
    assert.deepEqual(said(credit(43501n, once))[0], ['credit_discount', 1, '43500']);
    assert.equal(said(credit(43500n, once)), 'taken');
  }
  const two = invoice({ lines: [line(), line({ gross: 50000n, tax: 6522n }), off] });
  assert.deepEqual(said(judgeCredit([{ line: 1, gross: 115000n }, { line: 2, gross: 50000n }], two, when))[0], ['credit_discount', 2, '38500']);
  const full = invoice({ lines: [line({ creditedGross: 103500n, creditedTax: 13500n }), off] });
  assert.deepEqual(said(credit(1n, full))[0], ['credit_discount', 1, '0']);
  assert.equal(creditable(full), false);
  const across = invoice({ lines: [line(), line({ code: 'zero_rated', gross: -11500n, tax: 0n })] });
  assert.deepEqual(said(credit(115000n, across))[0], ['credit_discount', 1, '103500']);
});

test('a request is read only when every part of it is written as asked', () => {
  const given = { id: '6f1c0f2e-9d5e-4f0f-8a57-1f2f0b7a1c11', number: 'CN-1', date: '2026-07-10', reason: 'Returned', lines: [{ line: 1, gross: '2300' }] };
  assert.deepEqual(readCredit(given), given);
  assert.deepEqual(readCredit({ ...given, received: '2026-07-11' }), { ...given, received: '2026-07-11' });
  for (const wrong of [{ id: 'x' }, { number: '' }, { reason: 1 }, { date: '10/07/2026' }, { received: '11/07/2026' }, { received: null }, { lines: [{ line: 0, gross: '1' }] }, { lines: [{ line: 1, gross: 23 }] }, { lines: [{ line: 1, gross: '0' }] }, { lines: [{ line: 1, gross: '023' }] }, { lines: [{ line: 1, gross: '1'.repeat(16) }] }]) {
    assert.equal(readCredit({ ...given, ...wrong }), undefined);
  }
});

test('an invoice can be credited while a line holds something, and owes money back once paid past what it holds', () => {
  assert.ok(creditable(invoice()));
  assert.ok(!creditable(invoice({ currency: 'AUD' })));
  assert.ok(!creditable(invoice({ lines: [line({ creditedGross: 115000n })] })));
  assert.ok(creditable(invoice({ paid: 115000n, lines: [line({ dueGross: 115000n, dueTax: 15000n })] })));
  const credited = [line({ creditedGross: 23000n })];
  assert.ok(owedBack(invoice({ paid: 115000n, lines: credited })));
  assert.ok(!owedBack(invoice({ paid: 92000n, lines: credited })));
  assert.ok(!owedBack(invoice({ currency: 'AUD', paid: 115000n, lines: credited })));
  assert.ok(!owedBack(invoice({ of: 'bill', paid: 115000n, lines: credited })));
  const bill = (paid: bigint, dueGross = 0n) => creditable(invoice({ of: 'bill', paid, lines: [line({ dueGross })] }));
  assert.ok(bill(0n));
  assert.ok(bill(50000n, 50000n));
  assert.ok(bill(115000n, 115000n));
  assert.ok(!creditable(invoice({ of: 'bill', lines: [line({ creditedGross: 115000n })] })));
});

const valued = (gross: bigint, tax: bigint, home: bigint, homeTax: bigint, rest: Partial<CreditableLine> = {}) =>
  line({ gross, tax, home: { gross: home, tax: homeTax, creditedGross: 0n, creditedTax: 0n, dueGross: 0n, dueTax: 0n }, ...rest });
const abroad = (rest: Partial<Creditable> = {}) =>
  invoice({ currency: 'USD', released: 0n, lines: [valued(23000n, 3000n, 38333n, 5000n)], ...rest });

test('a foreign credit takes the value the invoice was booked at, in proportion to what is unpaid', () => {
  assert.deepEqual(credit(6900n, abroad()), [
    { line: 1, account: 'sales', net: 6000n, tax: 900n, gross: 6900n, excess: 0n, home: { net: 10000n, tax: 1500n, gross: 11500n } },
  ]);
  assert.ok(creditable(abroad({ paid: 23000n })));
  const spent = valued(23000n, 3000n, 38333n, 5000n, { creditedGross: 23000n });
  assert.ok(!creditable(abroad({ lines: [spent] })));
  assert.equal(refusedAs(credit(23001n, abroad({ paid: 16100n }))), 'credit_amount');
});

test('a foreign credit of money already paid takes the whole line at the rate of the document', () => {
  const collected = { gross: 38333n, tax: 5000n, creditedGross: 0n, creditedTax: 0n, dueGross: 26833n, dueTax: 3500n };
  const held = line({ gross: 23000n, tax: 3000n, dueGross: 16100n, dueTax: 2100n, home: collected });
  const paid = abroad({ paid: 16100n, released: 26833n, lines: [held] });
  const made = (gross: bigint) => {
    const result = credit(gross, paid);
    assert.ok(!('refused' in result));
    return [result[0]!.tax, result[0]!.home!.gross, result[0]!.home!.tax];
  };
  assert.deepEqual(made(6900n), [900n, 11500n, 1500n]);
  assert.deepEqual(made(11500n), [1500n, 19166n, 2500n]);
  assert.deepEqual(made(23000n), [3000n, 38333n, 5000n]);
  const home = { ...collected, creditedGross: 19166n, creditedTax: 2500n };
  const half = { ...held, creditedGross: 11500n, creditedTax: 1500n, home };
  const rest = credit(11500n, { ...paid, lines: [half] });
  assert.ok(!('refused' in rest));
  assert.deepEqual([rest[0]!.tax, rest[0]!.home!.gross, rest[0]!.home!.tax], [1500n, 19167n, 2500n]);
});

test('GST a foreign bill credit gives back is valued at the rate of the bill', () => {
  const claimed = { gross: 19167n, tax: 2500n, creditedGross: 0n, creditedTax: 0n, dueGross: 19167n, dueTax: 2500n };
  const held = line({ gross: 11500n, tax: 1500n, dueGross: 11500n, dueTax: 1500n, home: claimed });
  const bill = abroad({ of: 'bill', paid: 11500n, released: 19167n, lines: [held] });
  const made = credit(2300n, bill);
  assert.ok(!('refused' in made));
  assert.deepEqual(adjustedAtHome(bill, made, []), { given: [{ line: 1, excess: 300n, inHome: 500n }], moved: [], closing: [] });
  assert.deepEqual(adjustedAtHome({ ...bill, lines: [{ ...held, unheld: true }] }, made, []).given, [
    { line: 1, excess: 300n, inHome: 500n, unclaimed: { gross: 2300n, inHome: 3833n } },
  ]);
  const unclaimed = abroad({ of: 'bill' });
  const untouched = credit(2300n, unclaimed);
  assert.ok(!('refused' in untouched));
  assert.deepEqual(adjustedAtHome(unclaimed, untouched, []).given, [{ line: 1, excess: 0n, inHome: 0n }]);
});

test('money a foreign credit frees is counted on the other line at the value of the bill', () => {
  const at = (due: bigint, dueTax: bigint) => ({ gross: 38333n, tax: 5000n, creditedGross: 0n, creditedTax: 0n, dueGross: due, dueTax });
  const each = (due: bigint, dueTax: bigint, home: bigint, homeTax: bigint) =>
    line({ gross: 23000n, tax: 3000n, dueGross: due, dueTax, home: at(home, homeTax) });
  const bill = abroad({ of: 'bill', paid: 9200n, released: 15333n, lines: [each(4600n, 600n, 7667n, 1000n), each(4600n, 600n, 7667n, 1000n)] });
  const made = credit(20700n, bill);
  assert.ok(!('refused' in made));
  const moved = freed(bill, made, paidInPart);
  assert.ok(!('refused' in moved));
  const { given, moved: counted } = adjustedAtHome(bill, made, moved);
  assert.deepEqual(given, [{ line: 1, excess: 300n, inHome: 500n }]);
  assert.deepEqual(counted.map(({ line, gross, tax, inHome }) => [line, gross, tax, inHome.gross, inHome.tax]), [[2, 2300n, 300n, 3833n, 500n]]);
});

test('the credit that leaves nothing owed takes all the value still carried, to the cent', () => {
  const gross = 100n;
  let held = valued(gross, 0n, 167n, 0n);
  let released = 0n;
  const taken = [33n, 33n, 34n].map((part, index) => {
    const made = credit(part, abroad({ released, lines: [held] }));
    assert.ok(!('refused' in made));
    const home = made[0]!.home!;
    held = { ...held, creditedGross: held.creditedGross + part, home: { ...held.home!, creditedGross: held.home!.creditedGross + home.gross } };
    if (index === 0) released = 1n;
    return home.gross;
  });
  assert.equal(taken.reduce((sum, value) => sum + value, released), 167n);
});

test('a plan is read without a number or a reason', () => {
  const lines = [{ line: 1, gross: '100' }];
  assert.deepEqual(readCreditPlan({ date: '2026-07-10', lines }), { date: '2026-07-10', lines });
  assert.equal(readCreditPlan({ date: '2026-07-10', lines: [{ line: 0, gross: '100' }] }), undefined);
  assert.equal(readCreditPlan({ lines }), undefined);
  for (const gross of ['0', '01', '-1', '1.5', '1'.repeat(16), 1]) {
    assert.equal(readCreditPlan({ date: '2026-07-10', lines: [{ line: 1, gross }] }), undefined);
  }
  for (const line of ['1', 1.5]) {
    assert.equal(readCreditPlan({ date: '2026-07-10', lines: [{ line, gross: '100' }] }), undefined);
  }
  assert.equal(readCreditPlan({ date: '2026-07-10', lines: Array(1001).fill(lines[0]) }), undefined);
});

test('money paid on tax never claimed is taken off what was paid, not given back', () => {
  const bill = invoice({ of: 'bill', paid: 100000n, lines: [line({ dueGross: 100000n, dueTax: 13043n, unheld: true })] });
  const made = credit(23000n, bill);
  assert.ok(!('refused' in made));
  assert.deepEqual(adjustedAtHome(bill, made, []).given, [{ line: 1, excess: 1043n, inHome: 1043n, unclaimed: { gross: 8000n, inHome: 8000n } }]);
});

test('a credit note on an invoice whose GST was due at issue takes that GST back on its own date', () => {
  const issued = invoice({ dueSinceIssue: true, lines: [line({ dueGross: 115000n, dueTax: 15000n })] });
  const judged = credit(115000n, issued);
  assert.ok(!('refused' in judged));
  assert.deepEqual(adjustedAtHome(issued, judged, []).moved, [
    { line: 1, currency: 'NZD', net: -100000n, tax: -15000n, gross: -115000n, inHome: { net: -100000n, tax: -15000n, gross: -115000n } },
  ]);
});

test('a credit note on a bill whose GST was claimed at issue hands the tax back as an adjustment', () => {
  const issued = invoice({ of: 'bill', dueSinceIssue: true, lines: [line({ dueGross: 115000n, dueTax: 15000n })] });
  const judged = credit(23000n, issued);
  assert.ok(!('refused' in judged));
  assert.deepEqual(adjustedAtHome(issued, judged, []), { given: [{ line: 1, excess: 3000n, inHome: 3000n }], moved: [], closing: [] });
});

test('a credit that closes an invoice due at issue takes back each line under its own code, in part or whole', () => {
  const zeroRated = line({ account: 'exports', code: 'zero_rated', tax: 0n, gross: 10000n, dueGross: 10000n });
  const issued = invoice({ dueSinceIssue: true, lines: [line({ dueGross: 115000n, dueTax: 15000n }), zeroRated] });
  const taken = (wanted: { line: number; gross: bigint }[]) => {
    const judged = judgeCredit(wanted, issued, when);
    assert.ok(!('refused' in judged), JSON.stringify(judged, (_, value) => String(value)));
    return adjustedAtHome(issued, judged, []).moved.map(({ line, tax, gross }) => [line, tax, gross]);
  };
  assert.deepEqual(taken([{ line: 1, gross: 115000n }, { line: 2, gross: 10000n }]), [[1, -15000n, -115000n], [2, 0n, -10000n]]);
  assert.deepEqual(taken([{ line: 1, gross: 23000n }]), [[1, -3000n, -23000n]]);
  const whole = [{ line: 1, gross: 115000n }, { line: 2, gross: 10000n }];
  assert.deepEqual(closingRows({ ...issued, dueSinceIssue: false }, whole), [[1, -15000n, -115000n], [2, 0n, -10000n]]);
});

test('a credit note on a foreign invoice due at issue takes the GST back at the value the invoice carries', () => {
  const home = { tax: 24000n, gross: 184000n, creditedTax: 0n, creditedGross: 0n, dueGross: 184000n, dueTax: 24000n };
  const issued = invoice({ currency: 'USD', dueSinceIssue: true, lines: [line({ dueGross: 115000n, dueTax: 15000n, home })] });
  const judged = credit(23000n, issued);
  assert.ok(!('refused' in judged));
  assert.deepEqual(adjustedAtHome(issued, judged, []).moved, [
    { line: 1, currency: 'USD', net: -20000n, tax: -3000n, gross: -23000n, inHome: { net: -32000n, tax: -4800n, gross: -36800n } },
  ]);
});

function countedPerCode(held: Creditable, wanted: { line: number; gross: bigint }[]) {
  const { judged, closing, moved } = closed(held, wanted);
  const sums: Record<string, { counted: bigint[]; kept: bigint[] }> = {};
  held.lines.forEach((each, index) => {
    const taken = judged.filter((credited) => credited.line === index + 1);
    const rows = [...moved, ...closing].filter((row) => row.line === index + 1);
    const sum = (sums[each.code] ??= { counted: [0n, 0n], kept: [0n, 0n] });
    const home = each.home;
    sum.counted[0]! += (home?.dueGross ?? each.dueGross) + rows.reduce((total, row) => total + row.inHome.gross, 0n);
    sum.counted[1]! += (home?.dueTax ?? each.dueTax) + rows.reduce((total, row) => total + row.inHome.tax, 0n);
    sum.kept[0]! += (home?.gross ?? each.gross) - (home?.creditedGross ?? each.creditedGross) - taken.reduce((total, row) => total + (row.home?.gross ?? row.gross), 0n);
    sum.kept[1]! += (home?.tax ?? each.tax) - (home?.creditedTax ?? each.creditedTax) - taken.reduce((total, row) => total + (row.home?.tax ?? row.tax), 0n);
  });
  return sums;
}

test('after the credit that closes an invoice, what was counted as paid is what the invoice keeps, under each code', () => {
  const lines = [
    line({ dueGross: 34500n, dueTax: 4500n }),
    line({ code: 'zero_sale', account: 'exports', gross: 20000n, tax: 0n, dueGross: 6000n }),
    line({ gross: -13500n, tax: -1761n, dueGross: -4050n, dueTax: -528n }),
  ];
  const held = invoice({ paid: 36450n, events: 2, lines });
  const sums = countedPerCode(held, [{ line: 1, gross: 78550n }, { line: 2, gross: 6500n }]);
  for (const { counted, kept } of Object.values(sums)) assert.deepEqual(counted, kept);
  assert.equal(Object.keys(sums).length, 2);
});

test('a cent of rounding left after two part payments moves to the GST account and no box changes', () => {
  const rounded = line({ gross: 100n, tax: 13n, dueGross: 50n, dueTax: 6n });
  const held = invoice({ paid: 100n, events: 2, lines: [rounded, rounded] });
  assert.deepEqual(closingGst(closed(held, [{ line: 2, gross: 100n }]), held.lines), { tax: 1n, box: false });
});

test('a difference in tax alone that is more than rounding is not booked away', () => {
  const half = line({ dueGross: 57500n, dueTax: 7000n });
  const held = invoice({ number: 'INV-9', paid: 115000n, lines: [half, half] });
  const judged = judgeCredit([{ line: 2, gross: 115000n }], held, when);
  assert.equal(refusedAs(judged), 'gst_differs');
  assert.match('refused' in judged ? judged.refused[0].message : '', /invoice INV-9/);
});

test('a cent for each line, payment and credit is still rounding, and one more is not', () => {
  const judged = (first: bigint, second: bigint) => {
    const lines = [first, second].map((dueTax) => line({ dueGross: 57500n, dueTax }));
    return refusedAs(judgeCredit([{ line: 2, gross: 115000n }], invoice({ paid: 115000n, events: 1, lines }), when));
  };
  assert.deepEqual([judged(7498n, 7498n), judged(7498n, 7497n)], [undefined, 'gst_differs']);
});

test('tax that the difference in price does not carry is not booked away', () => {
  const untaxed = line({ code: 'zero_sale', tax: 0n, dueTax: 0n, dueGross: 57500n });
  const held = invoice({ paid: 115000n, lines: [untaxed, line({ dueGross: 57500n, dueTax: 9000n })] });
  assert.equal(refusedAs(judgeCredit([{ line: 2, gross: 115000n }], held, when)), 'gst_differs');
});

test('tax apart by more than rounding in the books’ currency alone is not booked away', () => {
  const home = { tax: 12000n, gross: 92000n, creditedTax: 0n, creditedGross: 0n, dueGross: 0n, dueTax: 0n };
  const half = { gross: 57500n, tax: 7500n };
  const settled = line({ ...half, dueGross: 57500n, dueTax: 7500n, home: { ...home, dueGross: 92000n, dueTax: 11000n } });
  const held = invoice({ currency: 'USD', paid: 57500n, released: 92000n, lines: [settled, line({ ...half, home })] });
  assert.equal(refusedAs(judgeCredit([{ line: 2, gross: 57500n }], held, when)), 'gst_differs');
});

test('a bill whose GST counted from its issue is not closed by a credit that would need a difference booked', () => {
  const held = invoice({ of: 'bill', dueSinceIssue: true, paid: 92000n, lines: [line({ dueGross: 115000n, dueTax: 11999n })] });
  assert.equal(refusedAs(judgeCredit([{ line: 1, gross: 23000n }], held, when)), 'not-built');
});

test('the credit that closes a half paid bill books its cent from tax pending to tax', async () => {
  const half = line({ gross: 100n, tax: 13n, dueGross: 50n, dueTax: 6n });
  const held = invoice({ of: 'bill', paid: 100n, lines: [half, half] });
  const rows = ['payable', 'tax_pending', 'tax'].map((role) => ({ role, id: role }));
  const client = { query: async () => ({ rows }) } as unknown as Parameters<typeof entriesOf>[0];
  const { judged, ...adjusted } = closed(held, [{ line: 2, gross: 100n }]);
  const booked = await entriesOf(client, 'tenant', held, { credited: judged, ...adjusted });
  assert.ok(Array.isArray(booked), 'refused');
  assert.deepEqual(booked.map(([account, side, amount]) => `${side} ${account} ${amount}`),
    ['debit payable 100', 'credit sales 87', 'credit tax_pending 13', 'credit tax_pending 1', 'debit tax 1']);
});

test('GST a bill cannot claim is left as it stands by the credit that closes it', () => {
  const bill = (rest: Partial<CreditableLine>) =>
    invoice({ of: 'bill', paid: 115000n, lines: [line({ dueGross: 115000n, ...rest }), line()] });
  assert.equal(refusedAs(judgeCredit([{ line: 2, gross: 115000n }], bill({}), when)), 'gst_differs');
  assert.deepEqual(closed(bill({ unheld: true }), [{ line: 2, gross: 115000n }]).closing, []);
});

test('a foreign invoice closed by a credit counts the home value it keeps, to the cent', () => {
  const home = { tax: 25n, gross: 190n, creditedTax: 0n, creditedGross: 0n, dueGross: 95n, dueTax: 13n };
  const held = invoice({ currency: 'USD', paid: 57n, released: 95n, events: 1, lines: [line({ gross: 115n, tax: 15n, dueGross: 57n, dueTax: 7n, home })] });
  const sums = countedPerCode(held, [{ line: 1, gross: 58n }]);
  for (const { counted, kept } of Object.values(sums)) assert.deepEqual(counted, kept);
});
