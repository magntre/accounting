import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BillDraftFields } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { billFields, chargesGst, codesFor, currenciesFor, emptyBill, stillNeeded, textOf, typedTotal, type BillText } from './bill-draft.ts';
import { BillFormStore, saveProblem } from './bill-form-state.ts';
import { accountGroups, forBills, type Choices } from './repeat-draft.ts';

const code = (name: string) => ({ code: name, label: name, direction: 'purchase' as const, supplyInfo: false, reasons: [] });
const choices: Choices = {
  registered: true,
  accounts: [{ code: '6100', name: 'Software', type: 'expense', role: null }],
  taxCodes: ['standard_purchase', 'zero_purchase', 'exempt', 'outside'].map(code),
};

const typed: BillText = {
  ...emptyBill('USD'),
  supplier: ' Cloud Tools ',
  number: ' CT-7 ',
  date: '2026-07-03',
  lines: [{ key: 1, description: '', account: '6100', taxCode: 'outside', amount: '1,200.50', tax: null }],
};

test('what is typed becomes a draft bill in its currency', () => {
  assert.deepEqual(billFields(typed, 2, true), {
    supplier: 'Cloud Tools',
    number: 'CT-7',
    date: '2026-07-03',
    dueDate: null,
    currency: 'USD',
    reference: null,
    note: null,
    lines: [{ description: null, account: '6100', amount: '120050', taxCode: 'outside', tax: null }],
  });
});

test('an unfinished bill is kept as it is, and says what approval needs', () => {
  const half: BillText = { ...typed, supplier: ' ', number: '', date: '', lines: [{ ...typed.lines[0]!, account: '', amount: '' }] };
  assert.deepEqual(billFields(half, 2, true), {
    supplier: null,
    number: null,
    date: null,
    dueDate: null,
    currency: 'USD',
    reference: null,
    note: null,
    lines: [{ description: null, account: null, amount: null, taxCode: 'outside', tax: null }],
  });
  assert.deepEqual(stillNeeded(half, choices, 2), ['the supplier', 'the bill date', 'an account and an amount on line 1']);
  assert.deepEqual(stillNeeded(typed, choices, 2), []);
  assert.equal(billFields(emptyBill('NZD'), 2, true), 'Write something from the bill first.');
  assert.equal(billFields({ ...typed, dueDate: '2026-07-02' }, 2, true), 'The due date is before the bill date.');
  for (const amount of ['ten', '10,000,000,000,000.00', '-10,000,000,000,000.00'])
    assert.match(billFields({ ...typed, lines: [{ ...typed.lines[0]!, amount }] }, 2, true) as string, /^Line 1: the amount cannot be read/);
});

test('a saved draft goes into the form and back unchanged', () => {
  const line = { description: 'Seats', account: '6100', amount: '120050', taxCode: 'standard_purchase', tax: '150' };
  const stored: BillDraftFields = { supplier: 'Cloud Tools', number: 'CT-7', date: '2026-07-03', dueDate: '2026-07-20', currency: null, reference: 'PO 4', note: 'Yearly', lines: [line] };
  const text = textOf({ id: 'd1', revision: 3, ...stored }, 'NZD', 2);
  assert.deepEqual(billFields(text, 2, true), { ...stored, currency: 'NZD' });
  assert.deepEqual((billFields(text, 2, false) as BillDraftFields).lines, [{ ...line, taxCode: null, tax: null }]);
  assert.deepEqual(stillNeeded({ ...text, lines: [{ ...text.lines[0]!, amount: '0' }] }, choices, 2), ['an amount on line 1']);
});

test('a foreign bill lists the codes without New Zealand GST first', () => {
  const codes = (foreign: boolean) => codesFor(choices, foreign).taxCodes.map((each) => each.code);
  assert.deepEqual(codes(true), ['outside', 'zero_purchase', 'standard_purchase', 'exempt']);
  assert.deepEqual(codes(false), ['standard_purchase', 'zero_purchase', 'exempt', 'outside']);
  assert.deepEqual(currenciesFor('NZD'), ['NZD', 'USD', 'EUR']);
});

test('only a line whose code charges GST asks about the tax invoice', () => {
  const asks = (...codes: (string | null)[]) => chargesGst(codes.map((taxCode) => ({ taxCode })));
  assert.equal(asks('exempt', 'zero_purchase', 'outside', null), false);
  assert.equal(asks('exempt', 'standard_purchase'), true);
});

