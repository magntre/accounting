import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { needlesOf, sweep } from './secret-search.ts';

const planted = 'planted value for this test/0123456789';
let root: string;
let source: string;
let destination: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sweep-'));
  source = join(root, 'source');
  destination = join(root, 'destination');
  mkdirSync(join(source, 'case'), { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function zip(name: string, content: Buffer, ...more: [string, Buffer][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const [index, [entry, data]] of [[name, content] as const, ...more].entries()) {
    const method = index === 0 ? 8 : 0;
    const packed = method === 8 ? deflateRawSync(data) : data;
    const header = (signature: number, length: number, offset: number) => {
      const bytes = Buffer.alloc(length);
      bytes.writeUInt32LE(signature, 0);
      bytes.writeUInt16LE(method, offset);
      bytes.writeUInt32LE(crc32(data), offset + 6);
      bytes.writeUInt32LE(packed.length, offset + 10);
      bytes.writeUInt32LE(data.length, offset + 14);
      bytes.writeUInt16LE(entry.length, offset + 18);
      return bytes;
    };
    const local = Buffer.concat([header(0x04034b50, 30, 8), Buffer.from(entry), packed]);
    const central = header(0x02014b50, 46, 10);
    central.writeUInt32LE(at, 42);
    locals.push(local);
    centrals.push(central, Buffer.from(entry));
    at += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(locals.length, 8);
  end.writeUInt16LE(locals.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, directory, end]);
}

function run(file: string, content: string | Buffer) {
  writeFileSync(join(source, 'case', file), content);
  return sweep([source], needlesOf(planted), destination);
}

test('a clean file is kept', () => {
  assert.deepEqual(run('clean.log', 'nothing here'), { kept: ['case/clean.log'], refused: [] });
  assert.ok(existsSync(join(destination, 'case/clean.log')));
});

for (const [form, content] of [
  ['as it is', planted],
  ['URL encoded', encodeURIComponent(planted)],
  ['base64 encoded', Buffer.from(planted).toString('base64')],
] as const) {
  test(`a file holding a secret ${form} is not copied`, () => {
    assert.deepEqual(run('trace.log', `before ${content} after`).refused, ['case/trace.log']);
    assert.ok(!existsSync(join(destination, 'case/trace.log')));
  });
}

test('a secret compressed inside an archive is found', () => {
  assert.deepEqual(run('trace.zip', zip('trace.network', Buffer.from(planted.repeat(3)))).refused, ['case/trace.zip']);
});

test('a secret in a later entry that is stored as it is is found', () => {
  const archive = zip('first', Buffer.from('nothing here'), ['second', Buffer.from(planted)]);
  assert.deepEqual(run('trace.zip', archive).refused, ['case/trace.zip']);
});

for (const before of ['a', 'ab', 'abc']) {
  test(`a secret inside a longer base64 value, ${before.length} bytes in, is found`, () => {
    const value = Buffer.from(`${before}${planted} after`).toString('base64');
    assert.deepEqual(run('trace.log', value).refused, ['case/trace.log']);
  });
}

test('a secret in an archive inside an archive is found', () => {
  const inner = zip('inner.txt', Buffer.from(planted));
  assert.deepEqual(run('outer.zip', zip('inner.zip', inner)).refused, ['case/outer.zip']);
});

test('a clean archive is kept', () => {
  assert.deepEqual(run('trace.zip', zip('trace.network', Buffer.from('nothing here'))).kept, ['case/trace.zip']);
});

test('an archive that cannot be read is not kept', () => {
  assert.deepEqual(run('trace.zip', zip('a', Buffer.from('a')).subarray(0, 20)).refused, ['case/trace.zip']);
});

test('an archive with a comment that imitates its end is not kept', () => {
  const imitation = Buffer.alloc(22);
  imitation.writeUInt32LE(0x06054b50, 0);
  const archive = zip('trace.network', Buffer.from(planted));
  archive.writeUInt16LE(imitation.length, archive.length - 2);
  assert.deepEqual(run('trace.zip', Buffer.concat([archive, imitation])).refused, ['case/trace.zip']);
});

test('a file named after a secret is not copied', () => {
  const name = `${encodeURIComponent(planted)}.log`;
  assert.deepEqual(run(name, 'nothing here').refused, [`case/${name}`]);
});

test('the command fails when it refuses a file, without printing the secret', () => {
  const secrets = join(root, 'secrets');
  mkdirSync(secrets);
  writeFileSync(join(secrets, 'key'), planted);
  const command = () => spawnSync(process.execPath, [join(import.meta.dirname, 'sweep.ts'), secrets, destination, source], { encoding: 'utf8' });
  writeFileSync(join(source, 'case', 'clean.log'), 'nothing here');
  assert.equal(command().status, 0);
  writeFileSync(join(source, 'case', 'trace.log'), planted);
  writeFileSync(join(source, 'case', encodeURIComponent(planted)), 'nothing here');
  const { status, stderr } = command();
  assert.equal(status, 1);
  assert.match(stderr, /case\/trace\.log/);
  assert.ok(!stderr.includes(encodeURIComponent(planted)));
});

test('the runner state file is left behind', () => {
  assert.deepEqual(run('.last-run.json', '{}'), { kept: [], refused: [] });
});

test('a link is not followed', () => {
  writeFileSync(join(root, 'outside'), 'nothing here');
  symlinkSync(join(root, 'outside'), join(source, 'link'));
  assert.deepEqual(sweep([source], needlesOf(planted), destination).refused, ['link']);
});

test('the body of a key file is searched for, not its frame', () => {
  const needles = needlesOf('-----BEGIN A FRAME-----\nAAAABBBBCCCCDDDDEEEE\n-----END A FRAME-----\n');
  assert.ok(needles.some((needle) => needle.toString() === 'AAAABBBBCCCCDDDDEEEE'));
  assert.ok(needles.every((needle) => !needle.toString().includes('BEGIN')));
});

test('a search with nothing to search for is refused', () => {
  assert.throws(() => sweep([source], [], destination), /no secrets/);
  assert.throws(() => needlesOf('short'), /shorter than/);
  assert.throws(() => needlesOf('thirteen char'), /shorter than/);
});
