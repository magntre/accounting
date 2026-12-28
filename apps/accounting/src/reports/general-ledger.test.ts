import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generalLedgerCsv } from './export.ts';
import type { Database } from '../database/database.ts';
import { generalLedger, readGeneralLedger, type GeneralLedger, type GeneralLedgerLine } from './general-ledger.ts';
import { asTheLedger } from '../../test/ledger-refusals.ts';

const account = (code: string, ledgerAccount: string | null) => ({ id: code, code, name: code, type: 'asset', ledgerAccount });
const line = (entry_id: string) => ({
  entry_id,
  entry_external_id: entry_id,
  posting_date: '2026-04-01',
  side: 'SIDE_DEBIT' as const,
  amount: '5',
  currency: 'NZD',
});

type Wanted = { from_date?: string; to_date?: string; page_token?: string };

function paged(pages: Record<string, string[][]>) {
  const asked: string[] = [];
  const ledger = {
    listAccountLines: async (tenant: string, ledgerId: string, id: string, wanted: Wanted) => {
      const { from_date, to_date, page_token } = wanted;
      assert.deepEqual([from_date, to_date], [range.from, range.to]);
      const at = Number(page_token || 0);
      assert.deepEqual([tenant, ledgerId], ['t', 'l']);
      if (!pages[id]) throw Object.assign(new Error('the ledger is away'), { code: 14 });
      asked.push(`${id} ${at}`);
      const next = at + 1 < pages[id].length ? String(at + 1) : '';
      return { lines: pages[id][at].map(line), next_page_token: next, locked_through: '', final: id !== 'open' };
    },
  };
  return { asked, ledger: asTheLedger(ledger) };
}

const range = { from: '2026-04-01', to: '2026-04-30', limit: 3 };

test('every page of every opened account is read, and an account that is not opened is not asked', async () => {
  const { asked, ledger } = paged({ one: [['a', 'b'], ['c']], open: [[]] });
  const accounts = [account('100', 'one'), account('200', null), account('300', 'open')];
  const found = await readGeneralLedger(ledger, 't', 'l', accounts, range);
  assert.ok(!('refused' in found));
  assert.deepEqual(found.read.map(({ account, line }) => `${account.code} ${line.entry_id}`), ['100 a', '100 b', '100 c']);
  assert.equal(found.final, false);
  assert.deepEqual(asked.sort(), ['one 0', 'one 1', 'open 0']);
});

test('one line over the limit is refused, and no further page is asked for', async () => {
  const { asked, ledger } = paged({ one: [['a', 'b'], ['c', 'd'], ['e']] });
  const found = await readGeneralLedger(ledger, 't', 'l', [account('100', 'one')], range);
  assert.equal('refused' in found && found.refused[0].code, 'too_large');
  assert.deepEqual(asked, ['one 0', 'one 1']);
});

test('a range of exactly the limit is a file', async () => {
  const { ledger } = paged({ one: [['a', 'b'], ['c']] });
  const found = await readGeneralLedger(ledger, 't', 'l', [account('100', 'one')], range);
  assert.equal(!('refused' in found) && found.read.length, 3);
});

const written = (changes: Partial<GeneralLedgerLine>): GeneralLedgerLine => ({
  date: '2026-04-01',
  code: '100',
  name: 'Bank',
  entryId: 'e',
  key: 'k',
  description: '',
  contact: '',
  documents: [],
  note: '',
  side: 'SIDE_DEBIT',
  amount: '1150',
  currency: 'NZD',
  ...changes,
});

const report = (lines: GeneralLedgerLine[], changes: Partial<GeneralLedger> = {}): GeneralLedger => ({
  to: '2026-03-31',
  homeCurrency: 'NZD',
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  final: true,
  balanced: true,
  chunks: async function* () {
    if (lines.length) yield lines;
  },
  ...changes,
});

async function collected<T>(parts: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const part of parts) all.push(part);
  return all;
}

const whole = async (of: GeneralLedger) => (await collected(generalLedgerCsv(of))).join('');

