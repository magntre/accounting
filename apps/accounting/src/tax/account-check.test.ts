import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Database } from '../database/database.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { allLines, buildTaxAccountCheck, mostLines, mostReadMillis, taxAccountCheck, roundingListed, type Line, type Posted, type Read, mostListed } from './account-check.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const line = (entryId: string, credit: bigint, date = '2025-05-01', currency = 'NZD'): Line => ({
  entryId,
  key: `acc:${entryId}`,
  date,
  currency,
  credit,
});

const posted = (entryId: string, kind: string, due = '0', date = '2025-05-01', bankLineId: string | null = null): Posted => ({
  entryId,
  kind,
  date,
  due,
  bankLineId,
  bankAccountId: bankLineId && 'account-1',
  description: bankLineId && 'Inland Revenue',
});

const read = (given: Partial<Read>): Read => ({
  date: '2025-12-31',
  account: { code: '820', name: 'GST' },
  lines: [],
  posted: [],
  returns: [],
  pending: null,
  unsettled: { count: 0, postings: [] },
  ...given,
});

const amounts = ({ balance, opening, dues, rounding, coded }: ReturnType<typeof buildTaxAccountCheck>) =>
  [balance, opening, dues, rounding, coded].map(({ amount }) => amount);

test('the balance is the opening, the tax of the transactions, the rounding and what was coded to the account', () => {
  const lines = [line('open', 500n), line('sale', 1500n), line('round', 1n), line('paid', -500n), line('both', 300n)];
  const found = buildTaxAccountCheck(
    read({
      lines,
      posted: [
        posted('open', 'opening'),
        posted('sale', 'bank', '1500', '2025-05-01', 'one'),
        posted('round', 'return'),
        posted('paid', 'bank', '0', '2025-05-07', 'two'),
        posted('both', 'bank', '400', '2025-05-08', 'three'),
      ],
    }),
  );
  assert.deepEqual(amounts(found), ['1801', '500', '1900', '1', '-600']);
  assert.deepEqual(
    found.movements.map(({ entryId, amount }) => [entryId, amount.amount]),
    [
      ['paid', '-500'],
      ['both', '-100'],
    ],
  );
  assert.deepEqual(found.others, []);
});

test('a line that is no booked posting of ours is listed, and tax that never reached the account shows as moved', () => {
  const found = buildTaxAccountCheck(
    read({
      lines: [line('foreign', 250n), line('foreign-usd', 900n, '2025-05-02', 'USD')],
      posted: [posted('missing', 'bank', '100', '2025-05-01', 'one')],
    }),
  );
  assert.deepEqual(amounts(found), ['250', '0', '100', '0', '-100']);
  assert.deepEqual(
    found.others.map(({ entryId, key, amount }) => [entryId, key, amount.amount, amount.currency]),
    [
      ['foreign', 'acc:foreign', '250', 'NZD'],
      ['foreign-usd', 'acc:foreign-usd', '900', 'USD'],
    ],
  );
});

test('each return finds one bank line of its amount after its period, and shows what its items do not explain', () => {
  const returned = (start: string, end: string, toPay: string, items: string, entryIds: string[] = []) => ({
    start,
    end,
    toPay,
    items,
    entryIds,
  });
  const found = buildTaxAccountCheck(
    read({
      lines: [line('round', 1n), line('early', -100n), line('first', -100n), line('refund', 40n)],
      posted: [
        posted('round', 'return'),
        posted('early', 'bank', '0', '2024-09-30', 'one'),
        posted('first', 'bank', '0', '2025-05-07', 'two'),
        posted('refund', 'bank', '0', '2025-11-07', 'three'),
      ],
      returns: [
        returned('2024-04-01', '2024-09-30', '100', '99', ['round']),
        returned('2024-10-01', '2025-03-31', '100', '100'),
        returned('2025-04-01', '2025-09-30', '-40', '-38'),
      ],
    }),
  );
  assert.deepEqual(
    found.returns.map(({ toPay, difference, settled }) => [toPay.amount, difference.amount, settled?.entryId ?? null]),
    [
      ['100', '0', 'first'],
      ['100', '0', null],
      ['-40', '-2', 'refund'],
    ],
  );
});

const unpaid = (id: string, tax: bigint) => ({ id, kind: 'invoice' as const, number: id, party: 'Example Customer', date: '2025-12-01', tax });

