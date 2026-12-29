import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { allow, allowMore, asked, cancel, connections, end, keep } from './assistants-api.ts';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const answering = (body: unknown) => new Api(async () => json(body));
const wanted = { client: 'https://assistant.example/client.json', name: null, redirectHost: 'assistant.example', local: false, scopes: ['books.reports'] };
const row = { id: 'a', client: wanted.client, user: 'Robin Vale', yours: true, scopes: ['books.reports'], levels: {}, allowed: '2026-07-01T02:30:00Z', ends: '2026-09-29T02:30:00Z' };

test('answers as agreed are taken', async () => {
  const redirect = 'https://assistant.example/back?code=1';
  assert.deepEqual(await asked(answering(wanted), 'abc'), wanted);
  assert.equal(await allow(answering({ redirect }), 'abc', '123456', ['books.reports'], {}), redirect);
  assert.equal(await cancel(answering({ redirect }), 'abc'), redirect);
  assert.deepEqual(await connections(answering({ address: null, connections: [row] })), { address: null, connections: [row] });
});

test('answers not as agreed are refused, and the browser is sent only to https', async () => {
  for (const bad of [
    asked(answering({ ...wanted, local: 'no' }), 'abc'),
    asked(answering({ ...wanted, scopes: undefined }), 'abc'),
    asked(answering({ ...wanted, name: 1 }), 'abc'),
    allow(answering({}), 'abc', '123456', ['books.reports'], {}),
    allow(answering({ redirect: 'javascript:alert(1)' }), 'abc', '123456', ['books.reports'], {}),
    cancel(answering({ redirect: 'http://assistant.example/back' }), 'abc'),
    connections(answering({ connections: [row] })),
    connections(answering({ address: null, connections: [{ ...row, ends: 'soon' }] })),
    connections(answering({ address: null, connections: [{ ...row, scopes: undefined }] })),
    connections(answering({ address: null, connections: [{ ...row, levels: undefined }] })),
  ]) {
    await assert.rejects(bad, { code: 'bad_answer' });
  }
});

test('a request and a connection are named in the path as one part', async () => {
  const paths: string[] = [];
  const api = new Api(async (path) => {
    paths.push(path);
    return json(wanted);
  });
  await asked(api, 'a/b');
  await end(api, 'c/d');
  await allowMore(api, 'e/f', '123456', {});
  await keep(api, 'g/h');
  assert.deepEqual(paths, ['/api/assistants/requests/a%2Fb/details', '/api/assistants/connections/c%2Fd', '/api/assistants/connections/e%2Ff/allow', '/api/assistants/connections/g%2Fh/keep']);
});
