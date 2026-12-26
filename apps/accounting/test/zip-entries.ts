import { inflateRawSync } from 'node:zlib';

export function entries(bytes: Buffer): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  for (let from = 0; bytes.readUInt32LE(from) === 0x04034b50; ) {
    const [packed, length] = [bytes.readUInt32LE(from + 18), bytes.readUInt16LE(from + 26)];
    const data = from + 30 + length;
    found.set(bytes.toString('utf8', from + 30, data), inflateRawSync(bytes.subarray(data, data + packed)));
    from = data + packed;
  }
  return found;
}
