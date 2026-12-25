import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { readZip } from './zip.ts';

const SHORTEST = 16;

function base64Within(line: string): string[] {
  return [0, 1, 2].map((shift) => {
    const bytes = Buffer.concat([Buffer.alloc(shift), Buffer.from(line)]);
    return bytes.toString('base64').slice(Math.ceil((shift * 8) / 6), Math.floor((bytes.length * 8) / 6));
  });
}

export function needlesOf(secret: string): Buffer[] {
  const lines = secret.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length >= SHORTEST && !line.startsWith('-----'));
  const forms = lines.flatMap((line) => [line, encodeURIComponent(line), ...base64Within(line)]);
  const needles = [...new Set(forms)];
  if (needles.length === 0) throw new Error(`a secret shorter than ${SHORTEST} characters cannot be searched for`);
  return needles.map((needle) => Buffer.from(needle));
}

function holds(content: Buffer, needles: Buffer[], depth = 0): boolean {
  if (needles.some((needle) => content.includes(needle))) return true;
  if (content.length < 4 || content.readUInt32LE(0) !== 0x04034b50) return false;
  if (depth > 2) throw new Error('archives nested too deeply');
  return readZip(content).some((entry) => holds(entry.content, needles, depth + 1) || holds(Buffer.from(entry.name), needles));
}

export interface Sweep {
  kept: string[];
  refused: string[];
}

export function sweep(sources: string[], needles: Buffer[], destination: string): Sweep {
  if (needles.length === 0) throw new Error('no secrets to search for');
  const result: Sweep = { kept: [], refused: [] };
  for (const source of sources) {
    for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const path = join(entry.parentPath, entry.name);
      const name = relative(source, path);
      if (entry.name === '.last-run.json') continue;
      if (!entry.isFile() || !safe(path, name, needles)) {
        result.refused.push(name);
        continue;
      }
      mkdirSync(dirname(join(destination, name)), { recursive: true });
      copyFileSync(path, join(destination, name));
      result.kept.push(name);
    }
  }
  return result;
}

function safe(path: string, name: string, needles: Buffer[]): boolean {
  try {
    return !holds(Buffer.from(name), needles) && !holds(readFileSync(path), needles);
  } catch {
    return false;
  }
}
