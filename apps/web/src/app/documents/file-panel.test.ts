import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { test } from 'node:test';
import { signal } from '@angular/core';
import { routes } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { filesAt } from '../files/files-api.ts';
import { holderOf, isImage, mayWithFiles, PageFiles, framePdf, pdfBytes, rememberedOpen, rememberOpen } from './file-panel.ts';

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

const png = { id: 'f', name: 'receipt.png', type: 'image/png' as const, bytes: 10, addedAt: '2026-07-01T00:00:00.000Z' };
const storage = { usedBytes: 10, quotaBytes: 100, nearlyFull: false };
const reader = () => ({ user: { name: 'Robin Vale' }, permissions: ['files.read'] as const });

test('a file listed without its type is a bad answer, not a picture to guess at', async () => {
  const api = { get: async () => ({ files: [{ ...png, type: undefined }], storage }) } as unknown as Api;
  const files = new PageFiles(api, 'sales', () => 'a', reader, held());
  await files.store().load();
  assert.equal(files.store().state().kind, 'failed');
  await assert.rejects(filesAt(api, holderOf('sales', 'a').list, 'a'), { code: 'bad_answer' });
});

test('each kind of document asks for its own files, and only pictures are previewed', async () => {
  const asked: string[] = [];
  const api = { get: async (path: string) => (asked.push(path), { files: [png], storage }) } as unknown as Api;
  for (const kind of ['sales', 'purchases', 'draft'] as const) {
    const files = new PageFiles(api, kind, () => 'a b', reader, held());
    await files.store().load();
    assert.deepEqual(files.chosen(), png);
  }
  assert.deepEqual(asked, ['/api/sales/invoices/a%20b/files', '/api/purchases/bills/a%20b/files', '/api/purchases/drafts/a%20b/files']);
  assert.deepEqual(
    (['sales', 'purchases', 'draft'] as const).map((kind) => holderOf(kind, 'a').remove),
    [routes.salesInvoiceFileRemove, routes.purchaseBillFileRemove, routes.purchaseDraftFileRemove],
  );
  assert.deepEqual((['image/png', 'image/jpeg', 'application/pdf'] as const).map((type) => isImage({ ...png, type })), [true, true, false]);
});

test('a draft takes files with the right to write drafts, a bill with the rights to files', () => {
  const offered = (of: 'draft' | 'purchases', ...permissions: Parameters<typeof mayWithFiles>[1] & {}) => Object.values(mayWithFiles(of, permissions));
  assert.deepEqual(offered('draft', 'files.read', 'purchases.drafts.write'), [true, true, true, false]);
  assert.deepEqual(offered('purchases', 'files.read', 'purchases.drafts.write'), [true, false, false, false]);
  assert.deepEqual(offered('purchases', 'files.read', 'documents.files.add'), [true, true, false, false]);
  assert.deepEqual(offered('purchases', 'files.read', 'documents.files.remove'), [true, false, true, false]);
  assert.deepEqual(offered('draft', 'documents.files.add'), [false, false, false, false]);
});

test('a bank line takes files with its own rights', () => {
  assert.deepEqual(Object.values(mayWithFiles('line', ['files.read', 'bank.lines.files.add'])), [true, true, false, false]);
  assert.deepEqual(Object.values(mayWithFiles('line', ['files.read', 'documents.files.add', 'bank.lines.files.remove'])), [true, false, true, false]);
  assert.equal(mayWithFiles('line', ['files.read', 'bank.lines.files.remove', 'purchases.drafts.write']).keep, true);
  assert.equal(mayWithFiles('line', ['bank.lines.files.remove', 'purchases.drafts.write']).keep, false);
  assert.equal(mayWithFiles('line', ['files.read', 'purchases.drafts.write']).keep, false);
  assert.equal(holderOf('line', 'a').remove, routes.bankLineFileRemove);
});

test('a file just attached is the one shown, with the panel open, and another page starts clean', async () => {
  const other = { ...png, id: 'g', name: 'second.png' };
  const files = [png];
  const api = {
    get: async () => ({ files: [...files], storage }),
    postFile: async () => (files.push(other), { id: 'g' }),
  } as unknown as Api;
  const kept = held();
  rememberOpen(kept, 'Robin Vale', false);
  const source = signal('a');
  const page = new PageFiles(api, 'purchases', source, reader, kept);
  await page.store().load();
  assert.deepEqual([page.open(), page.chosen()?.id], [false, 'f']);
  await page.add(new File(['x'], 'second.png', { type: 'image/png' }));
  assert.deepEqual([page.open(), page.chosen()?.id, rememberedOpen(kept, 'Robin Vale')], [true, 'g', false]);
  const said = () => page.ready()?.said;
  assert.equal(said(), 'Attached: second.png.');
  page.toggle();
  assert.equal(said(), '');
  await page.add(new File(['x'], 'second.png', { type: 'image/png' }));
  page.pick('f');
  assert.deepEqual([said(), page.chosen()?.id], ['', 'f']);
  source.set('b');
  assert.deepEqual([page.ready(), page.picked()], [undefined, '']);
});