test('each line has its side, its contact and document, and a home amount only in the home currency', async () => {
  const paid = written({ description: '=1+1', contact: 'Someone', documents: [{ id: 'd7', kind: 'invoice', number: '7', party: 'Someone' }], note: '@paper' });
  const credit = written({ code: '400', name: 'Sales', side: 'SIDE_CREDIT' });
  const foreign = (side: GeneralLedgerLine['side']) => written({ currency: 'USD', amount: '200', side });
  const csv = await whole(report([paid, credit, foreign('SIDE_DEBIT'), foreign('SIDE_CREDIT')]));
  assert.deepEqual(csv.split('\r\n'), [
    'date,code,name,description,contact,document,debit,credit,currency,home amount,entry id,note,line note',
    `2026-04-01,100,Bank,'=1+1,Someone,invoice 7,11.50,,NZD,11.50,e,"accounts of the chart only, read separately and not at one moment",'@paper`,
    '2026-04-01,400,Sales,,,,,11.50,NZD,11.50,e,"accounts of the chart only, read separately and not at one moment",',
    '2026-04-01,100,Bank,,,,2.00,,USD,,e,"accounts of the chart only, read separately and not at one moment",',
    '2026-04-01,100,Bank,,,,,2.00,USD,,e,"accounts of the chart only, read separately and not at one moment",',
    '',
  ]);
});

test('a file whose sides do not meet says so', async () => {
  assert.doesNotMatch(await whole(report([written({})])), /differ/);
  assert.match(await whole(report([written({})], { balanced: false })), /debits and credits differ: the books changed/);
});

test('an amount in a currency this release does not know says that it is in minor units', async () => {
  assert.match(await whole(report([written({ currency: 'ZZZ' })])), /,1150 minor units,,ZZZ,,/);
});

test('a failed read stops the other accounts, and an empty page that promises more is no file', async () => {
  const { asked, ledger } = paged({ one: [[], ['a']] });
  await assert.rejects(readGeneralLedger(ledger, 't', 'l', [account('100', 'one')], range), { code: 14 });
  assert.deepEqual(asked, ['one 0']);
  const many = Array.from({ length: 20 }, (_, at) => account(String(at), at ? 'one' : 'missing'));
  const other = paged({ one: [['a']] });
  await assert.rejects(readGeneralLedger(other.ledger, 't', 'l', many, { ...range, limit: 100 }), { code: 14 });
  assert.ok(other.asked.length < 19, `${other.asked.length}`);
});

test('bills with no number are told apart by the document they are', async () => {
  const bare = (id: string) => ({ id, kind: 'bill', number: '', party: 'Market Stall' });
  const paid = written({ documents: [bare('a'), bare('a'), bare('b')] });
  assert.match(await whole(report([paid])), /,bill with no number; bill with no number,/);
});

test('every line of a long file is written, each thousand with its own documents', async () => {
  const asked: number[] = [];
  const client = {
    query: async (text: string, values: unknown[]) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'l', currency: 'NZD' }] };
      if (text.startsWith('SELECT a.id')) return { rows: [account('100', 'one')] };
      if (!text.startsWith('SELECT p.entry_id')) return { rows: [] };
      const ids = values.find(Array.isArray) as string[];
      asked.push(ids.length);
      return { rows: ids.map((entryId) => ({ entryId, description: `of ${entryId}`, contact: '', note: null, documents: [] })) };
    },
  };
  const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) } as unknown as Database;
  const { ledger } = paged({ one: [Array.from({ length: 1001 }, (_, at) => String(at))] });
  const found = await generalLedger(database, ledger, 't', { from: range.from, to: range.to, code: '100' });
  assert.ok(!('refused' in found));
  const lines = (await collected(found.chunks())).flat();
  assert.deepEqual([asked, lines.length, lines[1000].description], [[1000, 1], 1001, 'of 1000']);
});

test('reading stops when whoever asked has gone', async () => {
  const { asked, ledger } = paged({ one: [['a'], ['b'], ['c']] });
  await assert.rejects(readGeneralLedger(ledger, 't', 'l', [account('100', 'one')], { ...range, abandoned: () => asked.length > 1 }), /nobody is waiting/);
  assert.deepEqual(asked, ['one 0', 'one 1']);
});

