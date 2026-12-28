import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Account } from '../../../../../libs/api/src/routes.ts';
import { Api, ApiError } from '../api.ts';
import { accountViews, addAccount, balances, readMapping, saveMapping, type BankAccountView, type BankBalance, type BankMapping } from './accounts-api.ts';
import { AccountsStore } from './accounts-state.ts';
import { accountOf, accountRows, freeAccounts, mappingOf, saveProblem } from './accounts-texts.ts';

const view: BankAccountView = { id: 'a', code: '1000', label: 'Everyday account', currency: 'NZD', decimals: 2, firstDate: '2025-04-01', kind: null };
const money = (amount: string) => ({ amount, currency: 'NZD' });
const balance: BankBalance = { id: 'a', books: money('-12550'), bank: { amount: money('100000'), at: '2026-03-11T12:30:00Z' }, pulledAt: null };
const mapping: BankMapping = { skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee', 'Memo'] };
const given = { code: '1000', label: ' Everyday ', date: 'Date', format: 'DD/MM/YYYY', amount: 'Amount', description: 'Payee\r\n\n Memo ', skip: '', firstDate: '', kind: '' };
const fields = (more: Partial<typeof given> = {}) => new Map(Object.entries({ ...given, ...more }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const api = (answer: (path: string, init: RequestInit) => Response | Promise<Response>) => new Api(async (path, init) => answer(path, init));

test('the form becomes an account, leaving out what was left empty', () => {
  assert.deepEqual(accountOf(fields()), { code: '1000', label: 'Everyday', mapping });
  assert.deepEqual(accountOf(fields({ kind: 'term', firstDate: '2025-04-01' })), { code: '1000', label: 'Everyday', mapping, firstDate: '2025-04-01', kind: 'term' });
  assert.deepEqual(accountOf(fields().set('currency', 'USD')), { code: '1000', label: 'Everyday', mapping, currency: 'USD' });
});

test('what is missing from the form is said before anything is sent', () => {
  for (const [more, said] of [
    [{ code: '' }, /Choose the account/],
    [{ label: ' ' }, /a name/],
    [{ amount: '' }, /date column and of the amount/],
    [{ description: ' \n ' }, /1 to 10 headings/],
    [{ skip: '2.5' }, /from 0 to 100/],
  ] as const) {
    assert.match(accountOf(fields(more)) as string, said);
  }
  const two = fields().set('amounts', 'two').set('moneyIn', ' Credit ').set('moneyOut', 'Debit');
  assert.deepEqual(mappingOf(two), { ...mapping, amount: { in: 'Credit', out: 'Debit' } });
  assert.match(mappingOf(two.set('moneyOut', '')) as string, /money out/);
  assert.match(mappingOf(two.set('moneyOut', 'Credit')) as string, /different/);
  assert.deepEqual(mappingOf(fields({ skip: '3', format: 'YYYY-MM-DD' })), { ...mapping, skip: 3, date: { column: 'Date', format: 'YYYY-MM-DD' } });
});

test('only free asset and liability accounts are offered', () => {
  const chart = [['1000', 'asset'], ['1010', 'asset'], ['2100', 'liability'], ['4000', 'income']].map(([code, type]): Account => ({ code: code!, name: code!, type: type! }));
  chart.push({ code: '1200', name: 'Owed to us', type: 'asset', reserved: true }, { code: '2200', name: 'GST', type: 'liability', reserved: true });
  assert.deepEqual(freeAccounts(chart, [view]).map((account) => account.code), ['1010', '2100']);
});

test('a row shows both balances, the bank’s as at the day in the books’ time zone', () => {
  const [row] = accountRows([view], [balance], 'Pacific/Auckland', 2026);
  assert.deepEqual(row, { id: 'a', label: 'Everyday account', about: 'Account 1000, lines from 1 Apr 2025', books: '−125.50 NZD', bank: '1,000.00 NZD', asAt: 'on 12 Mar', atBank: 'At the bank 1,000.00 NZD on 12 Mar' });
});

test('a balance that could not be read is not shown as nothing', () => {
  const none = accountRows([view], [], 'UTC', 2026)[0]!;
  assert.deepEqual([none.books, none.bank, none.asAt, none.atBank], ['Not read', 'Not read', '', '']);
  const fed = accountRows([view], [{ id: 'a', books: null, bank: null, pulledAt: '2026-03-02T01:00:00Z' }], 'UTC', 2026)[0]!;
  assert.deepEqual([fed.books, fed.bank, fed.asAt], ['Not read', 'The feed gives none', 'bank feed read 2 Mar']);
  assert.equal(fed.atBank, '');
  const unfed = accountRows([view], [{ id: 'a', books: null, bank: null, pulledAt: null }], 'UTC', 2026)[0]!;
  assert.deepEqual([unfed.bank, unfed.asAt, unfed.atBank], ['Only a bank feed gives it', '', '']);
});

test('a refusal is said in words, and a lost answer is not called a failure', () => {
  const refused = new ApiError(400, 'refused', '', [{ code: 'account_taken' }]);
  assert.equal(saveProblem(refused, 'added'), 'Nothing was added. This account in the chart is a bank account already.');
  const undated = new ApiError(400, 'refused', '', [{ code: 'first_date' }]);
  assert.equal(saveProblem(undated, 'added', true), 'Nothing was added. Give the first day of its lines: these books have no opening balances yet to take it from.');
  assert.match(saveProblem(undated, 'added'), /This first day does not work/);
  assert.match(saveProblem(new ApiError(0, 'unreachable', ''), 'saved'), /could not tell whether it was saved/);
  assert.match(saveProblem(new ApiError(403, 'forbidden', ''), 'added'), /permission/);
});

test('answers not as agreed are refused', async () => {
  const answering = (body: unknown) => api(() => json(body));
  assert.deepEqual(await accountViews(answering({ accounts: [view] })), [view]);
  assert.deepEqual(await balances(answering({ date: '2026-03-12', balances: [balance] })), [balance]);
  assert.deepEqual(await readMapping(answering({ mapping }), 'a'), mapping);
  const two = { ...mapping, amount: { in: 'Deposit', out: 'Withdrawal' } };
  assert.deepEqual(await readMapping(answering({ mapping: two }), 'a'), two);
  await saveMapping(answering({ mapping: two }), 'a', two);
  for (const bad of [
    accountViews(answering({ accounts: [{ ...view, firstDate: 'soon' }] })),
    balances(answering({ balances: [{ ...balance, books: 1 }] })),
    balances(answering({ balances: [{ ...balance, books: money('1.5') }] })),
    accountViews(answering({ accounts: [{ ...view, decimals: 7 }] })),
    balances(answering({ balances: [{ ...balance, bank: { amount: null, at: balance.bank!.at } }] })),
    readMapping(answering({ mapping: { ...mapping, date: undefined } }), 'a'),
    readMapping(answering({ mapping: { ...mapping, amount: undefined } }), 'a'),
    readMapping(answering({ mapping: { ...mapping, amount: { in: 'Deposit' } } }), 'a'),
    addAccount(answering({ id: 'a' }), { code: '1000', label: 'x', mapping }),
  ]) {
    await assert.rejects(bad, { code: 'bad_answer' });
  }
});

const server = (post: () => Response | Promise<Response> = () => json({ id: 'b', firstDate: '2025-04-01' })) => {
  let lists = 0;
  const store = new AccountsStore(
    api((path, init) => {
      if (init.method === 'POST') return post();
      if (path.endsWith('/mapping')) return json({ mapping });
      if (path.endsWith('/balances')) return json({}, 503);
      if (path === '/api/accounts') return json({ accounts: [] });
      if (path === '/api/opening') return json({ opening: null });
      if (path === '/api/reports/lines') return json({ lines: [], accounts: [{ code: '1010', general: true }, { code: '1020', general: false }] });
      lists++;
      return json({ accounts: [view] });
    }),
  );
  return { store, lists: () => lists };
};

test('the list is shown without balances when they cannot be read', async () => {
  const { store } = server();
  await store.load();
  const now = store.list();
  assert.deepEqual(now.kind === 'ready' && [now.accounts.length, now.balances instanceof ApiError && now.balances.status, now.chart], [1, 503, []]);
});

test('a first day is asked for only with no account and no opening balances that stand', async () => {
  const entry = { state: 'booked', reversed: false };
  const unread = 'unread';
  for (const [accounts, opening, noStart] of [
    [[], null, true],
    [[], { ...entry, reversed: true }, true],
    [[], { ...entry, state: 'refused' }, true],
    [[], { ...entry, state: 'pending' }, false],
    [[], { ...entry, state: 'conflicted' }, false],
    [[], entry, false],
    [[view], null, false],
    [[], undefined, false],
    [[], unread, false],
  ] as const) {
    const store = new AccountsStore(api((path) => (path !== '/api/opening' ? json({ accounts, balances: [] }) : json({ opening }, opening === unread ? 503 : 200))));
    await store.load();
    const now = store.list();
    assert.deepEqual([now.kind, now.kind === 'ready' && now.noStart], ['ready', noStart]);
  }
});

test('a refused account with its day left empty asks for the day', async () => {
  const { store } = server(async () => json({ error: { code: 'refused', requestId: 'r', details: [{ code: 'first_date' }] } }, 400));
  await store.load();
  for (const [firstDate, undated] of [[undefined, true], ['2025-04-01', false]] as const) {
    await store.add({ code: '1010', label: 'Savings', mapping, firstDate });
    const save = store.save();
    assert.equal(save.kind === 'failed' && save.undated, undated);
  }
});

test('the add form opens with nothing to say when the report lines cannot be read', async () => {
  const store = new AccountsStore(api(() => json({}, 403)));
  await store.open();
  assert.deepEqual([store.form().kind, store.general()], ['add', []]);
});

test('an added account closes the form and reads the list again', async () => {
  const { store, lists } = server();
  await store.load();
  await store.open();
  assert.deepEqual(store.general(), ['1010']);
  await store.add({ code: '1010', label: 'Savings', mapping });
  assert.deepEqual([store.form().kind, store.save(), lists()], ['closed', { kind: 'done', words: 'Added Savings.' }, 2]);
});

test('a refused change keeps the form, and a second press while sending sends nothing', async () => {
  let posts = 0;
  const { store } = server(async () => {
    posts++;
    return json({ error: { code: 'refused', requestId: 'r', details: [{ code: 'bad_mapping' }] } }, 400);
  });
  await store.load();
  await store.columns('a');
  await Promise.all([store.change('a', mapping), store.change('a', mapping)]);
  assert.deepEqual([posts, store.form().kind, store.save().kind], [1, 'columns', 'failed']);
});

test('columns asked for and then closed do not open afterwards', async () => {
  const { store } = server();
  const reading = store.columns('a');
  store.close();
  await reading;
  assert.equal(store.form().kind, 'closed');
});

test('saved columns are sent for that account, close the form and read the list again', async () => {
  const sent: unknown[] = [];
  const { store, lists } = server(() => json({ mapping }));
  const saving = new AccountsStore(api((path, init) => (sent.push([init.method, path, init.body]), json(path.endsWith('/mapping') ? { mapping } : {}))));
  await saving.change('a', mapping);
  assert.deepEqual(sent[0], ['POST', '/api/bank/accounts/a/mapping', JSON.stringify({ mapping })]);
  await store.load();
  await store.columns('a');
  await store.change('a', mapping);
  assert.deepEqual([store.form().kind, store.save(), lists()], ['closed', { kind: 'done', words: 'Saved the columns of its files.' }, 2]);
});

test('an account whose answer was lost is said as added only when it is a new one on the list', async () => {
  for (const [had, later, kind] of [[[], [view], 'done'], [[view], [view], 'failed'], [[], [], 'failed'], [[], [{ ...view, code: '1010' }], 'failed']] as const) {
    let sent = false;
    const store = new AccountsStore(
      api((path, init) => {
        if (init.method !== 'GET') {
          sent = true;
          return json({ error: { code: 'internal' } }, 500);
        }
        if (path.includes('balances')) return json({ accounts: [] });
        if (path === '/api/accounts') return json({ accounts: [] });
        return json({ accounts: sent ? later : had });
      }),
    );
    await store.load();
    await store.add({ code: '1000', label: view.label, mapping });
    assert.equal(store.save().kind, kind);
  }
});