test('a file that arrives after another page was opened does not change that page', async () => {
  let arrive = (_answer: unknown) => {};
  const api = { get: async () => ({ files: [png], storage }), postFile: () => new Promise((resolve) => (arrive = resolve)) } as unknown as Api;
  const source = signal('a');
  const kept = held();
  rememberOpen(kept, 'Robin Vale', false);
  const page = new PageFiles(api, 'purchases', source, reader, kept);
  await page.store().load();
  const sent = page.add(new File(['x'], 'late.png', { type: 'image/png' }));
  source.set('b');
  arrive({ id: 'g' });
  await sent;
  assert.deepEqual([page.open(), page.picked()], [false, '']);
});

test('only bytes that start as a PDF are framed, and always as a PDF', async () => {
  const served = (body: string, status = 200) => async () => new Response(body, { status, headers: { 'content-type': 'text/html' } });
  assert.equal((await pdfBytes(served('%PDF-1.4 x'), '/f'))?.type, 'application/pdf');
  assert.equal(await pdfBytes(served('<script>alert(1)</script>'), '/f'), undefined);
  assert.equal(await pdfBytes(served('%PDF-1.4 x', 404), '/f'), undefined);
  assert.equal(await pdfBytes(() => Promise.reject(new TypeError('offline')), '/f'), undefined);
});

test('a framed address is made once the PDF is here and revoked on leaving', async () => {
  const shown: (string | null | undefined)[] = [];
  let leave = () => {};
  await new Promise<void>((framed) => {
    leave = framePdf(async () => new Response('%PDF-1.4'), '/f', (address) => {
      shown.push(address);
      if (address) framed();
    });
  });
  const address = shown.at(-1) ?? '';
  assert.equal(resolveObjectURL(address)?.type, 'application/pdf');
  leave();
  assert.deepEqual(shown, [null, address, undefined]);
  assert.equal(resolveObjectURL(address), undefined);
});

test('bytes that are no PDF frame nothing', async () => {
  const shown: (string | null | undefined)[] = [];
  await new Promise<void>((ended) => {
    framePdf(async () => new Response('<script>alert(1)</script>'), '/f', (address) => {
      shown.push(address);
      if (address === undefined) ended();
    });
  });
  assert.deepEqual(shown, [null, undefined]);
});

test('leaving before the PDF is here stops the download and frames nothing', async () => {
  const shown: (string | null | undefined)[] = [];
  let arrive = (_response: Response) => {};
  let asked: AbortSignal | undefined;
  let read = () => {};
  const readAll = new Promise<void>((resolve) => (read = resolve));
  const load = (_path: string, signal: AbortSignal) => {
    asked = signal;
    return new Promise<Response>((resolve) => (arrive = resolve));
  };
  framePdf(load, '/f', (address) => shown.push(address))();
  const response = new Response('%PDF-1.4');
  const bytes = response.arrayBuffer.bind(response);
  response.arrayBuffer = () => bytes().finally(read);
  arrive(response);
  await readAll;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([asked?.aborted, shown], [true, [null, undefined]]);
});

test('files this browser cannot show are listed, with no panel to close', async () => {
  const pdf = { ...png, id: 'p', name: 'receipt.pdf', type: 'application/pdf' as const };
  const listed = async (files: object[], viewsPdf: boolean) => {
    const api = { get: async () => ({ files, storage }) } as unknown as Api;
    const kept = held();
    rememberOpen(kept, 'Robin Vale', false);
    const page = new PageFiles(api, 'purchases', () => 'a', reader, kept, () => viewsPdf);
    await page.store().load();
    return [page.listed(), page.open()];
  };
  assert.deepEqual(await listed([pdf], false), [true, true]);
  assert.deepEqual(await listed([pdf], true), [false, false]);
  assert.deepEqual(await listed([pdf, png], false), [false, false]);
  assert.deepEqual(await listed([], false), [false, false]);
});

test('adding a file says whether it was attached', async () => {
  const refused = { get: async () => ({ files: [], storage }), postFile: async () => Promise.reject(new ApiError(400, 'bad_file', '')) } as unknown as Api;
  const taken = { get: async () => ({ files: [png], storage }), postFile: async () => ({ id: 'f' }) } as unknown as Api;
  for (const [api, added] of [[refused, false], [taken, true]] as const) {
    const page = new PageFiles(api, 'purchases', () => 'a', reader, held());
    await page.store().load();
    assert.equal(await page.add(new File(['x'], 'receipt.png', { type: 'image/png' })), added);
  }
});
