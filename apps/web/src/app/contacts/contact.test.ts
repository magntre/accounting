import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { contactProblem, ContactStore, detailsOf, savingProblem } from './contact-state.ts';

const contact = { id: 'a', name: 'Harbour Cafe', email: '', country: 'NZ', addressLines: ['1 Wharf Road'], taxNumber: '', fromSender: false, changedAt: '2026-01-02T03:04:05.000Z', sales: [], purchases: [], more: false };
const typed = { name: ' Harbour Cafe ', email: ' a@harbour.example ', country: ' nz', address: ' 1 Wharf Road \n\n Napier ', taxNumber: ' 12 ' };

function server(answer: (method: string) => [number, unknown]) {
  const sent: { path: string; body: unknown }[] = [];
  const api = new Api(async (path, init) => {
    if (init.method === 'POST') sent.push({ path, body: JSON.parse(init.body as string) });
    const [status, body] = answer(init.method!);
    return new Response(JSON.stringify(body), { status });
  });
  return { api, sent };
}

test('what is typed is tidied into the details', () => {
  assert.deepEqual(detailsOf(typed), { name: 'Harbour Cafe', email: 'a@harbour.example', country: 'NZ', addressLines: ['1 Wharf Road', 'Napier'], taxNumber: '12' });
});

test('a change and an addition send what was typed, and only a change the time it was read', async () => {
  const { api, sent } = server((method) => [200, method === 'GET' ? contact : { id: 'a' }]);
  const changing = new ContactStore(api, 'a');
  await changing.load();
  assert.equal(await changing.save(typed), 'a');
  const adding = new ContactStore(api, null);
  await adding.load();
  assert.equal(adding.now().kind, 'new');
  assert.equal(await adding.save(typed), 'a');
  assert.deepEqual(sent, [
    { path: '/api/contacts/a', body: { ...detailsOf(typed), changedAt: contact.changedAt } },
    { path: '/api/contacts', body: detailsOf(typed) },
  ]);
});

test('a change over another change is not saved and says so', async () => {
  const refused = { error: { code: 'conflict', requestId: 'r1', details: [{ code: 'contact_changed', message: '' }] } };
  const store = new ContactStore(server((method) => (method === 'GET' ? [200, contact] : [409, refused])).api, 'a');
  await store.load();
  assert.equal(await store.save(typed), null);
  assert.equal(store.problem()?.stale, true);
  assert.equal(store.problem()?.requestId, '');
  assert.equal(store.saving(), false);
  await store.load();
  assert.equal(store.problem(), null);
});

test('a late answer for the contact left behind changes nothing', async () => {
  const waiting = new Map<string, (name: string) => void>();
  const api = new Api((path) => new Promise((resolve) => waiting.set(path, (name) => resolve(new Response(JSON.stringify({ ...contact, name }))))));
  const store = new ContactStore(api, 'a');
  const first = store.load();
  const second = store.open('b');
  waiting.get('/api/contacts/b')!('Harbour Marine');
  waiting.get('/api/contacts/a')!('Harbour Cafe');
  await Promise.all([first, second]);
  const now = store.now();
  assert.equal(now.kind === 'ready' && now.contact.name, 'Harbour Marine');
});

test('a save answered after the page is left leads nowhere', async () => {
  for (const leave of [(store: ContactStore) => store.close(), (store: ContactStore) => void store.open('b')]) {
    const store = new ContactStore(server(() => [200, { ...contact, id: 'b' }]).api, null);
    await store.load();
    const saving = store.save(typed);
    leave(store);
    assert.equal(await saving, null);
  }
});

test('an older answer for the same contact does not replace a newer one', async () => {
  const waiting: ((name: string) => void)[] = [];
  const api = new Api(() => new Promise((resolve) => waiting.push((name) => resolve(new Response(JSON.stringify({ ...contact, name }))))));
  const store = new ContactStore(api, 'a');
  const loads = [store.load(), store.load()];
  waiting[1]('Harbour Marine');
  waiting[0]('Harbour Cafe');
  await Promise.all(loads);
  const now = store.now();
  assert.equal(now.kind === 'ready' && now.contact.name, 'Harbour Marine');
});

test('nothing is sent for a contact that has not been read', async () => {
  const { api, sent } = server(() => [404, {}]);
  const store = new ContactStore(api, 'a');
  assert.equal(await store.save(typed), null);
  await store.load();
  assert.equal(await store.save(typed), null);
  assert.equal(sent.length, 0);
});

test('a failure without a named reason keeps its reference', async () => {
  const store = new ContactStore(server(() => [500, { error: { code: 'internal', requestId: 'r2' } }]).api, null);
  await store.load();
  await store.save(typed);
  assert.equal(store.problem()?.requestId, 'r2');
});

test('a second press while saving sends nothing more', async () => {
  const { api, sent } = server(() => [200, { id: 'b' }]);
  const store = new ContactStore(api, null);
  await store.load();
  assert.deepEqual(await Promise.all([store.save(typed), store.save(typed)]), ['b', null]);
  assert.equal(sent.length, 1);
});

test('each refusal says what to do', () => {
  const refused = (code: string, more: object = {}) => savingProblem(new ApiError(409, 'conflict', '', [{ code, ...more }]));
  assert.match(refused('contact_exists', { value: 'b' }).words, /already a contact/);
  assert.equal(refused('contact_exists', { value: 'b' }).other, 'b');
  assert.match(refused('from_sender').words, /changed there/);
  for (const [column, words] of [['name', /name of up to/], ['email', /email address/], ['country', /two capital letters/], ['addressLines', /6 lines/], ['taxNumber', /tax number/]] as const) {
    assert.match(refused('bad_contact', { column }).words, words);
  }
  assert.match(savingProblem(new ApiError(0, 'unreachable', '')).words, /may not have been saved/);
  assert.match(savingProblem(new ApiError(403, 'forbidden', '')).words, /not allowed/);
  assert.match(contactProblem(new ApiError(404, 'not_found', '')), /not in the books/);
});

test('a contact with an open invoice is read', async () => {
  const money = { amount: '100', currency: 'NZD' };
  const open = { id: 'i', number: 'INV-1', party: 'Harbour Cafe', date: '2026-01-05', dueDate: '2026-02-20', currency: 'NZD', decimals: 2, sent: false, total: money, credited: { amount: '0', currency: 'NZD' }, paid: { amount: '0', currency: 'NZD' }, owing: money, notBooked: { amount: '0', currency: 'NZD' } };
  const store = new ContactStore(server(() => [200, { ...contact, sales: [open] }]).api, 'a');
  await store.load();
  assert.equal(store.now().kind, 'ready');
});

test('an answer that is not a contact fails', async () => {
  const wrong = { addressLines: [1], sales: [{}], purchases: null, changedAt: undefined, fromSender: 'no', more: 0, country: null, taxNumber: 1, email: null, name: 2 };
  for (const body of Object.entries(wrong).map(([field, value]) => ({ ...contact, [field]: value }))) {
    const store = new ContactStore(server(() => [200, body]).api, 'a');
    await store.load();
    assert.equal(store.now().kind, 'failed');
  }
});
