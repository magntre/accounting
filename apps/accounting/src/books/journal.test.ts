import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Account } from '../bank/parts.ts';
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
  ];
  for (const change of wrong) assert.deepEqual(codes(journalFrom({ ...given, ...change })), ['bad_journal']);
  assert.deepEqual(codes(journalFrom(null)), ['bad_journal']);
});

test('balanced lines become amounts in minor units on their accounts, the tax account among them', () => {
  assert.deepEqual(judged({ lines: [line('800', 'debit', '0.05'), line('610', 'credit', '0.05')] }), [
    { account: 'id-800', side: 'debit', amount: 5n },
    { account: 'id-610', side: 'credit', amount: 5n },
  ]);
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
