import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import type { Dated } from '../tax/settings.ts';
import { judgeAllocation, ownSigned, type OpenDocument } from './allocation.ts';
import { judgeCoding, readParts, type Account, type Part } from './parts.ts';

const account = (code: string, role: string | null = null, bank = false): Account => ({ id: code, code, role, bank });
const accounts = [
  account('100', null, true),
  account('404'),
  account('610', 'receivable'),
  account('800', 'payable'),
  account('820', 'tax'),
  account('830', 'tax_pending'),
];
const settings: Dated = {
  startsOn: '2024-04-01',
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};
const whole = { taxRow: 'row', gross: 115000n, tax: 15000n, dueGross: 0n, dueTax: 0n, supplyInfo: null };
const invoice: OpenDocument = { id: 'inv', kind: 'invoice', number: '1', supplied: '2025-04-01', currency: 'NZD', paid: 0n, dueSinceIssue: false, lines: [whole] };
const bill: OpenDocument = { ...invoice, id: 'bill', kind: 'bill', lines: [{ ...whole, supplyInfo: 'unknown' }] };

function judged(amount: bigint, parts: Part[], documents = [invoice, bill], known = accounts) {
  const line = { date: '2025-05-01', amount, currency: 'NZD', bank: '100' };
  return judgeCoding(parts, { line, accounts: known, documents, country: newZealand, settings, invoicesOpen: false });
}

const entry = (amount: bigint, parts: Part[], documents?: OpenDocument[]) => {
  const result = judged(amount, parts, documents);
  assert.ok('lines' in result);
  return result.lines.map(({ account, side, amount }) => `${side} ${account} ${amount}`);
};

const codes = (amount: bigint, parts: Part[], documents?: OpenDocument[], known?: Account[]) => {
  const result = judged(amount, parts, documents, known);
  return 'refused' in result ? result.refused.map(({ code }) => code) : [];
};

test('a paid invoice leaves receivable and its tax falls due, and a bill the other way round', () => {
  assert.deepEqual(entry(115000n, [{ document: 'inv', amount: '1150.00' }]), [
    'debit 100 115000',
    'credit 610 115000',
    'debit 830 15000',
    'credit 820 15000',
  ]);
  assert.deepEqual(entry(-115000n, [{ document: 'bill', amount: '-1150.00' }]), [
    'credit 100 115000',
    'debit 800 115000',
    'credit 830 15000',
    'debit 820 15000',
  ]);
});

test('a payout pays an invoice and a fee in one line', () => {
  const parts = [
    { document: 'INV', amount: '345.00' },
    { account: '404', amount: '-10.00', tax: 'exempt' },
  ];
  assert.deepEqual(entry(33500n, parts), [
    'debit 100 33500',
    'credit 610 34500',
    'debit 830 4500',
    'credit 820 4500',
    'debit 404 1000',
  ]);
});

test('part payments of 400, 400 and 350 move 52.17, 52.18 and 45.65', () => {
  let document = invoice;
  const moved = [40000n, 40000n, 35000n].map((amount) => {
    const result = judgeAllocation(amount, document, { currency: 'NZD', country: newZealand, registered: true });
    assert.ok('dues' in result);
    const [due] = result.dues;
    const [line] = document.lines;
    const next = { ...line, dueGross: line.dueGross + due.gross, dueTax: line.dueTax + due.tax };
    document = { ...document, paid: document.paid + result.amount, lines: [next] };
    return result.tax;
  });
  assert.deepEqual(moved, [5217n, 5218n, 4565n]);
  assert.deepEqual(codes(1n, [{ document: 'inv', amount: '0.01' }], [document]), ['paid_already']);
});

test('part payments of a document in USD release its home value and tax, and the last one what is left', () => {
  const [line] = invoice.lines;
  const home = { gross: 183999n, tax: 24000n, dueGross: 0n, dueTax: 0n };
  let document: OpenDocument = { ...invoice, kind: 'bill', currency: 'USD', lines: [{ ...line, home }] };
  const moved = [-40000n, -40000n, -35000n].map((amount) => {
    const result = judgeAllocation(amount, document, { currency: 'USD', country: newZealand, registered: true });
    assert.ok('dues' in result);
    const [due] = result.dues;
    const [{ dueGross, dueTax, home }] = document.lines;
    const dueHome = { dueGross: home!.dueGross + due.home!.gross, dueTax: home!.dueTax + due.home!.tax };
    const next = { ...line, dueGross: dueGross + due.gross, dueTax: dueTax + due.tax, home: { ...home!, ...dueHome } };
    const released = (document.released ?? 0n) + result.released!;
    document = { ...document, paid: document.paid + result.amount, released, lines: [next] };
    return [result.released, due.tax, due.home!.gross, due.home!.tax, result.tax];
  });
  assert.deepEqual(moved, [
    [64000n, 5217n, 64000n, 8347n, 8347n],
    [63999n, 5218n, 63999n, 8349n, 8349n],
    [56000n, 4565n, 56000n, 7304n, 7304n],
  ]);
});

