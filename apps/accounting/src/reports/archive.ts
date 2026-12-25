import { promisify } from 'node:util';
import { crc32, deflateRaw } from 'node:zlib';

const deflate = promisify(deflateRaw);
const zipLimits = { entries: 0xfffe, bytes: 0xfffffffe };
const utf8Names = 0x0800;

function record(signature: number, fields: [2 | 4, number][], name = ''): Buffer {
  const head = Buffer.alloc(fields.reduce((length, [width]) => length + width, 4));
  head.writeUInt32LE(signature, 0);
  let at = 4;
  for (const [width, value] of fields) at = head.writeUIntLE(value, at, width);
  return Buffer.concat([head, Buffer.from(name)]);
}

export function zipper(at: Date, most = zipLimits) {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const directory: Buffer[] = [];
  const names = new Set<string>();
  let offset = 0;
  return {
    async entry(name: string, data: Buffer): Promise<Buffer> {
      if (names.has(name)) return Buffer.alloc(0);
      const packed = await deflate(data);
      const shared: [2 | 4, number][] = [
        [2, 20],
        [2, utf8Names],
        [2, 8],
        [2, time],
        [2, date],
        [4, crc32(data)],
        [4, packed.length],
        [4, data.length],
        [2, Buffer.byteLength(name)],
        [2, 0],
      ];
      const local = Buffer.concat([record(0x04034b50, shared, name), packed]);
      if (names.size === most.entries || offset + local.length > most.bytes) throw new Error('the archive is too large');
      directory.push(record(0x02014b50, [[2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]], name));
      names.add(name);
      offset += local.length;
      return local;
    },
    end(): Buffer {
      const listed = Buffer.concat(directory);
      const count = directory.length;
      const closing = record(0x06054b50, [[2, 0], [2, 0], [2, count], [2, count], [4, listed.length], [4, offset], [2, 0]]);
      return Buffer.concat([listed, closing]);
    },
  };
}