test('the lines come by date, entry and account, with their bank text, contacts, documents and warnings', async () => {
  const documents = [
    { id: 'd1', kind: 'invoice', number: '7', party: 'Someone' },
    { id: 'd2', kind: 'invoice', number: '8', party: 'Someone' },
  ];
  const client = {
    query: async (text: string) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'l', currency: 'NZD' }] };
      if (text.startsWith('SELECT a.id')) return { rows: [account('200', 'two'), account('100', 'one')] };
      if (text.startsWith('SELECT p.entry_id')) return { rows: [{ entryId: 'b', description: 'Paid', contact: 'Payee', note: 'paper', documents }] };
      return { rows: [{ key: 'k', date: '2026-04-01', state: 'pending', refusal: null, count: 2 }] };
    },
  };
  const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) };
  const { ledger: undated } = paged({ one: [['b', 'a']], two: [['b', 'z']] });
  const ledger = {
    listAccountLines: async (...asked: Parameters<typeof undated.listAccountLines>) => {
      const page = await undated.listAccountLines(...asked);
      const lines = page.lines.map((given) => (given.entry_id === 'z' ? { ...given, posting_date: '2026-03-31' } : given));
      return { ...page, lines };
    },
  };
  const found = await generalLedger(database as unknown as Database, ledger, 't', { ...range, limit: 10 });
  assert.ok(!('refused' in found));
  assert.equal(found.balanced, false);
  const lines = (await collected(found.chunks())).flat();
  assert.deepEqual(
    lines.map(({ entryId, code }) => [entryId, code]),
    [
      ['z', '200'],
      ['a', '100'],
      ['b', '100'],
      ['b', '200'],
    ],
  );
  const [, , , paid] = (await whole(found)).split('\r\n');
  assert.match(paid, /^2026-04-01,100,100,Paid,Payee; Someone,invoice 7; invoice 8,/);
  assert.match(await whole({ ...found, final: false }), /2 postings up to this date are not booked.*not final/);
});

test('the sides have to meet in each currency by itself', async () => {
  const meets = async (given: [string, 'SIDE_DEBIT' | 'SIDE_CREDIT', string][]) => {
    const client = {
      query: async (text: string) => {
        if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'l', currency: 'NZD' }] };
        if (text.startsWith('SELECT a.id')) return { rows: [account('100', 'one')] };
        return { rows: [] };
      },
    };
    const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) } as unknown as Database;
    const lines = given.map(([currency, side, amount], at) => ({ ...line(String(at)), currency, side, amount }));
    const ledger = asTheLedger({ listAccountLines: async () => ({ lines, next_page_token: '', locked_through: '', final: true }) });
    const found = await generalLedger(database, ledger, 't', { ...range, limit: 10 });
    return !('refused' in found) && found.balanced;
  };
  assert.equal(await meets([['NZD', 'SIDE_DEBIT', '5'], ['USD', 'SIDE_CREDIT', '2'], ['NZD', 'SIDE_CREDIT', '5'], ['USD', 'SIDE_DEBIT', '2']]), true);
  assert.equal(await meets([['NZD', 'SIDE_DEBIT', '5'], ['USD', 'SIDE_CREDIT', '5']]), false);
});

test('the lines of one account keep the order of the ledger, and an account not yet opened is never final', async () => {
  const client = {
    query: async (text: string) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'l', currency: 'NZD' }] };
      if (text.startsWith('SELECT a.id')) return { rows: [account('100', 'one'), account('200', null)] };
      return { rows: [] };
    },
  };
  const database = { withTenant: async (_: string, work: (given: typeof client) => unknown) => work(client) } as unknown as Database;
  const { ledger } = paged({ one: [['b', 'a']] });
  const one = await generalLedger(database, ledger, 't', { ...range, code: '100' });
  assert.ok(!('refused' in one) && one.final);
  assert.deepEqual((await collected(one.chunks())).flat().map(({ entryId }) => entryId), ['b', 'a']);
  const unopened = await generalLedger(database, ledger, 't', { ...range, code: '200' });
  assert.ok(!('refused' in unopened) && !unopened.final);
  const unknown = await generalLedger(database, ledger, 't', { ...range, code: '999' });
  assert.equal('refused' in unknown && unknown.refused[0].code, 'no_account');
});
