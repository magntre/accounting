import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { holderOf } from '../documents/file-panel.ts';
import { FilesStore, unfit, type FilesState } from './files-state.ts';

type Ready = Extract<FilesState, { kind: 'ready' }>;

const file = { id: 'f', name: 'Kōwhai receipt.pdf', type: 'application/pdf' as const, bytes: 2400, addedAt: '2026-03-20T12:00:00Z' };
const listed: [number, unknown] = [200, { files: [file], storage: { usedBytes: 2400, quotaBytes: 4000, nearlyFull: false } }];
const refusal = (status: number, code: string, detail?: string): [number, unknown] => [status, { error: { code, requestId: 'r', details: detail ? [{ code: detail }] : [] } }];
const upload = () => new File(['%PDF'], file.name, { type: 'application/pdf' });

async function opened(answer: [number, unknown] = [200, {}], read = listed) {
  const sent: { path: string; headers: unknown }[] = [];
  const api = new Api(async (path, init) => {
    if (init.method === 'POST') sent.push({ path, headers: init.headers });
    const [status, body] = init.method === 'POST' ? answer : read;
    return new Response(JSON.stringify(body), { status });
  });
  const store = new FilesStore(api, holderOf('line', 'a b'));
  await store.load();
  return { store, sent, ready: () => store.state() as Ready };
}

test('a file is sent once with its type and encoded name, and the list is read again', async () => {
  const { store, sent, ready } = await opened();
  await Promise.all([store.add(upload()), store.add(upload())]);
  assert.deepEqual(sent, [{ path: '/api/bank/lines/a%20b/files', headers: { 'Content-Type': 'application/pdf', 'file-name': 'K%C5%8Dwhai%20receipt.pdf' } }]);
  assert.equal(ready().said, 'Attached: Kōwhai receipt.pdf.');
  await store.remove(ready().files[0]!);
  assert.equal(sent[1]!.path, '/api/bank/lines/a%20b/files/f/remove');
});

test('a file that cannot be taken is not sent', async () => {
  const { store, sent, ready } = await opened();
  await store.add(new File(['x'], 'notes.txt', { type: 'text/plain' }));
  assert.equal(ready().problem, 'This is not a PDF, JPEG or PNG file.');
  assert.deepEqual(sent, []);
  assert.equal(unfit({ name: 'a.png', type: 'image/png', size: 0 }), 'The file is empty.');
  for (const [name, type] of [['IMG_1.HEIC', ''], ['photo', 'image/heif']] as const) assert.match(unfit({ name, type, size: 1 }), /^This is not a PDF, JPEG or PNG file\. Save it as a JPEG .*Most Compatible/);
  assert.equal(unfit({ name: 'a.txt', type: 'text/plain', size: 1 }), 'This is not a PDF, JPEG or PNG file.');
  assert.equal(unfit({ name: 'a.png', type: 'image/png', size: 20 * 1024 * 1024 + 1 }), 'The file is over 20 MB.');
  assert.equal(unfit({ name: 'a.png', type: 'image/png', size: 20 * 1024 * 1024 }), '');
});

test('a refusal says what to do, and a lost answer shows what is on the line', async () => {
  for (const [answer, said] of [
    [refusal(400, 'refused', 'file_quota'), /no room left/],
    [refusal(413, 'too_large'), /over 20 MB/],
    [refusal(429, 'too_many_requests'), /Try again/],
    [refusal(503, 'unavailable'), /could not tell.*Reference: r/],
    [refusal(403, 'forbidden'), /permission/],
    [refusal(404, 'not_found'), /no longer there/],
    [refusal(400, 'bad_request'), /was refused\. Nothing was changed/],
    [refusal(415, 'unsupported_media_type'), /not a PDF/],
  ] as const) {
    const { store, ready } = await opened([...answer]);
    await store.add(upload());
    assert.match(ready().problem, said);
    assert.equal(ready().busy, '');
    assert.equal(ready().files.length, 1);
  }
});

test('a list that cannot be read is said to have failed', async () => {
  const { store } = await opened([200, {}], [200, { files: [{ id: 1 }] }]);
  assert.equal(store.state().kind, 'failed');
});

test('a file the books already held is named as it is listed', async () => {
  const { store, ready } = await opened([200, { id: 'f', added: false }]);
  await store.add(new File(['%PDF'], 'again.pdf', { type: 'application/pdf' }));
  assert.equal(ready().said, 'Attached: Kōwhai receipt.pdf. The books already held this file under that name.');
});

test('a list that cannot be read again after a file is sent still says it was attached', async () => {
  let reads = 0;
  const api = new Api(async (_path, init) => new Response(JSON.stringify(init.method === 'POST' ? {} : listed[1]), { status: init.method !== 'POST' && reads++ ? 503 : 200 }));
  const store = new FilesStore(api, holderOf('line', 'a'));
  await store.load();
  await store.add(upload());
  assert.deepEqual(store.state(), { kind: 'failed', problem: 'Attached: Kōwhai receipt.pdf.' });
});

test('a removal reads the list again and says what was done, or why not, in the words of the page', async () => {
  for (const [answer, said, problem] of [
    [[200, {}], 'Taken off the bill: Kōwhai receipt.pdf.', ''],
    [refusal(404, 'not_found'), '', 'That bill or file is no longer there.'],
  ] as const) {
    let reads = 0;
    const api = new Api(async (_path, init) => {
      if (init.method !== 'POST') reads++;
      const [status, body] = init.method === 'POST' ? answer : listed;
      return new Response(JSON.stringify(body), { status });
    });
    const store = new FilesStore(api, { ...holderOf('line', 'a'), noun: 'bill' });
    await store.load();
    await store.remove(file);
    const now = store.state() as Ready;
    assert.deepEqual([reads, now.said, now.problem], [2, said, problem]);
  }
});

test('keeping a removed file says it was kept, and a refusal keeps the button only while another try could work', async () => {
  for (const [answer, said, problem, off] of [
    [[200, {}], 'Kept as a waiting receipt.', /^$/, ''],
    [refusal(503, 'unavailable'), '', /could not tell/, 'f'],
    [refusal(409, 'conflict'), '', /not made a waiting receipt/, ''],
  ] as const) {
    const api = new Api(async (path, init) => {
      const [status, body] = init.method !== 'POST' ? listed : path.endsWith('/keep') ? answer : [200, {}];
      return new Response(JSON.stringify(body), { status });
    });
    const store = new FilesStore(api, holderOf('line', 'a'));
    await store.load();
    await store.remove(file);
    await store.keep();
    const now = store.state() as Ready;
    assert.deepEqual([now.said, now.off], [said, off]);
    assert.match(now.problem, problem);
  }
});
