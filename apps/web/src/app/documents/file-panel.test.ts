import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { documentFiles, isImage, rememberedOpen, rememberOpen } from './file-panel.ts';

const held = () => {
  const kept = new Map<string, string>();
  return () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }) as unknown as Storage;
};

const refusing = () => {
  throw new Error('storage is off');
};

test('the panel is open until this person closes it, each person for themselves', () => {
  const store = held();
  assert.equal(rememberedOpen(store, 'Robin Vale'), true);
  rememberOpen(store, 'Robin Vale', false);
  assert.deepEqual([rememberedOpen(store, 'Robin Vale'), rememberedOpen(store, 'Sam Reed')], [false, true]);
  rememberOpen(store, 'Robin Vale', true);
  assert.equal(rememberedOpen(store, 'Robin Vale'), true);
});

test('a browser that keeps nothing leaves the panel open and does not fail', () => {
  assert.doesNotThrow(() => rememberOpen(refusing, 'Robin Vale', false));
  assert.equal(rememberedOpen(refusing, 'Robin Vale'), true);
});

test('a file listed without its type is a bad answer, not a picture to guess at', async () => {
  const file = { id: 'f', name: 'receipt.png', bytes: 10, addedAt: '2026-07-01T00:00:00.000Z' };
  const api = { get: async () => ({ files: [file], storage: { usedBytes: 10, quotaBytes: 100, nearlyFull: false } }) } as unknown as Api;
  await assert.rejects(documentFiles(api, 'sales', 'a'), { code: 'bad_answer' });
});

test('each kind of document asks for its own files, and only pictures are previewed', async () => {
  const asked: string[] = [];
  const file = { id: 'f', name: 'receipt.png', type: 'image/png' as const, bytes: 10, addedAt: '2026-07-01T00:00:00.000Z' };
  const api = { get: async (path: string) => (asked.push(path), { files: [file], storage: { usedBytes: 10, quotaBytes: 100, nearlyFull: false } }) } as unknown as Api;
  for (const kind of ['sales', 'purchases', 'draft'] as const) assert.deepEqual(await documentFiles(api, kind, 'a b'), [file]);
  assert.deepEqual(asked, ['/api/sales/invoices/a%20b/files', '/api/purchases/bills/a%20b/files', '/api/purchases/drafts/a%20b/files']);
  assert.deepEqual((['image/png', 'image/jpeg', 'application/pdf'] as const).map((type) => isImage({ ...file, type })), [true, true, false]);
});
