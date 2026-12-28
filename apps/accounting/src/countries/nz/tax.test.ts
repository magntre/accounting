import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PaidLine, TaxSettings } from '../tax.ts';
import { codes, documentTaxDue, labels, paidInPart, refundedInPart, split } from './tax.ts';

const settings: TaxSettings = {
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};

function line(code: string, minor: bigint, reason?: string, date = '2027-05-20', currency = 'NZD') {
  const gross = { minor, currency };
  return split({ code, reason, gross, documentGross: gross, date }, settings);
}

const paidSoFar = (minor: bigint) => ({ minor, currency: 'NZD' });

function refusal(result: unknown): string | undefined {
  return (result as { refused?: { code: string }[] }).refused?.[0]?.code;
}

test('GST Act s 8(1) and s 2: at 15% the tax in an inclusive amount is 3/23, sign kept', () => {
  assert.deepEqual(line('standard_sale', 115_000n), { currency: 'NZD', net: 100_000n, tax: 15_000n, gross: 115_000n });
  assert.deepEqual(line('standard_purchase', -23_000n), { currency: 'NZD', net: -20_000n, tax: -3_000n, gross: -23_000n });
  assert.deepEqual(line('standard_sale', 10n), { currency: 'NZD', net: 9n, tax: 1n, gross: 10n });
});

test('GST Act ss 11, 11A, 12, 14: untaxed codes carry no tax and tax paid to Customs is all tax', () => {
  for (const reason of ['exported_goods', 'service_to_non_resident', 'going_concern', 'land']) {
    assert.deepEqual(line('zero_sale', 230n, reason), { currency: 'NZD', net: 230n, tax: 0n, gross: 230n });
  }
  for (const code of ['zero_purchase', 'exempt', 'outside']) {
    assert.deepEqual(line(code, 500n), { currency: 'NZD', net: 500n, tax: 0n, gross: 500n });
  }
  assert.deepEqual(line('import_tax', 4_500n), { currency: 'NZD', net: 0n, tax: 4_500n, gross: 4_500n });
});

test('GST Act s 8(1): 15% from the first day of October 2010', () => {
  assert.deepEqual(line('standard_sale', 2_300n, undefined, '2010-10-01'), { currency: 'NZD', net: 2_000n, tax: 300n, gross: 2_300n });
});

test('the codes of a registered business, with their side and the grounds they need', () => {
  assert.deepEqual(
    codes(settings).map(({ code, direction, reasons }) => [code, direction, reasons.length]),
    [
      ['standard_sale', 'sale', 0],
      ['standard_purchase', 'purchase', 0],
      ['zero_sale', 'sale', 4],
      ['zero_purchase', 'purchase', 0],
      ['exempt', 'none', 0],
      ['outside', 'none', 0],
      ['import_tax', 'purchase', 0],
    ],
  );
});

test('a sale is zero-rated only with a ground, and nothing else takes one', () => {
  assert.equal(refusal(line('zero_sale', 100n)), 'tax-reason');
  assert.equal(refusal(line('zero_sale', 100n, 'other')), 'tax-reason');
  assert.equal(refusal(line('exempt', 100n, 'land')), 'tax-reason');
});

test('what is not built is refused', () => {
  assert.equal(refusal(line('reverse_charge', 100n)), 'not-built');
  assert.equal(refusal(line('gst', 100n)), 'unknown-tax-code');
  assert.equal(refusal(line('standard_sale', 100n, undefined, '2027-05-20', 'USD')), 'not-built');
  assert.equal(refusal(line('standard_sale', 100n, undefined, '2010-09-30')), 'not-built');
  const gross = { minor: 100n, currency: 'NZD' };
  const dollars = { minor: 11500n, currency: 'USD' };
  const bought = split({ code: 'standard_purchase', gross: dollars, documentGross: dollars, date: '2027-05-20' }, settings);
  assert.deepEqual(bought, { currency: 'USD', net: 10000n, tax: 1500n, gross: 11500n });
  const documentGross = { minor: 100n, currency: 'USD' };
  assert.equal(refusal(split({ code: 'exempt', gross, documentGross, date: '2027-05-20' }, settings)), 'not-built');
});

test('nothing is taxed before registration', () => {
  const unregistered = { ...settings, registered: false };
  const gross = { minor: 1n, currency: 'NZD' };
  assert.equal(refusal(split({ code: 'exempt', gross, documentGross: gross, date: '2027-05-20' }, unregistered)), 'not-registered');
  assert.deepEqual(codes(unregistered), []);
});

test('GST Act s 19D: a sale over $225,000 is refused, a purchase is not', () => {
  assert.deepEqual(line('standard_sale', 22_500_000n), { currency: 'NZD', net: 19_565_217n, tax: 2_934_783n, gross: 22_500_000n });
  assert.equal(refusal(line('standard_sale', 22_500_001n)), 'not-built');
  assert.equal(refusal(line('standard_sale', -22_500_001n)), 'not-built');
  assert.deepEqual(line('standard_purchase', 23_000_000n), { currency: 'NZD', net: 20_000_000n, tax: 3_000_000n, gross: 23_000_000n });
});

