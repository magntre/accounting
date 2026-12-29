import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asTheLedger } from '../../test/ledger-refusals.ts';
import type { Database } from '../database/database.ts';
import type { Line } from '../tax/account-check.ts';
import { asStatement } from '../web/report-queries.ts';
import type { Reads } from './trial-balance.ts';
import { bankReconciliationCsv } from './export.ts';
import { linesUpTo } from './reconciled.ts';
import { bankReconciliation, buildReconciliation, mostBankLines, type BankLine, type BankPosting, type Reconciled } from './reconciliation.ts';

const entry = (entryId: string, cents: bigint, date: string, currency = 'NZD'): Line => ({ entryId, key: entryId, date, currency, credit: -cents });

const posting = (entryId: string, given: Partial<BankPosting> = {}): BankPosting =>
  ({ id: `p-${entryId}`, entryId, opening: false, reverses: null, description: null, ...given });

const line = (id: string, date: string, amount: bigint, given: Partial<BankLine> = {}): BankLine =>
  ({ id, date, amount, description: id, excluded: false, held: false, posting: null, ...given });

const to = (entryId: string, date: string, state = 'booked') => ({ posting: { id: `p-${entryId}`, state, date } });

const april: Reconciled = {
  date: '2026-04-30',
  account: { id: 'a', code: '610', label: 'Everyday' },
  currency: 'NZD',
  entries: [
    entry('open', 100_000n, '2026-04-01'),
    entry('rent', -5_000n, '2026-04-02'),
    entry('first', 20_000n, '2026-04-03'),
    entry('undone', -1_000n, '2026-04-08'),
    entry('undo', 1_000n, '2026-04-08'),
    entry('journal', -500n, '2026-04-15'),
    entry('converted', 30_000n, '2026-04-30'),
  ],
  postings: [
    posting('open', { opening: true }),
    posting('rent'),
    posting('first'),
    posting('undone'),
    posting('undo', { reverses: 'p-undone' }),
    posting('journal', { description: 'bank fee by hand' }),
    posting('converted'),
  ],
  lines: [
    line('rent', '2026-04-02', -5_000n, to('rent', '2026-04-02')),
    line('customer', '2026-04-03', 20_000n, to('first', '2026-04-03')),
    line('same', '2026-04-03', 20_000n),
    line('held', '2026-04-10', -3_000n, { held: true }),
    line('private', '2026-04-12', -1_200n, { excluded: true }),
    line('sent', '2026-04-20', -7_500n, to('sent', '2026-04-20', 'pending')),
    line('locked', '2026-04-25', -2_000n, to('locked', '2026-04-25', 'refused')),
    line('moved', '2026-04-28', 4_000n, to('moved', '2026-05-02')),
    line('arrives', '2026-05-01', 30_000n, to('converted', '2026-04-30')),
  ],
  statement: { amount: 125_300n, from: 'typed' },
  opened: '2026-04-01',
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  mark: null,
};

const tied = (given: Partial<Reconciled> = {}) => {
  const found = buildReconciliation({ ...april, ...given });
  const groups = found.groups.map(({ why, total, items }) => [why, total.amount, items.map(({ description }) => description)]);
  return { found, groups, figures: [found.statement?.amount.amount, found.books.amount, found.difference?.amount, found.unexplained?.amount] };
};

test('a month tied by hand: every part of the difference has a name and nothing is left over', () => {
  const { found, groups, figures } = tied();
  assert.deepEqual(figures, ['125300', '144500', '-19200', '0']);
  assert.deepEqual(groups, [
    ['uncoded', '20000', ['same']],
    ['held', '-3000', ['held']],
    ['left_out', '-1200', ['private']],
    ['waiting', '-7500', ['sent']],
    ['refused', '-2000', ['locked']],
    ['entry_later', '4000', ['moved']],
    ['line_later', '-30000', ['arrives']],
    ['no_line', '500', ['bank fee by hand']],
  ]);
  assert.deepEqual(found.causes, []);
  assert.deepEqual(found.opening, { date: '2026-04-01', amount: { amount: '100000', currency: 'NZD' } });
  assert.equal(found.newestLine, '2026-04-28');
  assert.equal(found.groups[6]!.items[0]!.otherDate, '2026-05-01');
});

test('what the names do not explain stays as one figure with what may cause it', () => {
  const short = tied({ statement: { amount: 126_300n, from: 'typed' } });
  assert.deepEqual(short.figures.slice(2), ['-18200', '1000']);
  assert.deepEqual(short.found.causes, ['opening', 'missing_lines', 'left_out']);
  const unopened = tied({ entries: april.entries.slice(1), opened: null, lines: april.lines.filter(({ excluded }) => !excluded) });
  assert.equal(unopened.found.unexplained?.amount, '98800');
  assert.deepEqual(unopened.found.causes, ['no_opening', 'missing_lines']);
});

test('without a balance on the statement the items are listed and no difference is claimed', () => {
  const { figures, groups } = tied({ statement: null });
  assert.deepEqual(figures, [undefined, '144500', undefined, undefined]);
  assert.equal(groups.length, 8);
});

test('an entry that differs from its line shows the difference, and another currency on the account is left out', () => {
  const { groups, figures } = tied({
    currency: 'USD',
    entries: [entry('a', 900n, '2026-04-02', 'USD'), entry('a', 77n, '2026-04-02'), entry('b', 5n, '2026-04-02')],
    postings: [posting('a')],
    lines: [line('a', '2026-04-02', 1_000n, to('a', '2026-04-02'))],
    statement: { amount: 1_000n, from: 'typed' },
    opened: null,
  });
  assert.deepEqual(figures, ['1000', '900', '100', '0']);
  assert.deepEqual(groups, [['differs', '100', ['a']]]);
});

