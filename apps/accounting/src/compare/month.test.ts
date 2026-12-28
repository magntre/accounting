import assert from 'node:assert/strict';
import test from 'node:test';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import type { Database } from '../database/database.ts';
import type { Ledger } from '../ledger.ts';
import { judgeCompareMapping, type CompareMapping } from './mapping.ts';
import { compareEntries } from './month.ts';

const entries = { account: 'Account', amount: 'Amount', date: { column: 'Date', format: 'YYYY-MM-DD' }, reference: 'Ref' };
const written = { code: 'Code', amount: 'Value', accounts: { Sales: '200' }, entries };
const mapping = judgeCompareMapping(JSON.stringify(written)) as CompareMapping;

const chart = [
  ['090', 'asset'],
  ['200', 'income'],
  ['210', 'income'],
].map(([code, type]) => ({ id: code, code, name: code, type, ledgerAccount: code, role: null, reportLine: null }));

const database = {
  withTenant: async (_: string, work: (client: object) => unknown) =>
    work({
      query: async (text: string) => {
        if (/^SELECT ledger_id/.test(text)) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
        if (/^SELECT a\.id, a\.code/.test(text)) return { rows: chart };
        if (/^SELECT p\.entry_id/.test(text)) return { rows: [{ entryId: 'e1', description: null, contact: 'Ana', documents: [{ id: 'i1', kind: 'invoice', number: 'INV-1', party: 'Ana' }] }] };
        return { rows: [] };
      },
    }),
} as unknown as Database;

const booked: Record<string, [string, string, 'SIDE_DEBIT' | 'SIDE_CREDIT', string, string?][]> = {
  '090': [['e2', '2027-06-02', 'SIDE_DEBIT', '500']],
  '200': [['e1', '2027-05-04', 'SIDE_CREDIT', '900']],
  '210': [['e3', '2027-05-09', 'SIDE_CREDIT', '70', 'USD']],
};

const ledger = (asked: string[] = []) =>
  asTheLedger({
    listAccountLines: async (tenant: string, _: string, account: string, { from_date, to_date }: { from_date: string; to_date: string }) => {
      asked.push(`${tenant} ${account} ${from_date} ${to_date}`);
      const lines = (booked[account] ?? []).map(([entry_id, posting_date, side, amount, currency = 'NZD']) => ({ entry_id, entry_external_id: entry_id, posting_date, side, amount, currency }));
      return { lines, next_page_token: '', final: true, locked_through: '' };
    },
  }) as unknown as Ledger;

const file = 'Date,Account,Amount,Ref\n2027-04-30,Sales,-1.00,\n2027-05-04,Sales,-8.00,INV-1\n2027-05-31,090,5.00,\n2027-05-05,Sundry,2.00,\n';
const compared = (codes: string[], text = file, held = mapping, asked: string[] = []) =>
  compareEntries(database, ledger(asked), 'tenant', Buffer.from(text), { date: '2027-05-31', codes, mapping: held });

test('the entries of the month are paired for the accounts asked, the rest counted', async () => {
  const asked: string[] = [];
  const found = await compared(['090', '200', '210'], file, mapping, asked);
  assert.ok(!('refused' in found));
  assert.deepEqual(asked, ['090', '200', '210'].map((code) => `tenant ${code} 2027-05-01 2027-06-14`));
  assert.deepEqual([found.from, found.waiting, found.outside, found.unmatched, found.foreign], ['2027-05-01', 0, 1, [{ code: 'Sundry', rows: 1 }], ['210']]);
  assert.deepEqual(
    found.accounts.map(({ code, explained, items }) => [code, explained, items.map(({ kind }) => kind)]),
    [['090', '-500', ['other_day']], ['200', '-100', ['other_amount']], ['210', '0', []]],
  );
  assert.deepEqual(found.accounts[1].items[0].ours, { code: '200', day: '2027-05-04', amount: '-900', description: 'Ana', entryId: 'e1', documents: [{ id: 'i1', kind: 'invoice', number: 'INV-1' }] });
});

test('accounts counted together are asked and answered as one line', async () => {
  const found = await compared(['200 + 210']);
  assert.ok(!('refused' in found));
  assert.deepEqual(found.accounts.map(({ code, items }) => [code, items.length]), [['200 + 210', 1]]);
});

test('entries are not compared without their columns, known codes and a file that reads', async () => {
  const bare = judgeCompareMapping(JSON.stringify({ code: 'Code', amount: 'Value' })) as CompareMapping;
  const refusals = await Promise.all([compared(['200'], file, bare), compared([]), compared(['999']), compared(['200', '200']), compared(['200'], 'Date,Account,Amount,Ref\nsoon,200,1.00,\n')]);
  assert.deepEqual(
    refusals.map((found) => 'refused' in found && found.refused[0].code),
    ['no_matching', 'unknown_code', 'unknown_code', 'unknown_code', 'bad_date'],
  );
  const long = 'Date,Account,Amount,Ref\n' + '2027-05-04,200,1.00,\n'.repeat(20_001);
  const over = await compared(['200'], long);
  assert.deepEqual('refused' in over && over.refused[0].code, 'too_large');
  for (const wrong of [{ ...entries, code: 'x' }, { ...entries, date: undefined }, 'all']) {
    assert.ok('refused' in judgeCompareMapping(JSON.stringify({ ...written, entries: wrong })));
  }
});