test('GST Act s 19D: one supply listed as several lines is judged by the total of its document', () => {
  const gross = { minor: 100n, currency: 'NZD' };
  const documentGross = { minor: 22_500_001n, currency: 'NZD' };
  const inDocument = (code: string) => split({ code, gross, documentGross, date: '2027-05-20' }, settings);
  assert.equal(refusal(inDocument('standard_sale')), 'not-built');
  assert.equal(refusal(inDocument('standard_purchase')), undefined);
});

function payments(lines: { gross: bigint; tax: bigint }[], amounts: bigint[]) {
  const state: PaidLine[] = lines.map((each) => ({ ...each, currency: 'NZD', dueGross: 0n, dueTax: 0n }));
  let paid = 0n;
  return amounts.map((amount) => {
    paid += amount;
    const due = paidInPart(state, paidSoFar(paid));
    assert.ok(Array.isArray(due));
    due.forEach((each, index) => {
      state[index]!.dueGross += each.gross;
      state[index]!.dueTax += each.tax;
    });
    return due;
  });
}

test('GST Act s 20(3)(b): on the payments basis each payment brings its share of the tax', () => {
  const due = payments([{ gross: 115_000n, tax: 15_000n }], [40_000n, 40_000n, 35_000n]);
  assert.deepEqual(due.map(([first]) => first!.tax), [5_217n, 5_218n, 4_565n]);
});

test('mixed codes paid in part are split by their share of the total, our choice as the Act gives none', () => {
  const [[taxed, zero]] = payments([{ gross: 115_000n, tax: 15_000n }, { gross: 50_000n, tax: 0n }], [66_000n]) as [
    [unknown, unknown],
  ];
  assert.deepEqual(taxed, { currency: 'NZD', net: 40_000n, tax: 6_000n, gross: 46_000n });
  assert.deepEqual(zero, { currency: 'NZD', net: 20_000n, tax: 0n, gross: 20_000n });
});

test('the gross shares of the lines always add up to what was paid', () => {
  const lines = [10_000n, 10_000n, 10_000n].map((gross) => ({ gross, tax: 1_304n }));
  const due = payments(lines, [10_000n, 1n, 19_999n]);
  assert.deepEqual(
    due.map((each) => each.reduce((sum, { gross }) => sum + gross, 0n)),
    [10_000n, 1n, 19_999n],
  );
  lines.forEach(({ gross, tax }, index) => {
    assert.equal(due.reduce((sum, each) => sum + each[index]!.gross, 0n), gross);
    assert.equal(due.reduce((sum, each) => sum + each[index]!.tax, 0n), tax);
  });
});

test('no payment takes back what an earlier one brought due on a line', () => {
  const lines = [8n, 0n, 8n, 7n].map((gross) => ({ gross, tax: gross === 8n ? 1n : 0n }));
  for (const amounts of [[1n, 1n, 21n], [12n, 11n], [11n, 12n], [23n, 0n]]) {
    const due = payments(lines, amounts);
    assert.ok(due.flat().every(({ gross, tax }) => gross >= 0n && tax >= 0n));
    assert.deepEqual(
      due.map((each) => each.reduce((sum, { gross }) => sum + gross, 0n)),
      amounts,
    );
  }
});

test('a line that is all tax stays all tax when paid in part, half a cent going down', () => {
  const [due] = payments([{ gross: 3n, tax: 3n }, { gross: 3n, tax: 3n }], [3n]);
  assert.deepEqual(due, [
    { currency: 'NZD', net: 0n, tax: 1n, gross: 1n },
    { currency: 'NZD', net: 0n, tax: 2n, gross: 2n },
  ]);
});

test('the tax that falls due follows what was paid of its own line, however uneven', () => {
  const paid = { currency: 'NZD', gross: 100n, tax: 13n, dueGross: 100n, dueTax: 13n };
  const open = { ...paid, dueGross: 0n, dueTax: 0n };
  assert.deepEqual(paidInPart([paid, open], paidSoFar(150n)), [
    { currency: 'NZD', net: 0n, tax: 0n, gross: 0n },
    { currency: 'NZD', net: 44n, tax: 6n, gross: 50n },
  ]);
});

test('a discount line is paid with the rest and ends at its own tax', () => {
  const due = payments([{ gross: 115_000n, tax: 15_000n }, { gross: -11_500n, tax: -1_500n }], [51_750n, 51_750n]);
  assert.deepEqual(
    due.map((each) => each.map(({ tax }) => tax)),
    [
      [7_500n, -750n],
      [7_500n, -750n],
    ],
  );
});