test('a document without tax only leaves its account, and a bill warns before its tax is claimed', () => {
  const untaxed = { ...invoice, lines: [{ ...whole, taxRow: null, tax: 0n }] };
  assert.deepEqual(entry(115000n, [{ document: 'inv', amount: '1150.00' }], [untaxed]), [
    'debit 100 115000',
    'credit 610 115000',
  ]);
  const result = judged(-115000n, [{ document: 'bill', amount: '-1150.00' }]);
  assert.ok('warnings' in result);
  assert.match(result.warnings[0], /^The GST of bill .+ is not claimed until you have its tax invoice\.$/);
});

test('a payment of the wrong way, too large, twice, unknown or without its role is refused', () => {
  const pays = (document: string, amount: string) => ({ document, amount });
  assert.deepEqual(codes(-100n, [pays('inv', '-1.00')]), ['outstanding']);
  assert.deepEqual(codes(100n, [pays('bill', '1.00')]), ['outstanding']);
  assert.deepEqual(codes(115001n, [pays('inv', '1150.01')]), ['outstanding']);
  assert.deepEqual(codes(200n, [pays('inv', '1.00'), pays('inv', '1.00')]), ['twice']);
  assert.deepEqual(codes(100n, [pays('other', '1.00')]), ['unknown_document']);
  assert.deepEqual(codes(100n, [pays('inv', '1.00')], [{ ...invoice, currency: 'USD' }]), ['bad_amount']);
  assert.deepEqual(codes(100n, [pays('inv', '0.00')]), ['bad_amount']);
  assert.deepEqual(codes(100n, [pays('inv', '2.00')]), ['sum']);
  const line = { date: '2025-05-01', amount: 100n, currency: 'NZD', bank: '100' };
  const unregistered = judgeCoding([pays('inv', '1.00')], { line, accounts, documents: [invoice], country: newZealand, invoicesOpen: false });
  assert.equal('refused' in unregistered && unregistered.refused[0].code, 'not-registered');
  const mixed = { ...invoice, lines: [whole, { ...whole, taxRow: null, tax: 0n }] };
  assert.deepEqual(codes(100n, [pays('inv', '1.00')], [mixed]), ['not-built']);
  const without = (role: string) => accounts.filter((account) => account.role !== role);
  for (const role of ['receivable', 'tax', 'tax_pending']) {
    assert.deepEqual(codes(100n, [pays('inv', '1.00')], [invoice], without(role)), ['no_role']);
  }
  assert.deepEqual(codes(-100n, [pays('bill', '-1.00')], [bill], without('payable')), ['no_role']);
  const bare = accounts.map((account) => (account.role?.startsWith('tax') ? { ...account, role: null } : account));
  const unroled = judged(100n, [pays('inv', '1.00')], [invoice], bare);
  assert.equal('refused' in unroled && unroled.refused[0].value, 'tax tax_pending');
});

test('a part names an account or a document, not both', () => {
  const read = (part: object) => readParts(Buffer.from(JSON.stringify([part])));
  assert.ok(Array.isArray(read({ document: 'inv', amount: '1.00' })));
  for (const part of [{ document: 'inv', account: '404', amount: '1.00' }, { document: 'inv', amount: '1.00', tax: 'exempt' }]) {
    assert.ok('refused' in read(part));
  }
});

test('each taxed line takes its own share, a held bill warns of nothing, and tax needs a registration', () => {
  const lines = [
    { ...whole, taxRow: 'taxed', supplyInfo: 'held' as const },
    { ...whole, taxRow: 'free', gross: 5000n, tax: 0n, supplyInfo: 'held' as const },
  ];
  const held = { ...bill, lines };
  const given = { currency: 'NZD', country: newZealand, registered: true };
  const result = judgeAllocation(-60000n, held, given);
  assert.ok('dues' in result);
  assert.deepEqual(result.dues.map(({ taxRow, tax, gross }) => [taxRow, tax, gross]), [
    ['taxed', 7500n, 57500n],
    ['free', 0n, 2500n],
  ]);
  assert.deepEqual(result.warnings, []);
  const unregistered = judgeAllocation(-60000n, held, { ...given, registered: false });
  assert.ok('refused' in unregistered);
  assert.equal(unregistered.refused[0].code, 'not-registered');
});

