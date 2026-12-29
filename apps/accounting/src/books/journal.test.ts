import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Account } from '../bank/parts.ts';
import { newZealand } from '../countries/nz/index.ts';
import type { Dated } from '../tax/settings.ts';
import { journalFrom, judgeJournal, sameJournal, mostReason, mostLines, type Journal } from './journal.ts';

const account = (code: string, role: string | null = null, bank = false): Account => ({ id: `id-${code}`, code, role, bank });
const accounts = [
  account('400'),
  account('610'),
  account('090', null, true),
  account('800', 'tax'),
  account('810', 'receivable'),
  account('960', 'opening_balances'),
];
const books = { currency: 'NZD', timeZone: 'Pacific/Auckland' };
const now = new Date('2026-05-01T00:00:00Z');
const settings: Dated = {
  startsOn: '2024-04-01',
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};
const registered = { ...books, tax: { country: newZealand, settings } };
const line = (code: string, side: 'debit' | 'credit', amount: string) => ({ account: code, side, amount });
const given: Journal = {
  id: randomUUID(),
  date: '2026-03-31',
  reason: 'Year end accrual',
  lines: [line('400', 'debit', '12.50'), line('610', 'credit', '12.50')],
};

const codes = (result: object) => ('refused' in result ? (result.refused as { code: string }[]).map(({ code }) => code) : []);
const judged = (change: Partial<Journal>) => judgeJournal({ ...given, ...change }, accounts, books, now);

test('a journal has an id, a date, a reason and lines of account, side and amount', () => {
  const padded = { ...given, id: given.id.toUpperCase(), reason: '  Year end accrual ' };
  assert.deepEqual(journalFrom(padded), given);
  const wrong = [
    { id: '1' },
    { date: 20260331 },
    { reason: ' ' },
    { reason: 'a\nb' },
    { reason: 'x'.repeat(mostReason + 1) },
    { lines: [given.lines[0]] },
    { lines: Array(mostLines + 1).fill(given.lines[0]) },
    { lines: [given.lines[0], { ...given.lines[1], side: 'both' }] },
    { lines: [given.lines[0], { ...given.lines[1], amount: 12.5 }] },
    { lines: [given.lines[0], null] },
    { lines: [given.lines[0], { ...given.lines[1], tax: 5 }] },
    { lines: [given.lines[0], { ...given.lines[1], reason: null }] },
  ];
  for (const change of wrong) assert.deepEqual(codes(journalFrom({ ...given, ...change })), ['bad_journal']);
  assert.deepEqual(codes(journalFrom(null)), ['bad_journal']);
});

test('balanced lines become amounts in minor units on their accounts, the tax account among them', () => {
  assert.deepEqual(judged({ lines: [line('800', 'debit', '0.05'), line('610', 'credit', '0.05')] }), {
    lines: [
      { account: 'id-800', side: 'debit', amount: 5n },
      { account: 'id-610', side: 'credit', amount: 5n },
    ],
    rows: [],
  });
});

test('a journal is refused for its date, its amounts, its accounts and a difference', () => {
  assert.deepEqual(codes(judged({ date: '2026-05-02' })), ['bad_date']);
  assert.deepEqual(codes(judged({ lines: [given.lines[0], line('610', 'credit', '12.49')] })), ['unbalanced']);
  for (const amount of ['0', '-12.50', '12.505', '']) {
    assert.deepEqual(codes(judged({ lines: [given.lines[0], line('610', 'credit', amount)] })), ['bad_amount']);
  }
  assert.deepEqual(codes(judged({ lines: [given.lines[0], line('999', 'credit', '12.50')] })), ['unknown_account']);
  for (const code of ['090', '810', '960']) {
    assert.deepEqual(codes(judged({ lines: [given.lines[0], line(code, 'credit', '12.50')] })), ['account']);
  }
});

test('a journal does not put money on the account held for customers, which names no customer', () => {
  const lines = [given.lines[0]!, line('220', 'credit', '12.50')];
  assert.deepEqual(codes(judgeJournal({ ...given, lines }, [...accounts, account('220', 'money_held')], books, now)), ['account']);
});

test('a journal takes the sales account as any income account', () => {
  const chart = [...accounts, account('200', 'sales')];
  const lines = [line('610', 'debit', '115.00'), coded('200', 'credit', '115.00', 'standard_sale')];
  const result = taxed(lines, chart);
  assert.ok(!('refused' in result));
  assert.deepEqual(result.lines.map(({ account, amount }) => [account, amount]), [['id-610', 11500n], ['id-200', 10000n], ['id-800', 1500n]]);
});

test('a journal is dated after the opening entry', () => {
  const opened = (date: string) => judgeJournal(given, accounts, { ...books, opened: date }, now);
  assert.deepEqual(codes(opened('2026-03-31')), ['before_opening']);
  assert.deepEqual(codes(opened('2026-03-30')), []);
});

test('the same journal is one with the same date, text and lines, however its amounts are written', () => {
  const held = {
    date: given.date,
    reason: given.reason,
    lines: [['400', 'debit', '1250'], ['610', 'credit', '1250']] as [string, 'debit' | 'credit', string][],
  };
  assert.equal(sameJournal(held, given, 'NZD'), true);
  assert.equal(sameJournal(held, { ...given, lines: [line('400', 'debit', '12.5'), given.lines[1]] }, 'NZD'), true);
  const others = [
    { date: '2026-03-30' },
    { reason: 'Another' },
    { lines: [line('400', 'debit', '12.51'), given.lines[1]] },
    { lines: [given.lines[1], given.lines[0]] },
    { lines: [...given.lines, given.lines[0]] },
  ];
  for (const change of others) assert.equal(sameJournal(held, { ...given, ...change }, 'NZD'), false);
});

