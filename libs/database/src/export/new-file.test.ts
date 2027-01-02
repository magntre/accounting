import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { writeNewFile } from './new-file.ts';

let folder: string;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'export-'));
});
after(() => rm(folder, { recursive: true }));

const running = new AbortController().signal;

const write = (path: string, chunks: AsyncIterable<Buffer>, signal: AbortSignal) =>
  writeNewFile(path, signal, (into) => into(chunks));

async function* parts(...texts: string[]) {
  for (const text of texts) yield Buffer.from(text);
}

test('a new file holds the parts and only its owner can read it', async () => {
  const path = join(folder, 'new');
  assert.equal(await write(path, parts('one', 'two'), running), 'written');
  assert.equal(await readFile(path, 'utf8'), 'onetwo');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('a file that is there is not overwritten, and nothing is read for it', async () => {
  const path = join(folder, 'there');
  await writeFile(path, 'kept');
  async function* unread(): AsyncGenerator<Buffer> {
    assert.fail('read');
  }
  assert.equal(await write(path, unread(), running), 'exists');
  assert.equal(await readFile(path, 'utf8'), 'kept');
});

test('a failure or a stop leaves no file', async () => {
  const path = join(folder, 'half');
  async function* broken() {
    yield Buffer.from('one');
    throw new Error('broken');
  }
  await assert.rejects(write(path, broken(), running), /broken/);
  await assert.rejects(stat(path), { code: 'ENOENT' });
  const stopping = new AbortController();
  async function* stopped() {
    yield Buffer.from('one');
    stopping.abort();
    yield Buffer.from('two');
  }
  await assert.rejects(write(path, stopped(), stopping.signal), { name: 'AbortError' });
  await assert.rejects(stat(path), { code: 'ENOENT' });
});
