import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpenDocument } from '../bank/allocation.ts';
import { takenFrom, type Used } from './held-source.ts';
import { heldUseEntry, judgeHeldUse, readHeldUse } from './held-use.ts';

const nothing = { net: 0n, tax: 0n, gross: 0n };
const unused: Used = { amount: 0n, home: 0n, row: { ...nothing, home: nothing } };
const after = (used: Used, amount: bigint, { home, row }: ReturnType<typeof takenFrom>): Used => ({
  amount: used.amount + amount,
  home: used.home + home,
  row: {
    net: used.row.net + row!.net,
    tax: used.row.tax + row!.tax,
    gross: used.row.gross + row!.gross,
    home: {
      net: used.row.home.net + row!.home.net,
      tax: used.row.home.tax + row!.home.tax,
      gross: used.row.home.gross + row!.home.gross,
    },
  },
});

test('a deposit used in parts gives back its GST to the cent and no more', () => {
  const sums = { net: 10000n, tax: 1500n, gross: 11500n };
  const source = { amount: 11500n, home: 11500n, row: { ...sums, home: sums } };
  const first = takenFrom(source, unused, 3333n);
  assert.deepEqual([first.home, first.row!.net, first.row!.tax, first.row!.gross], [3333n, 2898n, 435n, 3333n]);
  const used = after(unused, 3333n, first);
  const second = takenFrom(source, used, 3333n);
  assert.deepEqual([second.row!.net, second.row!.tax, second.row!.gross], [2899n, 434n, 3333n]);
  const last = takenFrom(source, after(used, 3333n, second), 4834n);
  assert.deepEqual([last.home, last.row!.net, last.row!.tax, last.row!.gross], [4834n, 4203n, 631n, 4834n]);
});

test('a deposit in another currency releases its home value with it', () => {
  const source = {
    amount: 10000n,
    home: 16001n,
    row: { net: 8696n, tax: 1304n, gross: 10000n, home: { net: 13914n, tax: 2087n, gross: 16001n } },
  };
  const first = takenFrom(source, unused, 3000n);
  assert.deepEqual([first.home, first.row!.tax, first.row!.home.tax, first.row!.home.gross], [4800n, 391n, 626n, 4800n]);
  const rest = takenFrom(source, after(unused, 3000n, first), 7000n);
  assert.deepEqual([rest.home, rest.row!.tax, rest.row!.home.tax, rest.row!.home.gross], [11201n, 913n, 1461n, 11201n]);
  assert.deepEqual(takenFrom({ amount: 10000n, home: 16001n }, unused, 3000n), { home: 4800n });
});

const asked = { id: '3f7a2b90-6d1e-4a55-b3c8-1d9e4f6a7b33', date: '2027-03-25', from: '3f7a2b90-6d1e-4a55-b3c8-1d9e4f6a7b34', part: 1, amount: '6000' };

test('using money held names a new id, a day, the money and whole minor units', () => {
  assert.deepEqual(readHeldUse(asked), asked);
  for (const wrong of [
    { amount: '0' }, { amount: '1.5' }, { amount: 6000 }, { part: 0 }, { part: '1' }, { part: 1000 },
    { date: '2027-02-30' }, { id: 'x' }, { from: 'x' }, { amount: '1000000000000000' },
  ]) {
    assert.equal(readHeldUse({ ...asked, ...wrong }), undefined, JSON.stringify(wrong));
  }
  assert.equal(readHeldUse(null), undefined);
});

const judging = {
  source: {
    kind: 'deposit' as const, currency: 'NZD', contact: 'buyer', date: '2027-03-10', state: 'booked', stands: true,
    amount: 10000n, home: 10000n, taxRow: null,
  },
  used: { ...unused, amount: 4000n },
  invoice: { currency: 'NZD' } as OpenDocument,
  contact: 'buyer',
  invoiced: '2027-03-20',
};