const overpaid: OpenDocument = {
  ...invoice,
  paid: 115000n,
  lines: [{ ...whole, gross: 92000n, tax: 12000n, dueGross: 115000n, dueTax: 15000n }],
};

test('refunding what a credit left owed on a USD invoice gives back the value and tax still carried for it', () => {
  const home = { gross: 19167n, tax: 2500n, dueGross: 38333n, dueTax: 5000n };
  const line = { taxRow: 'row', gross: 11500n, tax: 1500n, dueGross: 23000n, dueTax: 3000n, supplyInfo: null, home };
  const credited: OpenDocument = { ...invoice, currency: 'USD', paid: 23000n, released: 38333n, lines: [line] };
  const result = judgeAllocation(-11500n, credited, { currency: 'USD', country: newZealand, registered: true });
  assert.ok(!('refused' in result));
  assert.equal(result.released, -19166n);
  assert.deepEqual(result.dues.map(({ tax, gross, home }) => [tax, gross, home?.tax, home?.gross]), [[-1500n, -11500n, -2500n, -19166n]]);
});

test('part refunds of a credited USD invoice each take their share of what is owed back', () => {
  const none = { gross: 0n, tax: 0n, dueGross: 38333n, dueTax: 5000n };
  const cent = { gross: 2n, tax: 0n, dueGross: 38333n, dueTax: 5000n };
  const refunds = (gross: bigint, home: typeof none, amounts: bigint[]) => {
    const line = { taxRow: 'row', gross, tax: 0n, dueGross: 23000n, dueTax: 3000n, supplyInfo: null, home };
    let document: OpenDocument = { ...invoice, currency: 'USD', paid: 23000n, released: 38333n, lines: [line] };
    return amounts.map((amount) => {
      const result = judgeAllocation(amount, document, { currency: 'USD', country: newZealand, registered: true });
      assert.ok(!('refused' in result));
      const [due] = result.dues;
      const [held] = document.lines;
      const dueHome = { dueGross: held.home!.dueGross + due.home!.gross, dueTax: held.home!.dueTax + due.home!.tax };
      const next = { ...held, dueGross: held.dueGross + due.gross, dueTax: held.dueTax + due.tax, home: { ...held.home!, ...dueHome } };
      document = { ...document, paid: document.paid + result.amount, released: document.released! + result.released!, lines: [next] };
      return [result.released, due.home!.gross, due.home!.tax];
    });
  };
  assert.deepEqual(refunds(0n, none, [-10000n, -13000n]), [
    [-16667n, -16667n, -2173n],
    [-21666n, -21666n, -2827n],
  ]);
  assert.deepEqual(refunds(1n, cent, [-10000n, -12999n]), [
    [-16666n, -16666n, -2173n],
    [-21665n, -21665n, -2827n],
  ]);
});

test('money out refunds what an invoice was paid above what it holds, and takes its tax back', () => {
  assert.deepEqual(entry(-23000n, [{ document: 'inv', amount: '-230.00' }], [overpaid]), [
    'credit 100 23000',
    'debit 610 23000',
    'credit 830 3000',
    'debit 820 3000',
  ]);
  assert.deepEqual(entry(-11500n, [{ document: 'inv', amount: '-115.00' }], [overpaid]), [
    'credit 100 11500',
    'debit 610 11500',
    'credit 830 1500',
    'debit 820 1500',
  ]);
  assert.deepEqual(codes(-23001n, [{ document: 'inv', amount: '-230.01' }], [overpaid]), ['outstanding']);
  assert.deepEqual(codes(100n, [{ document: 'inv', amount: '1.00' }], [overpaid]), ['outstanding']);
  const unregistered = judgeAllocation(-23000n, overpaid, { currency: 'NZD', country: newZealand, registered: false });
  assert.equal('refused' in unregistered && unregistered.refused[0].code, 'not-registered');
  const dueOnly = { ...overpaid, lines: [{ ...overpaid.lines[0], tax: 0n }] };
  const late = judgeAllocation(-23000n, dueOnly, { currency: 'NZD', country: newZealand, registered: false });
  assert.equal('refused' in late && late.refused[0].code, 'not-registered');
  const zero = { ...overpaid, paid: 50000n, lines: [{ ...whole, gross: 40000n, tax: 0n, dueGross: 50000n, dueTax: 0n }] };
  const given = judgeAllocation(-10000n, zero, { currency: 'NZD', country: newZealand, registered: true });
  assert.ok(!('refused' in given));
  assert.deepEqual(given.dues, [{ taxRow: 'row', net: -10000n, tax: 0n, gross: -10000n, home: undefined }]);
});

test('a refund of an invoice whose GST was due at issue moves no GST: the credit note has moved it', () => {
  assert.deepEqual(entry(-23000n, [{ document: 'inv', amount: '-230.00' }], [{ ...overpaid, dueSinceIssue: true }]), ['credit 100 23000', 'debit 610 23000']);
});