test('the total follows what is typed and is not guessed', () => {
  const line = typed.lines[0]!;
  assert.equal(typedTotal([line, { ...line, key: 2, amount: '-0.50' }, { ...line, key: 3, amount: '' }], 2), '1,200.00');
  assert.equal(typedTotal([line, { ...line, key: 2, amount: 'ten' }], 2), 'Not yet known');
});

function api(answers: (path: string, body?: unknown) => unknown) {
  const asked: { path: string; body?: unknown }[] = [];
  const answer = async (path: string, body?: unknown) => {
    asked.push({ path, body });
    return answers(path, body);
  };
  return { asked, api: { get: answer, post: answer } as unknown as Api };
}

const books = { currency: 'NZD', decimals: 2, today: '2026-07-10' };
const money = { amount: '100', currency: 'NZD' };
const row = { id: 'b1', number: 'CT-6', party: 'Cloud Tools', date: '2026-06-03', dueDate: null, currency: 'NZD', sent: false, decimals: 2, total: money, paid: money, credited: money, owing: money, notBooked: money };

test('the account and code of the supplier’s last bill are offered, and fill only empty lines', async () => {
  const { asked, api: server } = api((path) => {
    if (path.startsWith('/api/journals/choices')) return choices;
    if (path.startsWith('/api/contacts')) return { contacts: [{ id: 'c1', name: 'Cloud Tools', email: '', fromSender: false }], next: null };
    if (path.startsWith('/api/purchases/bills?')) return { documents: [{ ...row, id: 'b0', party: 'Cloud Tools Europe' }, { ...row, id: 'v1', number: 'CT-7', isVoid: true }, row], next: null };
    return { ...row, contact: null, net: money, tax: money, lines: [{ account: { code: '6100', name: 'Software' }, taxCode: 'outside', net: money, tax: money, gross: money }], payments: [], credits: [], history: [], booking: { state: 'booked', refusal: null }, voided: null, actions: [] };
  });
  const store = new BillFormStore(server, 'id-1');
  await store.load(books);
  await store.supplier('Cloud Tools');
  await store.supplier('Cloud Tools ');
  assert.deepEqual(store.suppliers(), ['Cloud Tools']);
  assert.equal(asked.filter(({ path }) => path.startsWith('/api/contacts')).length, 1);
  await store.chosen();
  assert.deepEqual(store.last(), { number: 'CT-6', account: '6100', accountName: 'Software', taxCode: 'outside' });
  const second = store.addLine();
  store.line(second, { account: '6200' });
  store.useLast();
  assert.deepEqual(store.text().lines.map(({ account, taxCode }) => [account, taxCode]), [['6100', 'outside'], ['6200', '']]);
});

test('saving sends one draft under one id, and says what stopped it', async () => {
  let fail = true;
  let conflict = false;
  const { asked, api: server } = api((path, body) => {
    if (path.startsWith('/api/journals/choices')) return choices;
    if (conflict) throw new ApiError(409, 'changed', '');
    if (fail) throw new ApiError(503, 'unavailable', '');
    return { ...(body as object), revision: 1 };
  });
  const store = new BillFormStore(server, 'id-1');
  await store.load(books);
  assert.equal(await store.save(), null);
  assert.deepEqual(store.saving(), { kind: 'writing', problem: 'Write something from the bill first.' });
  await store.supplier('A');
  store.change({ number: '7' });
  await store.date('2026-07-03');
  store.line(1, { account: '6100', taxCode: 'outside', amount: '10' });
  assert.equal(await store.save(), null);
  assert.match((store.saving() as { problem: string }).problem, /saving it again unchanged is safe/);
  conflict = true;
  assert.equal(await store.save(), null);
  assert.equal((store.saving() as { saved: string }).saved, 'id-1');
  conflict = false;
  fail = false;
  assert.equal(await store.save(), 'id-1');
  assert.deepEqual(asked.filter(({ path }) => path === '/api/purchases/drafts').map(({ body }) => (body as { id: string }).id), ['id-1', 'id-1', 'id-1']);
  assert.match(saveProblem(new ApiError(409, 'conflict', '')), /saved already/);
});

