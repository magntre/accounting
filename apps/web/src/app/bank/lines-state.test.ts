import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { codable, LinesStore, type Ready, nextToCode } from './lines-state.ts';
import type { BankLine } from './bank-api.ts';

const accounts = ['one', 'two'].map((id) => ({ id, label: id, currency: 'NZD', decimals: 2 }));
const line = (id: string) => ({ id, date: '2026-02-03', amount: { amount: '-100', currency: 'NZD' }, description: id, excluded: null, held: false, coding: null });

function store(answer: (path: string) => unknown, asked: string | null = null, holding: string | null = null) {
  const paths: string[] = [];
  const api = new Api(async (path) => {
    paths.push(path);
    const body = await answer(path);
    return new Response(JSON.stringify(body ?? { error: { code: 'not_found', requestId: 'r-9' } }), { status: body ? 200 : 404 });
  });
  return { paths, lines: new LinesStore(api, false, asked, holding) };
}

const served = (path: string) => {
  if (path === '/api/bank/accounts') return { accounts };
  const [, account] = /accounts\/(\w+)\/lines/.exec(path) ?? [];
  return path.includes('before=') ? { lines: [{ ...line(`${account}-old`), held: true }], next: null, open: null, held: null, newer: false } : { lines: [line(path.includes('line=x1') ? 'x1' : account!)], next: 'a/b', open: path.includes('open=true') ? 7 : null, held: path.includes('open=true') ? 0 : null, newer: false };
};

const ready = (lines: LinesStore) => lines.state() as Ready;
const ids = (lines: LinesStore) => ready(lines).lines.map(({ id }) => id);

test('the first account is shown, older lines are added, and choosing starts again', async () => {
  const { lines, paths } = store(served);
  await lines.load();
  await Promise.all([lines.older(), lines.older()]);
  assert.deepEqual(ids(lines), ['one', 'one-old']);
  assert.equal(ready(lines).lines[1]?.held, true);
  assert.equal(paths.at(-1), '/api/bank/accounts/one/lines?before=a%2Fb');
  await lines.older();
  assert.equal(paths.length, 3);
  await lines.choose('two');
  assert.deepEqual(ids(lines), ['two']);
});

test('asking for every line before the accounts have answered still shows the account', async () => {
  const { lines } = store(served);
  const first = lines.load();
  await Promise.all([first, lines.showOnlyOpen(false)]);
  assert.deepEqual([ready(lines).account?.id, ids(lines)], ['one', ['one']]);
});

test('a followed line is asked for once, and marked', async () => {
  const { lines, paths } = store(served, 'two', 'x1');
  await lines.load();
  assert.deepEqual([paths.at(-1), ready(lines).asked, ready(lines).lost], ['/api/bank/accounts/two/lines?line=x1', 'x1', false]);
  await lines.load();
  assert.deepEqual([paths.at(-1), ready(lines).asked], ['/api/bank/accounts/two/lines', '']);
});

test('a line just booked is found again on its account, with every line shown', async () => {
  const paths: string[] = [];
  const api = new Api(async (path) => {
    paths.push(path);
    return new Response(JSON.stringify(served(path)));
  });
  const lines = new LinesStore(api, true);
  await lines.load();
  await lines.find('two', 'x1');
  assert.deepEqual([paths.at(-1), lines.onlyOpen(), ready(lines).account?.id, ready(lines).asked], ['/api/bank/accounts/two/lines?line=x1', false, 'two', 'x1']);
});

test('an answer that starts further down says newer lines come first', async () => {
  const { lines } = store((path) => ({ ...(served(path) as object), newer: path.includes('line=') }), null, 'x1');
  await lines.load();
  assert.equal(ready(lines).newer, true);
  await lines.load();
  assert.equal(ready(lines).newer, false);
});

test('a followed line that the answer does not hold is said to be gone', async () => {
  const { lines } = store(served, null, 'x2');
  await lines.load();
  assert.deepEqual([ids(lines), ready(lines).lost, ready(lines).asked], [['one'], true, '']);
});

