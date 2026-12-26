import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, inflateRawSync } from 'node:zlib';
import { NotAZip, openZip } from './unzip.ts';
import { zipper } from './zip.ts';

const held: [string, string][] = [
  ['a.csv', 'code\r\n100\r\n'],
  ['files/b.pdf', 'b'.repeat(100)],
  ['manifest.json', '{}'],
];

function unzip(bytes: Buffer): [string, string][] {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  let at = bytes.readUInt32LE(end + 16);
  return Array.from({ length: bytes.readUInt16LE(end + 10) }, () => {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50);
    const [packed, nameLength, local] = [bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42)];
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const from = local + 30 + nameLength;
    const data = inflateRawSync(bytes.subarray(from, from + packed));
    assert.equal(crc32(data), bytes.readUInt32LE(at + 16));
    assert.equal(data.length, bytes.readUInt32LE(at + 24));
    at += 46 + nameLength;
    return [name, data.toString()];
  });
}

test('every entry is listed once and reads back as it was written', async () => {
  const zip = zipper(new Date('2027-03-31T13:45:30Z'));
  const parts = [
    await zip.entry('a.csv', Buffer.from('code\r\n100\r\n')),
    await zip.entry('b.csv', Buffer.alloc(0)),
    await zip.entry('a.csv', Buffer.from('code\r\n100\r\n')),
    zip.end(),
  ];
  assert.equal(parts[2].length, 0);
  assert.deepEqual(unzip(Buffer.concat(parts)), [
    ['a.csv', 'code\r\n100\r\n'],
    ['b.csv', ''],
  ]);
});

async function written(narrow: Parameters<typeof zipper>[1]) {
  const zip = zipper(new Date('2027-03-31T13:45:30Z'), narrow);
  const parts: Buffer[] = [];
  for (const [name, text] of held) parts.push(await zip.entry(name, Buffer.from(text)));
  return Buffer.concat([...parts, zip.end()]);
}

async function readBack(bytes: Buffer) {
  const folder = await mkdtemp(join(tmpdir(), 'zip-'));
  try {
    await writeFile(join(folder, 'a.zip'), bytes);
    const zip = await openZip(join(folder, 'a.zip'));
    try {
      const read: [string, string][] = [];
      for (const [name] of held) read.push([name, (await zip.read(name)).toString()]);
      return read;
    } finally {
      await zip.close();
    }
  } finally {
    await rm(folder, { recursive: true });
  }
}

const wide: [string, Parameters<typeof zipper>[1]][] = [
  ['entries', { entries: 2, bytes: 1e9, entry: 1e9 }],
  ['bytes', { entries: 100, bytes: 40, entry: 1e9 }],
  ['both', { entries: 1, bytes: 1, entry: 1e9 }],
];

for (const [past, narrow] of wide) {
  test(`an archive past the ${past} of a plain zip is written as zip64 and read back`, async () => {
    const bytes = await written(narrow);
    assert.equal(bytes.readUInt32LE(bytes.length - 42), 0x07064b50);
    assert.deepEqual(await readBack(bytes), held);
  });
}

test('an archive within a plain zip has no zip64 records', async () => {
  const bytes = await written(undefined);
  assert.notEqual(bytes.readUInt32LE(bytes.length - 42), 0x07064b50);
  assert.deepEqual(await readBack(bytes), held);
});

test('the zip64 records stand where the format puts them', async () => {
  const bytes = await written({ entries: 1, bytes: 1, entry: 1e9 });
  const [totals, locator] = [bytes.length - 98, bytes.length - 42];
  const wide = (at: number) => Number(bytes.readBigUInt64LE(at));
  assert.equal(bytes.readUInt32LE(totals), 0x06064b50);
  assert.equal(wide(totals + 4), 44);
  assert.equal(wide(totals + 32), held.length);
  assert.equal(wide(totals + 48) + wide(totals + 40), totals);
  assert.equal(wide(locator + 8), totals);
  assert.equal(bytes.readUInt32LE(locator + 16), 1);
  assert.deepEqual([bytes.readUInt16LE(totals - 12), bytes.readUInt16LE(totals - 10)], [1, 8]);
  assert.equal(bytes.readUInt32LE(wide(totals - 8)), 0x04034b50);
});

test('a zip64 offset that runs past its field is refused', async () => {
  const bytes = await written({ entries: 1, bytes: 1, entry: 1e9 });
  bytes.writeUInt16LE(4, bytes.length - 98 - 10);
  await assert.rejects(readBack(bytes), NotAZip);
});

test('a zip64 archive with a damaged locator or totals is refused', async () => {
  const bytes = await written({ entries: 1, bytes: 1, entry: 1e9 });
  for (const at of [bytes.length - 42, bytes.length - 34, bytes.length - 98]) {
    const damaged = Buffer.from(bytes);
    damaged[at] ^= 1;
    await assert.rejects(readBack(damaged), NotAZip);
  }
});

test('an archive refuses an entry too large to read back, and more files than its directory can list', async () => {
  const at = new Date('2027-03-31T13:45:30Z');
  const sized = zipper(at, { entries: 10, bytes: 1000, entry: 120 });
  await assert.rejects(sized.entry('a.csv', Buffer.alloc(121)), /a.csv is too large/);
  await sized.entry('a.csv', Buffer.alloc(120));
  await sized.entry('b.csv', Buffer.alloc(0));
  await assert.rejects(sized.entry('c.csv', Buffer.alloc(0)), /list of files is too large/);
});
