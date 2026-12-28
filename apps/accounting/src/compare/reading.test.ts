import assert from 'node:assert/strict';
import test from 'node:test';
import { asTheLedger } from '../../test/ledger-refusals.ts';
import { compareCommands } from '../compare-commands.ts';
import type { Database } from '../database/database.ts';
import type { Ledger } from '../ledger.ts';
import { judgeCompareMapping, type CompareMapping } from './mapping.ts';
import { compareTrialBalance } from './trial-balance.ts';

const written = JSON.stringify({ code: 'Code', amount: 'Value', retained: '960' });
const mapping = judgeCompareMapping(written) as CompareMapping;
const chart = [
  ['090', 'asset'],
  ['200', 'income'],
  ['960', 'equity'],
].map(([code, type]) => ({ id: code, code, name: code, type, ledgerAccount: code, role: null, reportLine: null }));
const march = { startsOn: '2000-01-01', balanceMonth: 3 };

function database({ history = [march] as object[], opened = '', tenants = new Set<string>(), rates = [] as object[], wanted = [] as unknown[][], seen = [] as object[], asked = [] as unknown[][], documents = [] as object[], open = [] as unknown[][], whole = [] as object[], entries = [] as unknown[][], paidLater = [] as object[], paidAsked = [] as unknown[][] } = {}) {
  const answers: [RegExp, object[]][] = [
    [/^SELECT country/, [{ country: 'NZ' }]],
    [/^SELECT starts_on/, history],
    [/^SELECT r\.id/, []],
    [/^SELECT p\.posting_date/, opened ? [{ date: opened, profit: false }] : []],
    [/^SELECT ledger_id/, [{ ledgerId: 'ledger', currency: 'NZD' }]],
    [/^SELECT a\.id, a\.code/, documents.length ? chart.map((account) => (account.code === '090' ? { ...account, role: 'receivable' } : account)) : chart],
    [/^SELECT external_id/, []],
    [/FROM rates/, rates],
    [/WHERE open\s+LIMIT/, documents],
    [/min\(day\)/, paidLater],
    [/FROM bill_drafts/, []],
    [/^SELECT posting_date/, opened ? [{ date: opened }] : []],
    [/AS what/, seen],
    [/FROM sent_invoices/, []],
    [/FROM documents d\s+CROSS JOIN LATERAL/, whole],
  ];
  const query = async (text: string, values: unknown[] = []) => {
    if (/FROM rates/.test(text)) wanted.push(values);
    if (/AS what/.test(text)) asked.push(values);
    if (/WHERE open\s+LIMIT/.test(text)) open.push(values);
    if (/min\(day\)/.test(text)) paidAsked.push(values);
    if (/FROM documents d\s+CROSS JOIN LATERAL/.test(text)) entries.push(values);
    return { rows: answers.find(([asked]) => asked.test(text))![1] };
  };
  return {
    withTenant: async (tenant: string, work: (client: object) => unknown) => {
      tenants.add(tenant);
      return work({ query });
    },
  } as unknown as Database;
}

const balances: Record<string, [string, bigint][]> = {
  '2027-05-31': [
    ['090', 1000n],
    ['200', -1000n],
  ],
  '2027-03-31': [['200', -700n]],
};

const ledger = ({ abroad = '', also = '', scale = 1n, asked = [] as string[], final = true, moving = false } = {}) =>
  asTheLedger({
    getTrialBalance: async (tenant: string, _: string, date: string) => {
      asked.push(`${tenant} ${date}`);
      const rows = (balances[date] ?? []).map(([code, small]) => [code, small * scale] as const).map(([code, net]) => ({
        account_id: code,
        external_id: code,
        currency: code === abroad ? 'USD' : 'NZD',
        debits: String(net > 0n ? net : 0n),
        credits: String(net < 0n ? -net : 0n),
      }));
      if (also) rows.push(...rows.filter((row) => row.account_id === abroad).map((row) => ({ ...row, currency: also })));
      if (moving && date === '2027-03-31') rows.forEach((row) => (row.credits = String(Number(row.credits) + asked.length)));
      return { rows, final, locked_through: date };
    },
  }) as unknown as Ledger;