test('a followed line that is gone gives the newest lines and says so', async () => {
  const { lines } = store((path) => (path.includes('line=') ? undefined : served(path)), null, 'x1');
  await lines.load();
  assert.deepEqual([ids(lines), ready(lines).lost, ready(lines).asked], [['one'], true, '']);
});

test('a followed line that fails for another reason is not passed over', async () => {
  const { lines } = store((path) => {
    if (path.includes('line=')) throw new Error('offline');
    return served(path);
  }, null, 'x1');
  await lines.load();
  assert.equal(lines.state().kind, 'failed');
});

test('an answer for an account no longer chosen is dropped', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const { lines } = store(async (path) => {
    if (path.includes('before=')) await held;
    return served(path);
  });
  await lines.load();
  const older = lines.older();
  await lines.choose('two');
  release();
  await older;
  assert.deepEqual(ids(lines), ['two']);
});

test('older lines that fail keep the ones on the screen', async () => {
  const { lines } = store((path) => (path.includes('before=') ? undefined : served(path)));
  await lines.load();
  await lines.older();
  assert.deepEqual(ids(lines), ['one']);
  const { older } = ready(lines);
  assert.equal(older instanceof ApiError && older.requestId, 'r-9');
});

test('a failure keeps its reference, and no account is not a failure', async () => {
  const failing = store(() => undefined).lines;
  await failing.load();
  const state = failing.state();
  assert.equal(state.kind === 'failed' && state.error.requestId, 'r-9');
  const empty = store(() => ({ accounts: [] })).lines;
  await empty.load();
  assert.equal(ready(empty).account, undefined);
});

test('a line or account that is not as agreed is a bad answer', async () => {
  const amount = (value: unknown, currency = 'NZD') => ({ amount: { amount: value, currency } });
  const wrong = [
    ...[1, '1.50', '', '+5', '1'.repeat(31)].map((value) => amount(value)),
    amount('1', 'JPY'),
    ...['2026-13-01', '2026-02-30', '2026-2-3'].map((date) => ({ date })),
    { excluded: undefined },
    { excluded: 1 },
    { held: undefined },
    { held: 'true' },
    { description: null },
    { id: 7 },
    { coding: undefined },
    { coding: { state: 'refused' } },
    { gone: false },
    { changed: 'yes' },
  ].map((change) => ({ accounts, lines: [{ ...line('x'), ...change }], next: null, open: null as unknown, held: null as unknown, newer: false }));
  wrong.push({ accounts: [{ ...accounts[0]!, decimals: 9 }], lines: [], next: null, open: null, held: null, newer: false });
  wrong.push({ accounts, lines: [], next: 5 as unknown as null, open: null, held: null, newer: false });
  wrong.push({ accounts, lines: [], next: '' as unknown as null, open: null, held: null, newer: false });
  wrong.push({ accounts, lines: [], next: null, open: null, held: null } as unknown as (typeof wrong)[number]);
  wrong.push({ accounts, lines: [], next: null, open: null, held: null, newer: 'yes' as unknown as boolean });
  for (const count of [undefined, -1, 1.5, '2']) {
    wrong.push({ accounts, lines: [], next: null, open: count, held: null, newer: false });
    wrong.push({ accounts, lines: [], next: null, open: null, held: count, newer: false });
  }
  for (const { accounts: listed, ...page } of wrong) {
    const { lines } = store((path) => (path === '/api/bank/accounts' ? { accounts: listed } : page));
    await lines.load();
    const state = lines.state();
    assert.equal(state.kind === 'failed' && state.error.code, 'bad_answer', JSON.stringify([listed, page]));
  }
});

test('thirty digits and four decimals are accepted', async () => {
  const amount = { amount: '-' + '9'.repeat(30), currency: 'NZD' };
  const { lines } = store((path) =>
    path === '/api/bank/accounts' ? { accounts: [{ ...accounts[0]!, decimals: 4 }] } : { lines: [{ ...line('x'), amount }], next: null, open: null, held: null, newer: false },
  );
  await lines.load();
  assert.equal(ready(lines).lines[0]?.amount.amount, amount.amount);
});

