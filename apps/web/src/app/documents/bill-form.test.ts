import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { billFields, chargesGst, codesFor, currenciesFor, emptyBill, typedTotal, type BillText } from './bill-draft.ts';
import { BillFormStore, saveProblem } from './bill-form-state.ts';
import type { Choices } from './repeat-draft.ts';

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
  assert.deepEqual(billFields(typed, choices, 2), {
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

test('what an approval would need is asked for before saving', () => {
  const said = (change: Partial<BillText>) => billFields({ ...typed, ...change }, choices, 2);
  assert.equal(said({ supplier: ' ' }), 'Say who the supplier is.');
  assert.equal(said({ number: '' }), 'Write the number on the bill.');
  assert.equal(said({ date: '' }), 'Say the date of the bill.');
  assert.equal(said({ dueDate: '2026-07-02' }), 'The due date is before the bill date.');
  assert.equal(said({ lines: [{ ...typed.lines[0]!, account: '' }] }), 'Line 1: choose an account.');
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
    if (path.startsWith('/api/purchases/bills?')) return { documents: [{ ...row, id: 'b0', party: 'Cloud Tools Europe' }, row], next: null };
    return { ...row, contact: null, net: money, tax: money, lines: [{ account: { code: '6100', name: 'Software' }, taxCode: 'outside', net: money, tax: money, gross: money }], payments: [], credits: [], history: [], booking: { state: 'booked', refusal: null }, voided: null, actions: [] };
  });
  const store = new BillFormStore(server, 'id-1');
  await store.load(books);
  await store.supplier('Cloud Tools');
  await store.supplier('Cloud Tools ');
  assert.deepEqual(store.suppliers(), ['Cloud Tools']);
  assert.equal(asked.filter(({ path }) => path.startsWith('/api/contacts')).length, 1);
  await store.chosen();
  assert.deepEqual(store.last(), { number: 'CT-6', account: '6100', taxCode: 'outside' });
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
  assert.deepEqual(store.saving(), { kind: 'writing', problem: 'Say who the supplier is.' });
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
