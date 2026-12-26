import { open, type FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';
import { entryLimit } from './zip.ts';

const inflate = promisify(inflateRaw);
const endLength = 22;
const locatorLength = 20;
const totalsLength = 56;
const short = 0xffff;
const long = 0xffffffff;

export class NotAZip extends Error {}

export type Zip = {
  has: (name: string) => boolean;
  read: (name: string) => Promise<Buffer>;
  close: () => Promise<void>;
};

type Entry = { at: number; packed: number; length: number; crc: number };

async function slice(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const bytes = Buffer.alloc(length);
  const { bytesRead } = await file.read(bytes, 0, length, at);
  if (bytesRead !== length) throw new NotAZip('the file ends too early');
  return bytes;
}

const wide = (bytes: Buffer, at: number) => Number(bytes.readBigUInt64LE(at));

type Directory = { count: number; length: number; from: number; to: number };

async function endOf(file: FileHandle, size: number): Promise<Directory> {
  if (size < endLength) throw new NotAZip('the file is too short');
  const end = await slice(file, size - endLength, endLength);
  if (end.readUInt32LE(0) !== 0x06054b50) throw new NotAZip('the file does not end as a zip does');
  const [count, length, from] = [end.readUInt16LE(10), end.readUInt32LE(12), end.readUInt32LE(16)];
  if (count !== short && length !== long && from !== long) return { count, length, from, to: size - endLength };
  const locatorAt = size - endLength - locatorLength;
  const locator = locatorAt < totalsLength ? undefined : await slice(file, locatorAt, locatorLength);
  const to = locator?.readUInt32LE(0) === 0x07064b50 ? wide(locator, 8) : -1;
  const totals = to === locatorAt - totalsLength ? await slice(file, to, totalsLength) : undefined;
  if (totals?.readUInt32LE(0) !== 0x06064b50) throw new NotAZip('the file does not end as a zip does');
  return { count: wide(totals, 32), length: wide(totals, 40), from: wide(totals, 48), to };
}

function offsetOf(listed: Buffer, at: number, extraAt: number, extraLength: number, name: string): number {
  const offset = listed.readUInt32LE(at + 42);
  if (offset !== long) return offset;
  for (let field = extraAt; field + 12 <= Math.min(extraAt + extraLength, listed.length); field += 4 + listed.readUInt16LE(field + 2)) {
    if (listed.readUInt16LE(field) === 1 && listed.readUInt16LE(field + 2) >= 8) return wide(listed, field + 4);
  }
  throw new NotAZip(`${name} is damaged`);
}

async function directoryOf(file: FileHandle): Promise<Map<string, Entry>> {
  const { count, length, from, to } = await endOf(file, (await file.stat()).size);
  if (from + length !== to) throw new NotAZip('its directory is not where it says');
  if (length > entryLimit) throw new NotAZip('its directory is too large');
  const listed = await slice(file, from, length);
  const found = new Map<string, Entry>();
  for (let at = 0, left = count; left > 0; left -= 1) {
    if (at + 46 > listed.length || listed.readUInt32LE(at) !== 0x02014b50) throw new NotAZip('its directory is damaged');
    const nameLength = listed.readUInt16LE(at + 28);
    const extraLength = listed.readUInt16LE(at + 30);
    const rest = extraLength + listed.readUInt16LE(at + 32);
    const name = listed.toString('utf8', at + 46, at + 46 + nameLength);
    const entry = {
      at: offsetOf(listed, at, at + 46 + nameLength, extraLength, name),
      packed: listed.readUInt32LE(at + 20),
      length: listed.readUInt32LE(at + 24),
      crc: listed.readUInt32LE(at + 16),
    };
    if (found.has(name)) throw new NotAZip(`${name} is in the file twice`);
    if (entry.at + 30 + entry.packed > from) throw new NotAZip(`${name} is damaged`);
    found.set(name, entry);
    at += 46 + nameLength + rest;
  }
  return found;
}

async function contentOf(file: FileHandle, name: string, { at, packed, length, crc }: Entry): Promise<Buffer> {
  if (length > entryLimit || packed > entryLimit + entryLimit / 1024) throw new NotAZip(`${name} is too large`);
  const head = await slice(file, at, 30);
  if (head.readUInt32LE(0) !== 0x04034b50) throw new NotAZip(`${name} is damaged`);
  const data = await slice(file, at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
  const content = await inflate(data, { maxOutputLength: length || 1 }).catch(() => {
    throw new NotAZip(`${name} does not unpack`);
  });
  if (content.length !== length || crc32(content) !== crc) throw new NotAZip(`${name} is damaged`);
  return content;
}

export async function openZip(path: string): Promise<Zip> {
  const file = await open(path, 'r');
  try {
    const entries = await directoryOf(file);
    return {
      has: (name) => entries.has(name),
      read: (name) => {
        const entry = entries.get(name);
        if (!entry) throw new NotAZip(`${name} is not in the file`);
        return contentOf(file, name, entry);
      },
      close: () => file.close(),
    };
  } catch (error) {
    await file.close();
    throw error;
  }
}