test('loading again keeps the chosen account', async () => {
  const { lines } = store(served);
  await lines.load();
  await lines.choose('two');
  await lines.load();
  assert.deepEqual(ids(lines), ['two']);
});

test('an empty answer is a bad answer, not a page left loading', async () => {
  const lines = new LinesStore(new Api(async () => new Response(null, { status: 204 })));
  await lines.load();
  assert.equal(lines.state().kind, 'failed');
});

test('asked for lines still to code, older ones are asked the same way and the count is kept', async () => {
  const { lines, paths } = store(served);
  await lines.load();
  await lines.showOnlyOpen(true);
  assert.equal(paths.at(-1), '/api/bank/accounts/one/lines?open=true');
  await lines.older();
  assert.equal(paths.at(-1), '/api/bank/accounts/one/lines?open=true&before=a%2Fb');
  assert.equal(ready(lines).open, 7);
  await lines.showOnlyOpen(false);
  assert.equal(paths.at(-1), '/api/bank/accounts/one/lines');
  assert.equal(ready(lines).open, null);
});

test('a booked line stays as on its way, also when older lines arrive after it', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const { lines } = store(async (path) => {
    if (path.includes('before=')) await held;
    return served(path);
  });
  await lines.load();
  const older = lines.older();
  lines.booked('one');
  release();
  await older;
  assert.deepEqual(ids(lines), ['one', 'one-old']);
  assert.equal(ready(lines).lines[0]?.coding?.state, 'pending');
});

test('a line whose coding was taken back is open again in its place', async () => {
  const { lines } = store(served);
  await lines.load();
  lines.booked('one');
  lines.reopened('one');
  assert.deepEqual([ids(lines), ready(lines).lines[0]?.coding], [['one'], null]);
});

test('among lines still to code a booked one leaves and is counted off, and an emptied page is asked again', async () => {
  const { lines, paths } = store(served);
  await lines.load();
  await lines.showOnlyOpen(true);
  const asked = paths.length;
  lines.booked('one');
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(paths.length, asked + 1);
  const last = store(() => ({ accounts, lines: [line('x')], next: null, open: 1, held: 0, newer: false }));
  await last.lines.showOnlyOpen(true);
  await last.lines.load();
  last.lines.booked('x');
  assert.deepEqual([ids(last.lines), ready(last.lines).open], [[], 0]);
});

test('a line left out or put back changes in its place, and leaves the lines still to code', async () => {
  const { lines } = store(() => ({ accounts, lines: [line('one'), line('two')], next: null, open: 2, held: 0, newer: false }));
  await lines.load();
  for (const excluded of ['twice', null]) {
    lines.marked('one', excluded);
    assert.equal(ready(lines).lines[0]!.excluded, excluded);
  }
  await lines.showOnlyOpen(true);
  lines.marked('one', 'twice');
  assert.deepEqual([ids(lines), ready(lines).open], [['two'], 1]);
});

test('a held line is counted apart: one counted as different moves over, and one gone leaves only that count', async () => {
  const waiting = { ...line('h'), held: true };
  const { lines } = store(() => ({ accounts, lines: [waiting, { ...line('g'), held: true }, line('x')], next: null, open: 1, held: 2, newer: false }));
  await lines.showOnlyOpen(true);
  await lines.load();
  lines.counted('h');
  assert.deepEqual([ready(lines).open, ready(lines).held], [2, 1]);
  lines.booked('g');
  assert.deepEqual([ids(lines), ready(lines).open, ready(lines).held], [['h', 'x'], 2, 0]);
});

test('the account asked for is shown first, and an unknown one gives way to the first', async () => {
  const asked = store(served, 'two');
  await asked.lines.load();
  assert.deepEqual(ids(asked.lines), ['two']);
  const unknown = store(served, 'nine');
  await unknown.lines.load();
  assert.deepEqual(ids(unknown.lines), ['one']);
});

