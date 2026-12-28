import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { bankUploads, removeUpload, type BankUploadEntry } from './uploads-api.ts';
import { UploadsStore } from './uploads-state.ts';
import { removalProblem, uploadRows } from './uploads-texts.ts';

const entry: BankUploadEntry = { id: 'u1', source: 'file', at: '2026-03-12T12:30:00Z', removedAt: null, lines: 3, excluded: 0, coded: 0, from: '2026-03-10', to: '2026-03-12' };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const api = (answer: (path: string, init: RequestInit) => Response) => new Api(async (path, init) => answer(path, init));

test('a row says when it was taken in, in the books’ time zone, and what it holds', () => {
  const [row] = uploadRows([{ ...entry, excluded: 1 }], 'Pacific/Auckland', 2026);
  assert.deepEqual([row!.what, row!.covered, row!.counts, row!.removable], ['File taken in 13 Mar', '10 Mar to 12 Mar', '3 lines, 1 left out', true]);
});

test('only a file with nothing coded and not removed yet can be removed', () => {
  const rows = uploadRows(
    [
      { ...entry, coded: 2 },
      { ...entry, source: 'feed' },
      { ...entry, removedAt: '2026-03-14T00:00:00Z' },
    ],
    'UTC',
    2026,
  );
  assert.deepEqual(
    rows.map((row) => [row.removable, row.note]),
    [
      [false, 'To remove it, first take back its coded lines.'],
      [false, ''],
      [false, 'Removed 14 Mar'],
    ],
  );
});

test('a refusal is said in words, and a lost answer is not called a failure', () => {
  assert.equal(removalProblem(new ApiError(409, 'conflict', '', [{ code: 'coded' }])), 'Nothing was removed. Some of its lines are coded. Take them back on Lines to code first.');
  assert.match(removalProblem(new ApiError(0, 'unreachable', '')), /could not tell whether/);
  assert.match(removalProblem(new ApiError(403, 'forbidden', '')), /permission/);
  assert.equal(removalProblem(new ApiError(400, 'refused', '', [{ code: 'no_upload' }])), 'It was removed already.');
  assert.match(removalProblem(new ApiError(400, 'refused', '', [{ code: 'feed_line' }])), /Leave those lines out/);
  assert.match(removalProblem(new ApiError(400, 'refused', '', [{ code: 'toString' }])), /could not be accepted/);
  assert.equal(removalProblem(new ApiError(400, 'invalid', '')), 'Nothing was removed. Try again.');
});

test('answers not as agreed are refused', async () => {
  for (const bad of [
    ...[{ lines: -1 }, { excluded: 1.5 }, { coded: '0' }, { source: 'post' }, { at: 'later' }, { removedAt: 'soon' }, { from: '12/03/2026' }, { to: 3 }, { id: '' }].map((wrong) =>
      bankUploads(api(() => json({ uploads: [{ ...entry, ...wrong }], next: null })), 'a'),
    ),
    bankUploads(api(() => json({ uploads: [entry] })), 'a'),
    removeUpload(api(() => json({ removed: -1 })), 'u1'),
  ]) {
    await assert.rejects(bad, { code: 'bad_answer' });
  }
});

const server = (removal: () => Response = () => json({ removed: 3 })) => {
  const asked: string[] = [];
  const store = new UploadsStore(
    api((path, init) => {
      asked.push(`${init.method ?? 'GET'} ${path}`);
      if (init.method === 'POST') return removal();
      return json(path.includes('before=') ? { uploads: [{ ...entry, id: 'u0' }], next: null } : { uploads: [entry], next: 'u1' });
    }),
  );
  return { store, asked };
};

test('older ones are added after those shown', async () => {
  const { store, asked } = server();
  await store.show('a');
  await store.older();
  const now = store.list();
  assert.deepEqual(now.kind === 'ready' && [now.uploads.map((upload) => upload.id), now.next], [['u1', 'u0'], null]);
  assert.equal(asked.at(-1), 'GET /api/bank/accounts/a/uploads?before=u1');
});

test('nothing is removed until it is confirmed, and the list is read again after', async () => {
  const { store, asked } = server();
  await store.show('a');
  store.ask('u1');
  store.keep();
  await store.remove();
  assert.equal(asked.length, 1);
  store.ask('u1');
  await store.remove();
  assert.deepEqual(asked.slice(1), ['POST /api/bank/uploads/u1/remove', 'GET /api/bank/accounts/a/uploads']);
  assert.deepEqual(store.removal(), { kind: 'removed', lines: 3 });
});

test('a refused removal is kept to be said, and another account starts clean', async () => {
  const { store } = server(() => json({ error: { code: 'conflict', requestId: 'r', details: [{ code: 'coded' }] } }, 409));
  await store.show('a');
  store.ask('u1');
  await store.remove();
  const removal = store.removal();
  assert.match(removal.kind === 'failed' ? removalProblem(removal.error) : '', /coded/);
  await store.show('b');
  assert.equal(store.removal().kind, 'idle');
});

const later = () => {
  const waiting: ((answer: Response) => void)[] = [];
  const store = new UploadsStore(new Api(() => new Promise<Response>((done) => waiting.push(done))));
  const answer = async (body: unknown, status = 200, at = 0) => {
    waiting.splice(at, 1)[0]!(json(body, status));
    await new Promise((done) => setImmediate(done));
  };
  return { store, answer };
};

test('older ones asked for before a reload do not bring back what the reload no longer has', async () => {
  const { store, answer } = later();
  void store.show('a');
  await answer({ uploads: [entry], next: 'u1' });
  void store.load();
  void store.older();
  await answer({ uploads: [], next: null });
  await answer({ uploads: [{ ...entry, id: 'u0' }], next: null });
  const now = store.list();
  assert.deepEqual(now.kind === 'ready' && now.uploads, []);
});

test('older ones that cannot be loaded leave the list as it was', async () => {
  const { store, answer } = later();
  void store.show('a');
  await answer({ uploads: [entry], next: 'u1' });
  void store.older();
  await answer({}, 500);
  const now = store.list();
  assert.deepEqual(now.kind === 'ready' && [now.uploads.length, now.problem?.status], [1, 500]);
});

test('a removal answered after another account was chosen says nothing there', async () => {
  const { store, answer } = later();
  void store.show('a');
  await answer({ uploads: [entry], next: null });
  store.ask('u1');
  void store.remove();
  void store.show('b');
  await answer({ uploads: [], next: null }, 200, 1);
  await answer({ removed: 3 });
  assert.equal(store.removal().kind, 'idle');
});

test('a removal whose answer was lost is said as done once the upload reads as removed', async () => {
  for (const [removedAt, kind] of [['2026-03-14T00:00:00Z', 'removed'], [null, 'failed']] as const) {
    let sent = false;
    const store = new UploadsStore(
      api((path, init) => {
        if (init.method === 'GET') return json({ uploads: [{ ...entry, removedAt: sent ? removedAt : null }], next: null });
        sent = true;
        return json({ error: { code: 'internal' } }, 500);
      }),
    );
    await store.show('a');
    store.ask('u1');
    await store.remove();
    assert.equal(store.removal().kind, kind);
  }
});