const theirs = 'Code,Value\n090,10.00\n200,-3.00\n960,-7.00\n';
const compared = (text = theirs, held = database(), read = ledger(), date = '2027-05-31') =>
  compareTrialBalance(held, read, 'tenant', Buffer.from(text), { date, mapping, maxAgeDays: 7 });
const code = async (result: ReturnType<typeof compared>) => {
  const found = await result;
  return 'refused' in found ? found.refused[0].code : null;
};

test('the year up to the date is read for the tenant asked, and earlier profit moves to retained earnings', async () => {
  const tenants = new Set<string>();
  const asked: string[] = [];
  const found = await compared(theirs, database({ tenants }), ledger({ asked }));
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.differences, found.small, found.unmatched], [[], [], []]);
  assert.deepEqual([...tenants], ['tenant']);
  assert.deepEqual([...new Set(asked)], ['tenant 2027-03-31', 'tenant 2027-05-31']);
});

test('a foreign balance is compared at the rate of the day and marked', async () => {
  const usd = { currency: 'USD', date: '2027-05-31', quoted: '2', quote: 'home_per_foreign' };
  const wanted: unknown[][] = [];
  const found = await compared(theirs, database({ rates: [usd], wanted }), ledger({ abroad: '090' }));
  assert.ok(!('refused' in found));
  assert.deepEqual(wanted, [['tenant', 'USD', '2027-05-31', 7]]);
  assert.deepEqual(found.differences.map(({ code, theirs, ours, foreign }) => [code, theirs, ours, foreign]), [
    ['090', 1000n, 2000n, true],
    [null, 0n, -2000n, false],
  ]);
});

test('what the books see is put under the account that differs', async () => {
  const seen = [{ what: 'uncoded', code: '090', amount: '-100', earlierYear: false }];
  const asked: unknown[][] = [];
  const found = await compared('Code,Value\n090,11.00\n200,-3.00\n960,-8.00\n', database({ seen, asked }));
  assert.deepEqual(asked, [['tenant', '2027-05-31', 'NZD', '2027-04-01']]);
  assert.ok(!('refused' in found));
  assert.deepEqual(found.causes.map(({ what, parts }) => [what, parts]), [['uncoded', [{ line: '090', amount: -100n }]]]);
  assert.deepEqual(found.differences, []);
});

test('an open invoice of exactly what differs on what is owed is named, asked for the tenant and date', async () => {
  const documents = [{ id: 'i1', kind: 'invoice', number: 'S-1', date: '2027-05-10', currency: 'NZD', total: '100', paid: '0' }];
  const open: unknown[][] = [];
  const paidAsked: unknown[][] = [];
  const found = await compared('Code,Value\n090,9.00\n200,-3.00\n960,-6.00\n', database({ documents, open, paidAsked, paidLater: [{ id: 'i1', day: '2027-06-03' }] }));
  assert.deepEqual(paidAsked, [['tenant', '2027-05-31', ['i1']]]);
  assert.ok(!('refused' in found));
  assert.deepEqual(open, [['tenant', '2027-05-31']]);
  assert.deepEqual(found.differences[0]!.open, [{ of: 'invoice S-1 of 2027-05-10', link: { to: 'invoice', id: 'i1' }, paidOn: '2027-06-03' }]);
});

