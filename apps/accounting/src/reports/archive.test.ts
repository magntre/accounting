import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, inflateRawSync } from 'node:zlib';
import { zipper } from './archive.ts';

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

test('an archive refuses an entry past the most entries or bytes it can address', async () => {
  const at = new Date('2027-03-31T13:45:30Z');
  const counted = zipper(at, { entries: 2, bytes: 1000 });
  await counted.entry('a.csv', Buffer.alloc(0));
  await counted.entry('b.csv', Buffer.alloc(0));
  await assert.rejects(counted.entry('manifest.json', Buffer.alloc(0)), /too large/);
  const sized = zipper(at, { entries: 10, bytes: 50 });
  await sized.entry('a.csv', Buffer.alloc(0));
  await assert.rejects(sized.entry('b.csv', Buffer.alloc(0)), /too large/);
});