const coded = (code: string, side: 'debit' | 'credit', amount: string, tax: string, supplyInfo?: string) =>
  ({ ...line(code, side, amount), tax, supplyInfo });
const taxed = (lines: Journal['lines'], chart = accounts) => judgeJournal({ ...given, lines }, chart, registered, now);

test('a tax code takes the tax out of its line and books it on the tax account', () => {
  const result = taxed([coded('400', 'debit', '115.00', 'standard_purchase', 'held'), line('610', 'credit', '115.00')]);
  assert.deepEqual(result, {
    lines: [
      { account: 'id-400', side: 'debit', amount: 10000n },
      { account: 'id-800', side: 'debit', amount: 1500n },
      { account: 'id-610', side: 'credit', amount: 11500n },
    ],
    rows: [
      {
        position: 1, direction: 'purchase', code: 'standard_purchase', reason: null,
        net: 10000n, tax: 1500n, gross: 11500n, supplyInfo: 'held',
      },
    ],
  });
});

test('a sale is a credit: a debit of it takes the sale and its tax back', () => {
  const amounts = (side: 'debit' | 'credit', other: 'debit' | 'credit') => {
    const result = taxed([coded('400', side, '23.00', 'standard_sale'), line('610', other, '23.00')]);
    assert.ok(!('refused' in result));
    return result.rows.map(({ net, tax, gross }) => [net, tax, gross]);
  };
  assert.deepEqual(amounts('credit', 'debit'), [[2000n, 300n, 2300n]]);
  assert.deepEqual(amounts('debit', 'credit'), [[-2000n, -300n, -2300n]]);
});

test('a coded line is refused without a registration, a tax account or what its code asks', () => {
  const lines = [coded('400', 'debit', '115.00', 'standard_purchase', 'held'), line('610', 'credit', '115.00')];
  assert.deepEqual(codes(judgeJournal({ ...given, lines }, accounts, books, now)), ['not-registered']);
  assert.deepEqual(codes(taxed(lines, accounts.filter(({ role }) => role !== 'tax'))), ['no_tax_account']);
  assert.deepEqual(codes(taxed([coded('400', 'debit', '115.00', 'standard_purchase'), lines[1]])), ['supply_info']);
  assert.deepEqual(codes(taxed([coded('800', 'debit', '115.00', 'standard_purchase', 'held'), lines[1]])), ['account']);
  assert.deepEqual(codes(taxed([coded('800', 'debit', '115.00', 'outside'), lines[1]])), []);
  assert.deepEqual(codes(taxed([coded('400', 'debit', '115.00', 'gst'), lines[1]])), ['unknown-tax-code']);
  assert.deepEqual(codes(taxed([{ ...line('400', 'debit', '115.00'), reason: 'exported' }, lines[1]])), ['unknown-tax-code']);
});

test('a coded journal is the same only with the same codes', () => {
  const lines = [coded('400', 'debit', '115.00', 'standard_purchase', 'held'), line('610', 'credit', '115.00')];
  const held = {
    date: given.date,
    reason: given.reason,
    lines: [['400', 'debit', '11500', 'standard_purchase', null, 'held'], ['610', 'credit', '11500']],
  };
  assert.equal(sameJournal(held, { ...given, lines }, 'NZD'), true);
  for (const change of [{ supplyInfo: 'not_held' }, { tax: 'zero_purchase' }, { reason: 'x' }, { tax: undefined }]) {
    assert.equal(sameJournal(held, { ...given, lines: [{ ...lines[0], ...change }, lines[1]] }, 'NZD'), false);
  }
});

test('a box 9 adjustment is a credit to the tax account, all of it tax', () => {
  const adjusting = { ...line('800', 'credit', '60.00'), tax: 'input_adjustment' };
  const lines = [line('400', 'debit', '60.00'), adjusting];
  const done = judgeJournal({ ...given, lines }, accounts, registered, now);
  assert.ok(!('refused' in done));
  assert.deepEqual(done.rows, [
    { position: 2, direction: 'sale', code: 'input_adjustment', reason: null, supplyInfo: null, net: 0n, tax: 6000n, gross: 6000n },
  ]);
  assert.deepEqual(done.lines, [
    { account: 'id-400', side: 'debit', amount: 6000n },
    { account: 'id-800', side: 'credit', amount: 6000n },
  ]);
  const wrong: [Journal['lines'], string][] = [
    [[line('400', 'debit', '60.00'), { ...adjusting, account: '610' }], 'account'],
    [[line('400', 'credit', '60.00'), { ...adjusting, side: 'debit' }], 'tax_code'],
    [[line('400', 'debit', '60.00'), { ...adjusting, reason: 'x' }], 'tax_code'],
    [[line('400', 'debit', '60.00'), { ...adjusting, supplyInfo: 'held' }], 'tax_code'],
    [[line('400', 'debit', '60.00'), { ...adjusting, amount: '0.00' }], 'bad_amount'],
  ];
  for (const [changed, code] of wrong) {
    assert.deepEqual(codes(judgeJournal({ ...given, lines: changed }, accounts, registered, now)), [code]);
  }
  assert.deepEqual(codes(judged({ lines })), ['not-registered']);
});