test('the booking of each unpaid open document is read, and one that fits is a cause', async () => {
  const documents = [
    { id: 'a', kind: 'invoice', number: 'S-1', party: 'A', date: '2027-05-10', currency: 'NZD', total: '100', paid: '0' },
    { id: 'b', kind: 'invoice', number: 'S-2', party: 'B', date: '2027-05-10', currency: 'NZD', total: '100', paid: '50' },
  ];
  const whole = [
    { key: 'a', code: '090', role: 'receivable', earlierYear: false, amount: '100' },
    { key: 'a', code: '200', role: null, earlierYear: false, amount: '-100' },
  ];
  const entries: unknown[][] = [];
  const found = await compared('Code,Value\n090,9.00\n200,-2.00\n960,-7.00\n', database({ documents, whole, entries }));
  assert.ok(!('refused' in found));
  assert.deepEqual(entries, [['tenant', '2027-05-31', 'NZD', '2027-04-01', ['a']]]);
  assert.deepEqual(found.causes.map(({ what, found: named }) => [what, named.map(({ of }) => of)]), [['missing', ['invoice S-1 of 2027-05-10']]]);
  assert.deepEqual(found.differences, []);
});

test('with more open documents than the limit none is named, as the list is not whole', async () => {
  const documents = Array.from({ length: 10001 }, () => ({ kind: 'invoice', number: 'S-1', date: '2027-05-10', currency: 'NZD', total: '100', paid: '0' }));
  const entries: unknown[][] = [];
  const found = await compared('Code,Value\n090,9.00\n200,-3.00\n960,-6.00\n', database({ documents, entries }));
  assert.ok(!('refused' in found));
  assert.deepEqual([found.differences[0]!.open, entries], [[], []]);
});

test('on the first day of the year the year before ends the day earlier', async () => {
  const asked: string[] = [];
  await compared(theirs, database(), ledger({ asked }), '2027-04-01');
  assert.deepEqual([...new Set(asked)], ['tenant 2027-03-31', 'tenant 2027-04-01']);
});

test('what cannot be compared is refused by name', async () => {
  assert.equal(await code(compared(theirs, database({ opened: '2027-06-01' }))), 'before_opening');
  assert.equal(await code(compared(theirs, database({ history: [] }))), 'no_balance_date');
  assert.equal(await code(compared('Code,Value\n090,10.00\n')), 'unbalanced');
  const unrated = await compared(theirs, database(), ledger({ abroad: '090', also: 'EUR' }));
  assert.ok('refused' in unrated);
  assert.deepEqual(unrated.refused.map(({ code, value }) => [code, value]), [['no_rate', 'USD'], ['no_rate', 'EUR']]);
  const vast = { currency: 'USD', date: '2027-05-31', quoted: '1000000000', quote: 'home_per_foreign' };
  assert.equal(await code(compared(theirs, database({ rates: [vast] }), ledger({ abroad: '090', scale: 10n ** 12n }))), 'too_large');
  assert.equal(await code(compared(theirs, database(), ledger({ final: false, moving: true }))), 'changed_while_reading');
  assert.equal(await code(compared(theirs, database(), ledger({ final: false }))), null);
  assert.equal(await code(compared(theirs, database(), ledger({ abroad: '200' }))), 'foreign_profit');
});

test('the command exits 0 when the two agree, 4 when they differ and 2 when the file or date is refused', async () => {
  const run = async (file: string, date = '2027-05-31') => {
    const said: string[] = [];
    const output = { say: (line: string) => said.push(line), warn: () => {} };
    const host = { input: async () => Buffer.from(file) };
    const services = { database: database(), ledger: ledger() };
    const act = compareCommands['compare trial-balance'].act;
    const exit = await act(services, { tenant: 'tenant', date, mapping: written }, output, host as never, {});
    return { exit, said };
  };
  const agreed = await run(theirs);
  assert.deepEqual([agreed.exit, agreed.said.at(-1)], [0, 'the two agree']);
  const unmatched = await run(`${theirs}999,1.00\n998,-1.00\n`);
  assert.deepEqual([unmatched.exit, unmatched.said.at(-1)], [4, 'no account of the chart for 998: theirs -1.00']);
  assert.equal((await run('Code,Value\n090,10.01\n200,-3.00\n960,-7.01\n')).exit, 4);
  assert.equal((await run('Code,Value\n090,1.00\n')).exit, 2);
  assert.equal((await run(theirs, '31/05/2027')).exit, 2);
});
