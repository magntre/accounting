import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import type { DocumentDetail } from './documents-api.ts';
import { changedLine, emptyText, fieldsFrom, fromBill, fromRepeat, withFirst, type Choices, type RepeatText } from './repeat-draft.ts';
import { RepeatFormStore, saveProblem, focusAfterSave } from './repeat-form-state.ts';

const choices: Choices = {
  registered: true,
  accounts: [{ code: '6100', name: 'Rent', type: 'expense', role: null }],
  taxCodes: [{ code: 'standard_purchase', label: 'GST 15%', direction: 'purchase', supplyInfo: false, reasons: [] }],
};

const typed: RepeatText = {
  ...emptyText('NZD'),
  supplier: ' Harbour Property ',
  first: '2026-07-01',
  day: '1',
  dueDays: '14',
  lines: [{ key: 1, description: '', account: '6100', taxCode: 'standard_purchase', amount: '2,300', tax: null }],
};

const fields = {
  supplier: 'Harbour Property',
  currency: 'NZD',
  reference: null,
  note: null,
  lines: [{ description: null, account: '6100', amount: '230000', taxCode: 'standard_purchase', tax: null }],
  day: 1,
  everyMonths: 1,
  first: '2026-07-01',
  last: null,
  dueDays: 14,
};

test('what is typed becomes the bill to repeat', () => {
  assert.deepEqual(fieldsFrom(typed, choices, 2), fields);
  assert.deepEqual(fieldsFrom(fromRepeat(fields, 2), choices, 2), fields);
});

test('what is missing or cannot be read is said, naming the line', () => {
  const line = typed.lines[0]!;
  const said = (change: Partial<RepeatText>) => fieldsFrom({ ...typed, ...change }, choices, 2);
  assert.equal(said({ supplier: ' ' }), 'Say who the supplier is.');
  assert.equal(said({ lines: [{ ...line, account: '9999' }] }), 'Line 1: choose an account.');
  assert.equal(said({ lines: [line, { ...line, key: 2, taxCode: '' }] }), 'Line 2: choose a GST code.');
  for (const amount of ['', '0', '1.234', 'ten', '10000000000000.00', '-10000000000000.00']) {
    assert.match(said({ lines: [{ ...line, amount }] }) as string, /^Line 1: write an amount/);
  }
  for (const [amount, minor] of [['-23.00', '-2300'], ['9999999999999.99', '999999999999999'], ['-9999999999999.99', '-999999999999999']]) {
    assert.deepEqual(said({ lines: [{ ...line, amount: amount! }], everyMonths: '120', dueDays: '365' }), { ...fields, everyMonths: 120, dueDays: 365, lines: [{ ...fields.lines[0], amount: minor }] });
  }
  for (const everyMonths of ['0', '121']) assert.match(said({ everyMonths }) as string, /^Every how many months/);
  assert.equal(said({ first: '' }), 'Say the date of the first one.');
  assert.match(said({ day: '32' }) as string, /^Day of the month/);
  assert.equal(said({ last: '2026-06-30' }), 'The last date is before the first.');
  assert.match(said({ dueDays: '366' }) as string, /^Days to pay/);
});

test('books without GST ask for no code and send none that an older bill left behind', () => {
  const line = { ...typed.lines[0]!, tax: '30000' };
  assert.deepEqual(fieldsFrom({ ...typed, lines: [line] }, { ...choices, registered: false, taxCodes: [] }, 2), { ...fields, lines: [{ ...fields.lines[0], taxCode: null }] });
});

test('a kept tax figure is dropped when its amount or code changes, and the day follows the first date until written', () => {
  const line = { ...typed.lines[0]!, tax: '30000' };
  assert.equal(changedLine(line, { description: 'x' }).tax, '30000');
  assert.deepEqual([changedLine(line, { amount: '1' }).tax, changedLine(line, { taxCode: '' }).tax], [null, null]);
  assert.equal(withFirst({ ...typed, day: '' }, '2026-07-31').day, '31');
  assert.equal(withFirst({ ...typed, day: '31' }, '2026-06-30').day, '31');
});

const money = (amount: string) => ({ amount, currency: 'NZD' });
const bill = {
  party: 'Harbour Property',
  currency: 'NZD',
  date: '2026-05-31',
  dueDate: '2026-06-14',
  reference: null,
  note: null,
  lines: [{ description: 'Rent', account: { code: '6100', name: 'Rent' }, taxCode: 'standard_purchase', gross: money('230000') }],
} as unknown as DocumentDetail;

test('a bill fills the form with its next date from today, keeping the day of a long month', () => {
  const text = fromBill(bill, 2, '2026-08-10');
  assert.deepEqual([text.first, text.day, text.dueDays, text.lines[0]!.amount], ['2026-08-31', '31', '14', '2,300.00']);
  assert.equal(fromBill(bill, 2, '2026-05-01').first, '2026-06-30');
  assert.equal(fromBill({ ...bill, dueDate: null }, 2, '2026-05-01').dueDays, '');
});

