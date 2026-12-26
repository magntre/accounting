import { inflateRawSync } from 'node:zlib';

export function entries(bytes: Buffer): Map<string, string> {
  const end = bytes.length - 22;
  let at = bytes.readUInt32LE(end + 16);
  return new Map(
    Array.from({ length: bytes.readUInt16LE(end + 10) }, () => {
      const [packed, nameLength, local] = [bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42)];
      const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
      const from = local + 30 + nameLength;
      at += 46 + nameLength;
      return [name, inflateRawSync(bytes.subarray(from, from + packed)).toString()];
    }),
  );
}
