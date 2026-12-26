import { promisify } from 'node:util';
import { crc32, deflateRaw } from 'node:zlib';

const deflate = promisify(deflateRaw);
const utf8Names = 0x0800;
export const entryLimit = 512 * 1024 * 1024;
const short = 0xffff;
const long = 0xffffffff;

type Field = [2 | 4 | 8, number];

function record(signature: number, fields: Field[], name = ''): Buffer {
  const head = Buffer.alloc(fields.reduce((length, [width]) => length + width, 4));
  head.writeUInt32LE(signature, 0);
  let at = 4;
  for (const [width, value] of fields) {
    at = width === 8 ? head.writeBigUInt64LE(BigInt(value), at) : head.writeUIntLE(value, at, width);
  }
  return Buffer.concat([head, Buffer.from(name)]);
}

export function zipper(at: Date, narrow = { entries: short, bytes: long, entry: entryLimit }) {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const directory: Buffer[] = [];
  const names = new Set<string>();
  let offset = 0;
  let described = 0;
  return {
    async entry(name: string, data: Buffer): Promise<Buffer> {
      if (names.has(name)) return Buffer.alloc(0);
      if (data.length > narrow.entry) throw new Error(`${name} is too large for the archive`);
      const packed = await deflate(data);
      const far = offset >= narrow.bytes;
      const shared = (version: number, extra: number): Field[] => [
        [2, version],
        [2, utf8Names],
        [2, 8],
        [2, time],
        [2, date],
        [4, crc32(data)],
        [4, packed.length],
        [4, data.length],
        [2, Buffer.byteLength(name)],
        [2, extra],
      ];
      const local = Buffer.concat([record(0x04034b50, shared(20, 0), name), packed]);
      const listed = record(
        0x02014b50,
        [[2, far ? 45 : 20], ...shared(far ? 45 : 20, far ? 12 : 0), [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? long : offset]],
        name,
      );
      const extra = far ? [record(0x00080001, [[8, offset]])] : [];
      const line = Buffer.concat([listed, ...extra]);
      if (described + line.length > narrow.entry) throw new Error('the list of files is too large for the archive');
      directory.push(line);
      described += line.length;
      names.add(name);
      offset += local.length;
      return local;
    },
    end(): Buffer {
      const listed = Buffer.concat(directory);
      const count = directory.length;
      const [many, big, far] = [count >= narrow.entries, listed.length >= narrow.bytes, offset >= narrow.bytes];
      const wider = many || big || far;
      const closing = record(0x06054b50, [
        [2, 0],
        [2, 0],
        [2, many ? short : count],
        [2, many ? short : count],
        [4, big ? long : listed.length],
        [4, far ? long : offset],
        [2, 0],
      ]);
      const totals = record(0x06064b50, [[8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, listed.length], [8, offset]]);
      const locator = record(0x07064b50, [[4, 0], [8, offset + listed.length], [4, 1]]);
      return Buffer.concat([listed, ...(wider ? [totals, locator] : []), closing]);
    },
  };
}