test('a document whose opening GST is unsettled is neither paid nor refunded', () => {
  const overpaid = { ...invoice, paid: 138000n };
  for (const [amount, document] of [[115000n, invoice], [-23000n, overpaid]] as const) {
    const result = judgeAllocation(amount, { ...document, unsettledGst: true }, { currency: 'NZD', country: newZealand, registered: true });
    assert.equal('refused' in result && result.refused[0].code, 'opening_gst');
  }
});

test('IR375 page 36, Brent: an invoice on the invoice basis made its GST due when issued, so paying it moves none', () => {
  const issued: OpenDocument = { ...invoice, dueSinceIssue: true, lines: [{ ...whole, gross: 11500n, tax: 1500n }] };
  for (const amount of [11500n, 5000n]) {
    const result = judgeAllocation(amount, issued, { currency: 'NZD', country: newZealand, registered: true });
    assert.ok('dues' in result);
    assert.deepEqual([result.tax, result.dues, result.warnings], [0n, [], []]);
  }
  assert.ok('dues' in judgeAllocation(11500n, issued, { currency: 'NZD', country: newZealand, registered: false }));
});

test('a bill on the invoice basis still says its GST waits for the tax invoice', () => {
  const issued: OpenDocument = { ...bill, dueSinceIssue: true };
  const result = judgeAllocation(-115000n, issued, { currency: 'NZD', country: newZealand, registered: true });
  assert.ok('dues' in result);
  assert.deepEqual([result.dues, result.warnings], [[], ['the GST of bill 1 is not claimed until you have its tax invoice']]);
});

function afterUndo(paid: bigint, amount: bigint, kind: 'invoice' | 'bill', home = false) {
  const line = { taxRow: 'row', gross: 92n, tax: 12n, dueGross: paid, dueTax: paid === 92n ? 12n : 2n, supplyInfo: 'held' as const };
  const valued = home ? { ...line, home: { gross: 184n, tax: 24n, dueGross: paid * 2n, dueTax: line.dueTax * 2n } } : line;
  const document: OpenDocument = { ...(kind === 'invoice' ? invoice : bill), paid, lines: [valued] };
  const result = judgeAllocation(kind === 'invoice' ? amount : -amount, document, { currency: 'NZD', country: newZealand, registered: true });
  assert.ok('dues' in result);
  return result.dues.map(({ net, tax, gross, home }) => [net, tax, gross, home?.tax]);
}

test('a payment after an undo never claims GST below zero, and the settling payment brings the total to the document GST', () => {
  for (const kind of ['invoice', 'bill'] as const) {
    assert.deepEqual(afterUndo(10n, 1n, kind), [[1n, 0n, 1n, undefined]]);
    assert.deepEqual(afterUndo(10n, 1n, kind, true), [[1n, 0n, 1n, 0n]]);
    assert.deepEqual(afterUndo(11n, 81n, kind, true), [[71n, 10n, 81n, 20n]]);
  }
});

test('with several lines a payment clamps each line by its own sign and the whole by the document sign', () => {
  const held = (gross: bigint, tax: bigint, dueGross: bigint, dueTax: bigint) => ({ gross, tax, dueGross, dueTax });
  const moved = (gross: bigint, tax: bigint) => ({ net: gross - tax, tax, gross });
  const sale = held(230n, 30n, 10n, 2n);
  const discount = held(-23n, -3n, 0n, 0n);
  assert.deepEqual(ownSigned([sale, discount], [moved(6n, 0n), moved(-1n, -1n)]), [moved(6n, 0n), moved(-1n, 0n)]);
  assert.deepEqual(ownSigned([sale, sale], [moved(39n, -1n), moved(23n, 3n)]), [moved(39n, 0n), moved(23n, 3n)]);
  assert.deepEqual(ownSigned([sale, discount], [moved(220n, -1n), moved(-23n, -3n)]), [moved(220n, -1n), moved(-23n, -3n)]);
});

test('the home figures are clamped too where their rounding leaves more claimed than their share', () => {
  const line = { taxRow: 'row', gross: 92n, tax: 12n, dueGross: 10n, dueTax: 2n, home: { gross: 146n, tax: 19n, dueGross: 16n, dueTax: 4n }, supplyInfo: 'held' as const };
  const result = judgeAllocation(1n, { ...invoice, paid: 10n, lines: [line] }, { currency: 'NZD', country: newZealand, registered: true });
  assert.ok('dues' in result);
  assert.deepEqual(result.dues.map(({ tax, home }) => [tax, home?.tax, home?.gross]), [[0n, 0n, 1n]]);
});