test('a coding is taken with the late mark, and refused with any other value for it', async () => {
  const marked = (late: unknown) => store((path) => (path === '/api/bank/accounts' ? { accounts } : { lines: [{ ...line('one'), coding: { state: 'booked', late } }], next: null, open: null, held: null, newer: false })).lines;
  for (const late of [true, undefined]) {
    const taken = marked(late);
    await taken.load();
    assert.equal(ready(taken).lines[0]?.coding?.late, late);
  }
  for (const late of ['yes', false]) {
    const odd = marked(late);
    await odd.load();
    assert.equal(odd.state().kind, 'failed');
    assert.equal((odd.state() as { error: ApiError }).error.code, 'bad_answer');
  }
});

test('the next line to code is the one below, then the nearest one above, then none', () => {
  const next = (lines: string, from: number) => nextToCode([...lines], from, (line) => line === 'o');
  assert.equal(next('o-x-o', 2), 4);
  assert.equal(next('oox', 2), 1);
  assert.equal(next('oxo', 2), 2);
  assert.equal(next('o-x', 3), 0);
  assert.equal(next('---', 1), -1);
});

test('a line the bank withdrew or changed is read with its mark', async () => {
  const plain: BankLine = { ...line('c'), files: 0 };
  const marked: BankLine[] = [{ ...plain, id: 'a', gone: true }, { ...plain, id: 'b', changed: true }];
  const { lines } = store((path) => (path === '/api/bank/accounts' ? { accounts } : { lines: marked, next: null, open: null, held: null, newer: false }));
  await lines.load();
  const state = lines.state();
  assert.deepEqual(state.kind === 'ready' && state.lines, marked);
  assert.deepEqual([plain, ...marked].map(codable), [true, false, true]);
});

test('with nothing left to code, the account with the most lines is named, of those listed here', async () => {
  const figures = [{ id: 'one', label: 'one', toCode: 0, held: 0 }, { id: 'two', label: 'two', toCode: 6, held: 0 }, { id: 'hidden', label: 'hidden', toCode: 9, held: 0 }];
  let fail = false;
  const answer = (path: string) => {
    if (path === '/api/menu/figures') return fail ? undefined : { bankAccounts: figures };
    if (path.includes('/lines')) return { lines: [], next: null, open: 0, held: 0, newer: false };
    return served(path);
  };
  const { lines } = store(answer);
  await lines.showOnlyOpen(true);
  assert.deepEqual(ready(lines).elsewhere, { id: 'two', label: 'two', toCode: 6 });
  await lines.showOnlyOpen(false);
  assert.equal(ready(lines).elsewhere, undefined);
  fail = true;
  await lines.showOnlyOpen(true);
  assert.deepEqual([ready(lines).kind, ready(lines).elsewhere], ['ready', undefined]);
  fail = false;
  figures.splice(0, 3, { id: 'one', label: 'one', toCode: 8, held: 0 }, { id: 'two', label: 'two', toCode: 0, held: 2 });
  await lines.showOnlyOpen(true);
  assert.equal(ready(lines).elsewhere, undefined);
});

test('the other account is named once the last line here is coded', async () => {
  const { lines } = store((path) => {
    if (path === '/api/menu/figures') return { bankAccounts: [{ id: 'two', label: 'two', toCode: 1, held: 0 }] };
    return path.includes('/lines') ? { lines: [line('a')], next: null, open: 1, held: 0, newer: false } : served(path);
  });
  await lines.showOnlyOpen(true);
  assert.equal(ready(lines).elsewhere, undefined);
  await lines.booked('a');
  assert.deepEqual(ready(lines).elsewhere, { id: 'two', label: 'two', toCode: 1 });
});


test('figures that answer after the account was changed name nothing there', async () => {
  let change: (() => Promise<void>) | undefined;
  const { lines } = store((path) => {
    if (path === '/api/menu/figures') {
      void change?.();
      change = undefined;
      return { bankAccounts: [{ id: 'two', label: 'two', toCode: 6, held: 0 }] };
    }
    return path.includes('/lines') ? { lines: [], next: null, open: 0, held: 0, newer: false } : served(path);
  });
  await lines.showOnlyOpen(true);
  change = () => lines.showOnlyOpen(false);
  await lines.showOnlyOpen(true);
  assert.equal(ready(lines).elsewhere, undefined);
});