test('a draft changed meanwhile is shown anew and not overwritten', async () => {
  let revision = 1;
  const { asked, api: server } = api((path, body) => {
    if (path.startsWith('/api/journals/choices')) return choices;
    const stored = billFields(typed, 2, true) as BillDraftFields;
    if (!body) return { id: 'd1', revision, ...stored, number: `CT-${revision}`, repeated: false };
    if ((body as { revision: number }).revision !== revision) throw new ApiError(409, 'conflict', '');
    return { id: 'd1', revision: revision + 1, ...stored };
  });
  const store = new BillFormStore(server, 'd1', true);
  await store.load(books);
  store.change({ note: 'mine' });
  revision = 2;
  assert.equal(await store.save(), null);
  assert.equal(store.text().number, 'CT-2');
  assert.equal(store.text().note, '');
  assert.match((store.saving() as { problem: string }).problem, /was changed while you were here/);
  assert.equal(await store.save(), 'd1');
  assert.deepEqual(asked.filter(({ body }) => body).map(({ body }) => (body as { revision: number }).revision), [1, 2]);
});

test('a draft’s stored tax goes when the currency changes, and a draft that is gone closes the form', async () => {
  let gone = false;
  const { api: server } = api((path, body) => {
    if (path.startsWith('/api/journals/choices')) return choices;
    if (gone) throw new ApiError(404, 'not_found', '');
    const stored = billFields(typed, 2, true) as BillDraftFields;
    return { id: 'd1', revision: 1, ...stored, lines: [{ ...stored.lines[0]!, tax: '150' }], repeated: false, ...(body as object) };
  });
  const store = new BillFormStore(server, 'd1', true);
  await store.load(books);
  store.change({ note: 'kept' });
  assert.equal(store.text().lines[0]!.tax, '150');
  store.change({ currency: 'EUR' });
  assert.equal(store.text().lines[0]!.tax, null);
  gone = true;
  assert.equal(await store.save(), null);
  assert.equal(store.opened().kind, 'closed');
  await store.load(books);
  assert.equal(store.opened().kind, 'closed');
});

test('a draft that cannot be read again, or is in an unknown currency, saves nothing', async () => {
  let saved = false;
  let currency = 'USD';
  const { api: server } = api((path, body) => {
    if (path.startsWith('/api/journals/choices')) return choices;
    if (body) {
      saved = true;
      throw new ApiError(409, 'conflict', '');
    }
    if (saved) throw new ApiError(503, 'unavailable', '');
    return { id: 'd1', revision: 1, ...(billFields(typed, 2, true) as BillDraftFields), currency, repeated: false };
  });
  const store = new BillFormStore(server, 'd1', true);
  await store.load(books);
  assert.equal(await store.save(), null);
  assert.match((store.saving() as { problem: string }).problem, /Nothing was saved/);
  saved = false;
  currency = 'JPY';
  await store.load(books);
  assert.equal(store.opened().kind, 'closed');
});

test('a bill offers the accounts without a special use and the one for sales', () => {
  const account = (code: string, role: 'sales' | 'payable' | null) => ({ code, name: code, type: 'income' as const, role });
  const { accounts } = forBills({ registered: true, taxCodes: [], accounts: [account('200', 'sales'), account('270', null), account('800', 'payable')] });
  assert.deepEqual(accounts.map(({ code }) => code), ['200', '270']);
});

test('a purchase offers costs and assets first and keeps the other accounts', () => {
  const account = (code: string, type: string) => ({ code, name: code, type, role: null });
  const groups = accountGroups([account('1500', 'asset'), account('4000', 'income'), account('6100', 'expense'), account('2000', 'liability')]);
  assert.deepEqual(groups.map(({ label, accounts }) => [label, accounts.map(({ code }) => code)]), [
    ['Costs and assets', ['1500', '6100']],
    ['Other accounts', ['4000', '2000']],
  ]);
  assert.deepEqual(accountGroups([account('6100', 'expense')]).map(({ label }) => label), ['Costs and assets']);
});

test('a form says it was changed until what is in it is saved or put back', async () => {
  const { api: server } = api((path, body) => (path.startsWith('/api/journals/choices') ? choices : { ...(body as object), revision: 1 }));
  const store = new BillFormStore(server, 'id-1');
  assert.equal(store.changed(), false);
  await store.load(books);
  assert.equal(store.changed(), false);
  store.change({ number: 'CT-7' });
  assert.equal(store.changed(), true);
  store.change({ number: '' });
  assert.equal(store.changed(), false);
  store.change({ number: 'CT-7' });
  assert.ok(await store.save());
  assert.equal(store.changed(), false);
});
