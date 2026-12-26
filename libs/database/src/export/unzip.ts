import { open, type FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);
const endLength = 22;
const entryLimit = 512 * 1024 * 1024;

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

async function directoryOf(file: FileHandle): Promise<Map<string, Entry>> {
  const { size } = await file.stat();
  if (size < endLength) throw new NotAZip('the file is too short');
  const end = await slice(file, size - endLength, endLength);
  if (end.readUInt32LE(0) !== 0x06054b50) throw new NotAZip('the file does not end as a zip does');
  const [count, length, from] = [end.readUInt16LE(10), end.readUInt32LE(12), end.readUInt32LE(16)];
  if (from + length !== size - endLength) throw new NotAZip('its directory is not where it says');
  const listed = await slice(file, from, length);
  const found = new Map<string, Entry>();
  for (let at = 0, left = count; left; left -= 1) {
    if (at + 46 > listed.length || listed.readUInt32LE(at) !== 0x02014b50) throw new NotAZip('its directory is damaged');
    const nameLength = listed.readUInt16LE(at + 28);
    const rest = listed.readUInt16LE(at + 30) + listed.readUInt16LE(at + 32);
    const name = listed.toString('utf8', at + 46, at + 46 + nameLength);
    const entry = {
      at: listed.readUInt32LE(at + 42),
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
  if (length > entryLimit) throw new NotAZip(`${name} is too large`);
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