test('money held pays an invoice of the same customer and currency, from when both existed, up to what is left', () => {
  const code = (change: Partial<typeof judging>, use: Partial<typeof asked> = {}) =>
    judgeHeldUse({ ...asked, ...use }, { ...judging, ...change })?.refused[0]!.code;
  const source = (change: Partial<typeof judging.source>) => ({ source: { ...judging.source, ...change } });
  assert.equal(code({}), undefined);
  assert.equal(code({}, { amount: '6001' }), 'outstanding');
  assert.equal(code({}, { date: '2027-03-20' }), undefined);
  assert.equal(code({}, { date: '2027-03-19' }), 'bad_date');
  assert.equal(code(source({ date: '2027-03-26' })), 'bad_date');
  assert.equal(code(source({ stands: false })), 'unknown_held');
  assert.equal(code(source({ state: 'waiting' })), 'not_booked');
  assert.equal(code({ contact: 'another' }), 'other_customer');
  assert.equal(code(source({ currency: 'USD' })), 'not-built');
  const spent = judgeHeldUse(asked, { ...judging, used: { ...unused, amount: 10000n } });
  assert.equal(spent!.refused[0]!.message, 'all of this money is used');
});

const accounts = ['money_held 250', 'receivable 610', 'fx_clearing 630', 'tax 820', 'tax_pending 830', 'fx_result 840'].map((each) => {
  const [role, code] = each.split(' ');
  return { id: code!, code: code!, name: role!, role: role!, bank: false, stopped: false };
});
const lines = (entry: ReturnType<typeof heldUseEntry>) => {
  assert.ok('lines' in entry, 'refused');
  return entry.lines.map(({ account, side, amount, currency }) => `${side} ${account} ${amount} ${currency}`);
};
const invoiceTax = (tax: bigint, released?: bigint) => ({
  document: 'invoice', number: '1', kind: 'invoice' as const, amount: 0n, currency: 'NZD', dues: [], warnings: [], tax,
  ...(released !== undefined && { released }),
});
const row = (tax: bigint) => {
  const sums = { net: 0n, tax, gross: 0n };
  return { ...sums, home: sums };
};

test('money held used moves it to the invoice and claims the GST of the invoice in place of the GST of the deposit', () => {
  const given = { home: 'NZD', currency: 'NZD', accounts, amount: 5000n, took: { home: 5000n, row: row(652n) } };
  const settled = ['debit 250 5000 NZD', 'credit 610 5000 NZD', 'debit 830 652 NZD', 'credit 820 652 NZD'];
  assert.deepEqual(lines(heldUseEntry(given, invoiceTax(652n))), [...settled, 'debit 820 652 NZD', 'credit 830 652 NZD']);
  assert.deepEqual(lines(heldUseEntry({ ...given, took: { home: 5000n } }, invoiceTax(652n))), settled);
});

test('money held in another currency books the change in its home value against the invoice', () => {
  const given = { home: 'NZD', currency: 'USD', accounts, amount: 3000n, took: { home: 4800n, row: row(626n) } };
  const moved = [
    'debit 250 3000 USD', 'credit 610 3000 USD', 'debit 830 665 NZD', 'credit 820 665 NZD', 'debit 820 626 NZD', 'credit 830 626 NZD',
  ];
  assert.deepEqual(lines(heldUseEntry(given, invoiceTax(665n, 5100n))), [...moved, 'credit 630 300 NZD', 'debit 840 300 NZD']);
  assert.deepEqual(lines(heldUseEntry(given, invoiceTax(665n, 4500n))), [...moved, 'debit 630 300 NZD', 'credit 840 300 NZD']);
  assert.deepEqual(lines(heldUseEntry(given, invoiceTax(665n, 4800n))), moved);
});

test('using money held is refused without an account it needs or a home value to release', () => {
  const code = (without: string, released: { released?: bigint } = { released: 5100n }) => {
    const given = { home: 'NZD', currency: 'USD', amount: 3000n, took: { home: 4800n } };
    const kept = accounts.filter((each) => each.role !== without);
    const entry = heldUseEntry({ ...given, accounts: kept }, invoiceTax(0n, released.released));
    return 'refused' in entry ? entry.refused[0]!.code : 'booked';
  };
  assert.equal(code('money_held'), 'no_role');
  assert.equal(code('receivable'), 'no_role');
  assert.equal(code('fx_result'), 'no_role');
  assert.equal(code('tax'), 'booked');
  assert.equal(code('', {}), 'not-built');
});
