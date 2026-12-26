import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { contactsProblem, ContactsStore, type Contacts } from './contacts-state.ts';

type Ready = Extract<Contacts, { kind: 'ready' }>;

const row = (id: string) => ({ id, name: `Name ${id}`, email: '', fromSender: false });

function server(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(path);
    return new Response(JSON.stringify(answers[path]), { status: path in answers ? 200 : 500 });
  });
  return { api, asked };
}

const names = (store: ContactsStore) => (store.list() as Ready).contacts.map((contact) => contact.id);

test('a search is kept while more is shown', async () => {
  const { api, asked } = server({
    '/api/contacts?search=caf%C3%A9+%26+co': { contacts: [row('a')], next: 'a' },
    '/api/contacts?search=caf%C3%A9+%26+co&after=a': { contacts: [row('b')], next: null },
  });
  const store = new ContactsStore(api);
  await store.load('café & co');
  await Promise.all([store.more(), store.more()]);
  assert.deepEqual(names(store), ['a', 'b']);
  assert.equal((store.list() as Ready).next, null);
  await store.more();
  assert.equal(asked.length, 2);
});

test('a failed further page keeps what was listed, and a failed load can be tried again', async () => {
  const answers: Record<string, unknown> = { '/api/contacts': { contacts: [row('a')], next: 'a' } };
  const store = new ContactsStore(server(answers).api);
  await store.load();
  await store.more();
  assert.deepEqual(names(store), ['a']);
  assert.equal(((store.list() as Ready).more as ApiError).status, 500);
  delete answers['/api/contacts'];
  await store.load();
  assert.equal(store.list().kind, 'failed');
  answers['/api/contacts'] = { contacts: [], next: null };
  await store.load();
  assert.deepEqual(names(store), []);
});

test('trying again keeps the search', async () => {
  const { api, asked } = server({});
  const store = new ContactsStore(api);
  await store.load('tim');
  await store.load();
  assert.deepEqual(asked, ['/api/contacts?search=tim', '/api/contacts?search=tim']);
  assert.equal(store.list().kind, 'failed');
});

test('an answer that is not a list of contacts fails', async () => {
  const bad = [{ ...row('a'), name: 7 }, { ...row('a'), fromSender: 'no' }, { id: 'a' }, null].map((contact) => ({ contacts: [contact], next: null }));
  for (const body of [...bad, { contacts: [] }, { contacts: [], next: 7 }]) {
    const store = new ContactsStore(server({ '/api/contacts': body }).api);
    await store.load();
    assert.equal(store.list().kind, 'failed');
  }
});

test('an older answer does not replace a newer search', async () => {
  const held: (() => void)[] = [];
  const api = new Api(async (path) => {
    await new Promise<void>((release) => held.push(release));
    return new Response(JSON.stringify({ contacts: [row(path.at(-1)!)], next: null }), { status: 200 });
  });
  const store = new ContactsStore(api);
  const first = store.load('x');
  const second = store.load('y');
  held[1]!();
  await second;
  held[0]!();
  await first;
  assert.deepEqual(names(store), ['y']);
});

test('a further page that arrives after a new search is dropped', async () => {
  let release = () => {};
  const api = new Api(async (path) => {
    if (path.includes('after=')) await new Promise<void>((resolve) => (release = resolve));
    return new Response(JSON.stringify({ contacts: [row(path.at(-1)!)], next: 'n' }), { status: 200 });
  });
  const store = new ContactsStore(api);
  await store.load('x');
  const more = store.more();
  await store.load('y');
  release();
  await more;
  assert.deepEqual(names(store), ['y']);
});

test('the problem says what the person can do', () => {
  assert.match(contactsProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
  assert.match(contactsProblem(new ApiError(0, 'unreachable', '')), /connection/);
  assert.match(contactsProblem(new ApiError(500, 'internal', '')), /could not be loaded/);
});
