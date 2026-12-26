import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import { pageLimit, walkJournal } from './journal-walk.ts';
import type { Reads } from './trial-balance.ts';

const line = (entry: string, side: 'SIDE_DEBIT' | 'SIDE_CREDIT', amount: string) => ({
  entry_id: entry,
  entry_external_id: `acc:${entry}`,
  posting_date: '2027-04-02',
  side,
  amount,
  currency: 'NZD',
});

const row = (account: string, debits: string, credits: string) => ({
  account_id: account,
  external_id: account,
  currency: 'NZD',
  debits,
  credits,
});

const before = [row('bank', '500', '0'), row('sales', '0', '500')];
const after = [row('bank', '700', '0'), row('sales', '0', '700')];
const pages = {
  bank: [line('e1', 'SIDE_DEBIT', '300'), line('e2', 'SIDE_DEBIT', '200')],
  sales: [line('e1', 'SIDE_CREDIT', '300'), line('e2', 'SIDE_CREDIT', '200')],
};

function ledger(totals: (typeof before)[], held: Record<string, ReturnType<typeof line>[]> = pages) {
  let read = 0;
  return asTheLedger({
    getTrialBalance: async () => ({ rows: totals[Math.min(read++, totals.length - 1)], final: false, locked_through: '' }),
    listAccountLines: async (_tenant: string, _ledger: string, account: string, { page_token }: { page_token: string }) => {
      const at = Number(page_token);
      const next = at + 1 < held[account]!.length ? String(at + 1) : '';
      return { lines: held[account]!.slice(at, at + 1), next_page_token: next, final: false, locked_through: '' };
    },
  } as unknown as Reads);
}

const walked = async (given: Reads) =>
  (await walkJournal(given, 'tenant', 'ledger', [])).lines.map(
    ({ account_id, entry_id, amount }) => `${account_id} ${entry_id} ${amount}`,
  );

test('every page of every account with a balance is read', async () => {
  assert.deepEqual(await walked(ledger([before])), ['bank e1 300', 'bank e2 200', 'sales e1 300', 'sales e2 200']);
  assert.deepEqual(
    (await walkJournal(ledger([before]), 'tenant', 'ledger', [])).lines,
    Object.entries(pages).flatMap(([account_id, held]) => held.map((found) => ({ ...found, account_id }))),
  );
});

test('a journal that grew while it was read is read again', async () => {
  const grown = {
    bank: [...pages.bank, line('e3', 'SIDE_DEBIT', '200')],
    sales: [...pages.sales, line('e3', 'SIDE_CREDIT', '200')],
  };
  assert.equal((await walked(ledger([before, after, after, after], grown))).length, 6);
});

test('a journal that grows every time, and lines that miss a balance, are refused', async () => {
  const growing = [before, after, before, after, before, after];
  await assert.rejects(walked(ledger(growing)), /entries were added each time/);
  await assert.rejects(walked(ledger([after])), /do not add up/);
});

test('an entry and its reversal booked during the walk are seen, though no balance moves', async () => {
  const reversed = [row('bank', '800', '300'), row('sales', '300', '800')];
  const grown = {
    bank: [...pages.bank, line('e3', 'SIDE_DEBIT', '300'), line('e4', 'SIDE_CREDIT', '300')],
    sales: [...pages.sales, line('e3', 'SIDE_CREDIT', '300'), line('e4', 'SIDE_DEBIT', '300')],
  };
  assert.equal((await walked(ledger([before, reversed, reversed, reversed], grown))).length, 8);
});

test('a journal read before an entry was booked no longer counts as unchanged', async () => {
  const journal = await walkJournal(ledger([before, before, before, after]), 'tenant', 'ledger', []);
  assert.equal(await journal.unchanged(), true);
  assert.equal(await journal.unchanged(), false);
});

function paging(next: (asked: number) => string) {
  let asked = 0;
  const given = asTheLedger({
    getTrialBalance: async () => ({ rows: before, final: false, locked_through: '' }),
    listAccountLines: async () => ({ lines: [], next_page_token: next((asked += 1)), final: false, locked_through: '' }),
  } as unknown as Reads);
  return { given, asked: () => asked };
}

test('an account whose pages never end is refused', async () => {
  const endless = paging(String);
  await assert.rejects(walked(endless.given), new RegExp(`next page ${pageLimit} times for account bank of ledger ledger:`));
  assert.equal(endless.asked(), pageLimit);
  assert.equal(pageLimit, 2_000);
});

test('a page that leads to itself is refused at once', async () => {
  const stuck = paging(() => 'again');
  await assert.rejects(walked(stuck.given), /the same page again for account bank of ledger ledger:/);
  assert.equal(stuck.asked(), 2);
});