test('the file says when the books are closed or bookings are not at the ledger yet', () => {
  const file = bankReconciliationCsv(tied({ closedThrough: '2026-05-31', unsettled: { count: 2, postings: [] } }).found);
  assert.match(file, /2026-05-31/);
  assert.match(file, /2 .*ledger/);
});

test('the file carries the balances, each named item and what is not explained', () => {
  const rows = bankReconciliationCsv(tied().found).trim().split('\n');
  assert.equal(rows.length, 1 + 3 + 8 * 2 + 1);
  assert.match(rows[1]!, /balance on the statement, typed.*1253\.00/);
  assert.match(rows.at(-1)!, /,not explained,,,,NZD,0\.00,/);
  assert.ok(rows.some((row) => /,booking the ledger did not take,.*,locked,/.test(row)));
  assert.match(bankReconciliationCsv(tied({ statement: { amount: 126_300n, from: 'typed' } }).found), /perhaps by a wrong opening balance or days missing.*newest bank line 2026-04-28/);
});

const account = '00000000-0000-4000-8000-000000000001';

const fed = (bank: object | undefined, opened?: string, lines: object[] = []) => ({
  withTenant: async (_: string, work: (client: object) => unknown) =>
    work({
      query: async (text: string) => {
        if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
        if (text.startsWith('SELECT x.id, a.code')) return { rows: bank ? [bank] : [] };
        if (text.includes("kind = 'opening'")) return { rows: opened ? [{ date: opened }] : [] };
        if (text.startsWith('SELECT l.id, v.line_date')) return { rows: lines };
        return { rows: [] };
      },
    }),
}) as unknown as Database;

const bank = { id: account, code: '610', label: 'Everyday', currency: 'NZD', account: 'x', timeZone: 'Pacific/Auckland', balance: '500', at: new Date('2026-04-29T13:00:00Z') };

const asked = async (database: Database, date: string, given: { statement?: bigint; account?: string } = {}) => {
  const found = await bankReconciliation(database, asTheLedger({}) as unknown as Reads, 't', { account, statement: undefined, date, ...given });
  return 'refused' in found ? found.refused[0]!.code : found.statement && [found.statement.from, found.statement.amount.amount];
};

test('the feed balance counts only on its own day in the books time zone, and a typed one goes first', async () => {
  assert.deepEqual(await asked(fed(bank), '2026-04-30'), ['feed', '500']);
  assert.equal(await asked(fed(bank), '2026-04-29'), null);
  assert.deepEqual(await asked(fed(bank), '2026-04-30', { statement: -7n }), ['typed', '-7']);
  assert.equal(await asked(fed({ ...bank, balance: null }), '2026-04-30'), null);
});

test('an unknown account and a day before the books start are refused by name, as is a balance not in minor units', async () => {
  assert.equal(await asked(fed(undefined), '2026-04-30'), 'no_account');
  assert.equal(await asked(fed(bank), '2026-04-30', { account: '610' }), 'no_account');
  assert.equal(await asked(fed(bank, '2026-05-01'), '2026-04-30'), 'before_opening');
  assert.equal(asStatement('-125300'), -125_300n);
  assert.equal(asStatement('999999999999999'), 999_999_999_999_999n);
  assert.equal(asStatement(undefined), undefined);
  for (const wrong of ['12.50', '1e3', '', ' 1', '1234567890123456', 12]) assert.throws(() => asStatement(wrong));
});

test('more bank lines than the most that is read are refused, never cut short', async () => {
  const stored = { id: 'l', date: '2026-04-02', amount: '1', description: 'x', excluded: false, held: false, postingId: null };
  const many = (count: number) => asked(fed(bank, undefined, Array.from({ length: count }, () => stored)), '2026-04-30', { statement: 0n });
  assert.deepEqual(await many(mostBankLines), ['typed', '0']);
  assert.equal(await many(mostBankLines + 1), 'too_large');
});

test('a record of reconciliation shows what changed up to its day, in the books or in the bank lines', () => {
  const kept = { id: 'r', date: '2026-04-15', statement: '10000', books: '0', entries: 0, lines: '', by: 'Aroha', at: new Date('2026-04-16T00:00:00Z') };
  const upTo = april.entries.filter((row) => row.date <= kept.date);
  const books = upTo.reduce((sum, { credit }) => sum - credit, 0n);
  const same = { ...kept, books: String(books), entries: upTo.length, lines: linesUpTo(april.lines, kept.date) };
  const changed = (mark: Reconciled['mark']) => tied({ mark }).found.reconciled!.changed;
  assert.equal(changed(same), null);
  assert.deepEqual(changed({ ...same, entries: upTo.length - 1 }), { books: { amount: String(books), currency: 'NZD' }, lines: false });
  assert.deepEqual(changed({ ...same, books: String(books + 1n) }), { books: { amount: String(books), currency: 'NZD' }, lines: false });
  const late = [...april.lines, line('late', '2026-04-14', -100n)];
  assert.deepEqual(tied({ mark: same, lines: late }).found.reconciled!.changed, { books: null, lines: true });
  assert.equal(tied({ mark: same, lines: [...april.lines, line('after', '2026-04-16', -100n)] }).found.reconciled!.changed, null);
});