test('tax pending is set against the tax of what is unpaid, document by document', () => {
  const { pending } = buildTaxAccountCheck(read({ pending: { ledger: 130n, documents: [unpaid('1', 200n), unpaid('2', -50n)] } }));
  assert.deepEqual([pending?.ledger.amount, pending?.documents.amount, pending?.difference.amount], ['130', '150', '-20']);
  assert.deepEqual(pending?.by.map(({ id, amount }) => [id, amount.amount]), [['1', '200'], ['2', '-50']]);
  assert.equal(pending?.unlisted, 0);
  assert.equal(buildTaxAccountCheck(read({})).pending, null);
});

test('past the most that is listed, the rest are still in the sum', () => {
  const documents = Array.from({ length: mostListed + 2 }, (_, index) => unpaid(String(index), 1n));
  const { pending } = buildTaxAccountCheck(read({ pending: { ledger: 0n, documents } }));
  assert.deepEqual([pending?.documents.amount, pending?.by.length, pending?.unlisted], [String(mostListed + 2), mostListed, 2]);
});

const paged = (pages: { count: number; next: string }[]) => {
  const asked: (string | undefined)[] = [];
  const given = { entry_id: 'e', entry_external_id: 'k', posting_date: '2025-05-01', side: 'SIDE_DEBIT', amount: '5', currency: 'NZD' };
  const listAccountLines = async (_tenant: string, _ledger: string, _account: string, { page_token }: { page_token?: string }) => {
    asked.push(page_token);
    const { count, next } = pages[asked.length - 1];
    return { lines: Array.from({ length: count }, () => given), next_page_token: next };
  };
  const wanted = { tenant: 'tenant', ledgerId: 'ledger', account: 'account', to: '2025-12-31' };
  const read = (perPage = 0) => allLines(asTheLedger({ listAccountLines }) as unknown as Reads, wanted, () => asked.length * perPage);
  return { asked, read };
};

test('every page of the account is read, up to a limit of lines and of time, and a page without lines ends in failure', async () => {
  const two = paged([{ count: 2, next: 'more' }, { count: 1, next: '' }]);
  const lines = await two.read();
  assert.ok(Array.isArray(lines));
  assert.deepEqual(lines.map(({ credit }) => credit), [-5n, -5n, -5n]);
  assert.deepEqual(two.asked, [undefined, 'more']);
  const many = await paged([{ count: mostLines + 1, next: '' }]).read();
  assert.equal('refused' in many && many.refused[0].code, 'too_large');
  await assert.rejects(paged([{ count: 0, next: 'again' }]).read(), /a page without lines/);
  const slow = paged([{ count: 1, next: 'more' }, { count: 1, next: 'still' }]);
  const late = await slow.read(mostReadMillis / 2);
  assert.equal('refused' in late && late.refused[0].code, 'too_large');
  assert.equal(slow.asked.length, 2);
});

test('tax booked after the date is listed, as more owed', () => {
  const late = { account: 'a', role: 'tax', bank: false, code: '820', name: 'GST', kind: 'bank', currency: 'NZD' };
  const rows = [{ ...late, date: '2025-05-30', bookedOn: '2025-06-01', debit: '-150000' }];
  assert.deepEqual(buildTaxAccountCheck(read({ late: rows })).bookedLater?.totals, [{ amount: '150000', currency: 'NZD' }]);
  assert.equal('bookedLater' in buildTaxAccountCheck(read({})), false);
});

test('the check reads what was booked later on the tax account', async () => {
  const late = { role: 'tax', date: '2025-12-30', bookedOn: '2026-01-05', kind: 'coding', currency: 'NZD', debit: '-1500' };
  const database = {
    withTenant: async (_: string, work: (client: object) => unknown) =>
      work({
        query: async (text: string) => {
          if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
          if (text.startsWith('SELECT a.id AS account')) return { rows: [late] };
          if (text.startsWith('SELECT a.id')) return { rows: [{ code: '820', name: 'GST', role: 'tax' }] };
          return { rows: [] };
        },
      }),
  } as unknown as Database;
  const found = await taxAccountCheck(database, asTheLedger({}) as unknown as Reads, 't', '2025-12-31');
  assert.ok(!('refused' in found));
  assert.deepEqual(found.bookedLater?.totals, [{ amount: '1500', currency: 'NZD' }]);
});

test('rounding listed for a bill is turned round, so that positive always adds to the tax to pay', () => {
  const closed = { id: 'a', number: 'N-1', credit: 'CN-1', date: '2026-07-10', tax: 1n };
  const listed = (['invoice', 'bill'] as const).map((kind) => roundingListed({ ...closed, kind }).amount.amount);
  assert.deepEqual(listed, ['1', '-1']);
});