test('a refund is shared over the lines that hold more than they should, and ends where they stand', () => {
  const full = { currency: 'NZD', gross: 100n, tax: 13n, dueGross: 100n, dueTax: 13n };
  const credited = { currency: 'NZD', gross: 40n, tax: 5n, dueGross: 100n, dueTax: 13n };
  assert.deepEqual(refundedInPart([credited, full, credited], paidSoFar(240n)), [
    { currency: 'NZD', net: -26n, tax: -4n, gross: -30n },
    { currency: 'NZD', net: 0n, tax: 0n, gross: 0n },
    { currency: 'NZD', net: -26n, tax: -4n, gross: -30n },
  ]);
  assert.deepEqual(refundedInPart([credited, full, credited], paidSoFar(180n)), [
    { currency: 'NZD', net: -52n, tax: -8n, gross: -60n },
    { currency: 'NZD', net: 0n, tax: 0n, gross: 0n },
    { currency: 'NZD', net: -52n, tax: -8n, gross: -60n },
  ]);
});

test('a refund also pays off a line that is still short, so no line is left part paid', () => {
  const short = { currency: 'NZD', gross: 100n, tax: 0n, dueGross: 75n, dueTax: 0n };
  const over = { currency: 'NZD', gross: 40n, tax: 0n, dueGross: 75n, dueTax: 0n };
  assert.deepEqual(refundedInPart([short, over], paidSoFar(140n)), [
    { currency: 'NZD', net: 25n, tax: 0n, gross: 25n },
    { currency: 'NZD', net: -35n, tax: 0n, gross: -35n },
  ]);
});

test('a refund of more than was paid over, or of nothing, is refused', () => {
  const over = { currency: 'NZD', gross: 40n, tax: 5n, dueGross: 100n, dueTax: 13n };
  assert.equal(refusal(refundedInPart([over], paidSoFar(39n))), 'paid');
  assert.equal(refusal(refundedInPart([over], paidSoFar(100n))), 'paid');
  assert.equal(refusal(refundedInPart([over], { minor: 50n, currency: 'USD' })), 'not-built');
});

test('a payment after a credit took back a part paid line moves what that line held to the others', () => {
  const half = { currency: 'NZD', gross: 115000n, tax: 15000n, dueGross: 28750n, dueTax: 3750n };
  const credited = { ...half, gross: 0n, tax: 0n };
  assert.deepEqual(paidInPart([half, credited], paidSoFar(67500n)), [
    { currency: 'NZD', net: 33696n, tax: 5054n, gross: 38750n },
    { currency: 'NZD', net: -25000n, tax: -3750n, gross: -28750n },
  ]);
  const owed = { ...half, dueGross: 57500n, dueTax: 7500n };
  const below = { ...credited, dueGross: -57500n, dueTax: -7500n };
  const moved = paidInPart([owed, below], paidSoFar(10000n)) as { tax: bigint; gross: bigint }[];
  assert.deepEqual(moved.map(({ gross, tax }) => [gross, tax]), [[-47500n, -6196n], [57500n, 7500n]]);
});

test('paying more than the total, or a document of nothing, is refused', () => {
  const lines = [{ currency: 'NZD', gross: 100n, tax: 13n, dueGross: 0n, dueTax: 0n }];
  assert.equal(refusal(paidInPart(lines, paidSoFar(101n))), 'paid');
  assert.equal(refusal(paidInPart(lines, paidSoFar(-1n))), 'paid');
  assert.equal(refusal(paidInPart([{ ...lines[0]!, dueGross: 40n }], paidSoFar(39n))), 'paid');
  assert.equal(refusal(paidInPart([], paidSoFar(0n))), 'not-built');
  assert.equal(refusal(paidInPart([{ ...lines[0]!, gross: -100n }], paidSoFar(0n))), 'not-built');
  assert.equal(refusal(paidInPart(lines, { minor: 1n, currency: 'USD' })), 'not-built');
  assert.equal(refusal(paidInPart([{ ...lines[0]!, currency: 'USD' }], paidSoFar(1n))), 'not-built');
  assert.deepEqual(paidInPart([{ ...lines[0]!, currency: 'USD' }], { minor: 100n, currency: 'USD' }), [
    { currency: 'USD', net: 87n, tax: 13n, gross: 100n },
  ]);
});

test('every tax code and reason has a label, and nothing else does', () => {
  const named = codes(settings).flatMap(({ code, reasons }) => [code, ...reasons]);
  assert.deepEqual(Object.keys(labels).sort(), named.sort());
});

test('GST Act s 9(1) and s 19: what a document owes is due at issue, on the hybrid basis for sales only', () => {
  const when = (basis: TaxSettings['basis']) => [documentTaxDue(basis, 'bill'), documentTaxDue(basis, 'invoice')];
  assert.deepEqual(when('payments'), ['paid', 'paid']);
  assert.deepEqual(when('invoice'), ['issued', 'issued']);
  assert.deepEqual(when('hybrid'), ['paid', 'issued']);
});