const books = { currency: 'NZD', decimals: 2, today: '2026-08-10' };
const journalChoices = { registered: true, accounts: [...choices.accounts, { code: '2200', name: 'GST', type: 'liability', role: 'tax' }], taxCodes: [...choices.taxCodes, { code: 'standard_sale', label: 'Sale', direction: 'sale', supplyInfo: false, reasons: [] }] };

const answering = (...answers: [number, unknown][]) => {
  const asked: { path: string; body: unknown }[] = [];
  const api = new Api(async (path, init) => {
    asked.push({ path: String(path), body: init.body ? JSON.parse(init.body as string) : undefined });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, asked };
};

const due = { error: { code: 'refused', requestId: 'r', details: [{ code: 'repeat_past', value: '2' }] } };

const fill = (store: RepeatFormStore) => {
  store.change({ supplier: 'Harbour Property', dueDays: '14' });
  store.first('2026-07-01');
  store.line(1, { account: '6100', taxCode: 'standard_purchase', amount: '2300' });
};

test('one whose first date is past is asked about with the count, and then sent as meant', async () => {
  const { api, asked } = answering([200, journalChoices], [400, due], [200, {}]);
  const store = new RepeatFormStore(api, 'new-id');
  await store.load({}, books);
  const opened = store.opened();
  assert.ok(opened.kind === 'ready');
  assert.deepEqual([opened.choices.accounts.map(({ code }) => code), opened.choices.taxCodes.length], [['6100'], 1]);
  fill(store);
  assert.equal(await store.save(), false);
  assert.deepEqual(store.step(), { kind: 'asking', drafts: 2 });
  assert.equal(await store.save(true), true);
  assert.deepEqual(asked.slice(1).map(({ body }) => body), [{ ...fields, id: 'new-id' }, { ...fields, id: 'new-id', past: true }]);
});

test('writing something after being asked closes the question', async () => {
  const store = new RepeatFormStore(answering([200, journalChoices], [400, due]).api);
  await store.load({}, books);
  fill(store);
  await store.save();
  store.first('2026-09-01');
  assert.deepEqual(store.step(), { kind: 'writing' });
});

test('a change is sent with the revision that was read, and a stopped one cannot be changed', async () => {
  const stored = { ...fields, id: 'r', revision: 3, stopped: false };
  const { api, asked } = answering([200, journalChoices], [200, { repeats: [stored] }], [200, {}]);
  const store = new RepeatFormStore(api);
  await store.load({ id: 'r' }, books);
  store.change({ supplier: 'Harbour Holdings' });
  assert.equal(await store.save(), true);
  assert.deepEqual(asked.at(-1), { path: '/api/purchases/repeats/r', body: { ...fields, supplier: 'Harbour Holdings', revision: 3 } });

  const stopped = new RepeatFormStore(answering([200, journalChoices], [200, { repeats: [{ ...stored, stopped: true }] }]).api);
  await stopped.load({ id: 'r' }, books);
  assert.equal(stopped.opened().kind, 'closed');
});

test('a second press while saving does not send again', async () => {
  const { api, asked } = answering([200, journalChoices], [200, {}]);
  const store = new RepeatFormStore(api);
  await store.load({}, books);
  fill(store);
  assert.deepEqual(await Promise.all([store.save(), store.save()]), [true, false]);
  assert.equal(asked.length, 2);
});

test('one in a currency whose decimals are not known is not opened', async () => {
  const stored = { ...fields, currency: 'JPY', id: 'r', revision: 1, stopped: false };
  const store = new RepeatFormStore(answering([200, journalChoices], [200, { repeats: [stored] }]).api);
  await store.load({ id: 'r' }, books);
  assert.equal(store.opened().kind, 'closed');
});

test('a refusal says what to do', async () => {
  const store = new RepeatFormStore(answering([200, journalChoices], [409, { error: { code: 'conflict', requestId: 'r' } }]).api);
  await store.load({}, books);
  fill(store);
  await store.save();
  const step = store.step();
  assert.match(step.kind === 'writing' ? step.problem! : '', /Look at the list/);
  const broken = { status: 500, requestId: 'req-7', details: [] } as unknown as Parameters<typeof saveProblem>[0];
  assert.match(saveProblem(broken), /may or may not have been saved.*Reference: req-7$/);
  const far = { status: 400, details: [{ code: 'repeat_too_far', value: '72' }] } as unknown as Parameters<typeof saveProblem>[0];
  assert.match(saveProblem(far), /^72 drafts would be due already/);
});

test('the question about past drafts puts the focus on the answer that changes nothing', () => {
  assert.equal(focusAfterSave({ kind: 'asking', drafts: 3 }), '[data-back]');
  assert.equal(focusAfterSave({ kind: 'writing' }), undefined);
});
