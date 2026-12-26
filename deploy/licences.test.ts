import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

interface Locked {
  readonly license?: string;
  readonly dev?: boolean;
  readonly link?: boolean;
}

interface Manifest {
  readonly license?: string;
  readonly licenses?: readonly { readonly type: string }[];
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

const workspace = new URL('../', import.meta.url);
const text = (file: string): string => readFileSync(new URL(file, workspace), 'utf8');
const json = <T>(file: string): T => JSON.parse(text(file)) as T;

const declared = (path: string): string => {
  const manifest = json<Manifest>(`${path}/package.json`);
  return manifest.license ?? (manifest.licenses ?? []).map((licence) => licence.type).join(' OR ');
};

const locked = new Map<string, Set<string>>();
const manifest = json<Manifest>('package.json');
const shipped = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }));
const lock = (folder: string) => Object.entries(json<{ packages: Record<string, Locked> }>(`${folder}package-lock.json`).packages);
const rehearsal = 'tools/rehearsal/';
Object.keys(json<Manifest>(`${rehearsal}package.json`).devDependencies ?? {}).forEach((name) => shipped.add(name));
for (const [path, entry] of [...lock(''), ...lock(rehearsal)]) {
  if (!path.includes('node_modules/') || entry.link) continue;
  const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
  locked.set(name, (locked.get(name) ?? new Set()).add(entry.license ?? declared(path)));
  if (!entry.dev) shipped.add(name);
}

const recorded = new Map<string, Set<string>>();
let listing = false;
for (const line of text('docs/dev/licenses.md').split('\n')) {
  const [, first = '', , licence = ''] = line.split('|').map((cell) => cell.trim());
  if (!line.startsWith('|')) listing = false;
  else if (first === 'Package') listing = true;
  else if (listing && !first.startsWith('---')) {
    const name = first.replace(/ \(.*/, '');
    recorded.set(name, (recorded.get(name) ?? new Set()).add(licence));
  }
}

test('every package that ships or is asked for by name has a row with its licence', () => {
  assert.ok(shipped.size > 0);
  const unrecorded = [...shipped].flatMap((name) =>
    [...(locked.get(name) ?? [])].filter((licence) => !recorded.get(name)?.has(licence)).map((licence) => `${name} ${licence}`),
  );
  assert.deepEqual(unrecorded, []);
});

test('no row names a package that is gone, or a licence it does not have', () => {
  assert.ok(recorded.size > 0);
  const leftOver = [...recorded].flatMap(([name, licences]) =>
    [...licences].filter((licence) => !locked.get(name)?.has(licence)).map((licence) => `${name} ${licence}`),
  );
  assert.deepEqual(leftOver, []);
});
