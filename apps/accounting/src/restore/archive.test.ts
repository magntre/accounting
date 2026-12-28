import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dumpTables } from '../../../../libs/database/src/export/tables.ts';
import { zipper } from '../../../../libs/database/src/export/zip.ts';
import { openArchive, type Archive, type Value } from './archive.ts';

const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const pdf = Buffer.from('%PDF-1.4 example');

const columns: Record<string, string[]> = {
  notes: ['id', 'a', 'b'],
  files: ['id', 'sha256', 'media_type'],
};
const stored: Record<string, Value[][]> = {
  notes: [
    ['1', null, ''],
    ['2', "'=quoted", '=formula'],
    ['3', '-5', "'plain"],
    ['4', '', null],
    ['5', '\ttab', '\rreturn'],
    ['6', 'a, "b"\r\nc', '0600'],
  ],
  files: [['1', `\\x${hash(pdf)}`, 'application/pdf']],
};
const typed = (table: string) => columns[table]!.map((name) => ({ name, type: 'text' }));
const expected = { migration: '0002_last.sql', tables: { notes: typed('notes'), files: typed('files') } };

const fake = {
  query: async (asked: string | { text: string }, values?: string[]) => {
    if (typeof asked === 'string') {
      if (asked.includes('pg_index')) return { rows: [{ name: 'id' }] };
      return { rows: typed(values![0]!) };
    }
    const table = /FROM (\w+)/.exec(asked.text)![1]!;
    return { fields: columns[table]!.map((name) => ({ name })), rows: stored[table] };
  },
};

type Manifest = Record<string, any>;

async function written(change: (manifest: Manifest, kept: Map<string, Buffer>) => void = () => {}): Promise<string> {
  const zip = zipper(new Date('2027-03-31T13:45:30Z'));
  const parts: Buffer[] = [];
  const kept = new Map<string, Buffer>([
    [`files/${hash(pdf)}.pdf`, pdf],
    ['plain/1-accounts.csv', Buffer.from('code\r\n100\r\n')],
  ]);
  const dumping = dumpTables(fake as never, 'tenant', { ...zip, entry: async (name, data) => (kept.set(name, data), Buffer.alloc(0)) }, {
    tables: ['notes', 'files'],
  });
  let step = await dumping.next();
  while (!step.done) step = await dumping.next();
  const listed = (prefix: string) =>
    [...kept].filter(([name]) => name.startsWith(prefix)).map(([name, data]) => ({ name, sha256: hash(data), bytes: data.length }));
  const manifest = {
    format: 2,
    migration: expected.migration,
    began: '2027-04-01T00:00:00.000Z',
    ledger: { included: true, postingsNotBooked: 0 },
    tables: step.value,
    files: listed('files/'),
    plain: listed('plain/'),
  };
  change(manifest, kept);
  kept.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  for (const [name, data] of kept) parts.push(await zip.entry(name, data));
  parts.push(zip.end());
  const path = join(await mkdtemp(join(tmpdir(), 'restore-')), 'books.zip');
  await writeFile(path, Buffer.concat(parts));
  return path;
}

async function opened(path: string): Promise<Archive> {
  const archive = await openArchive(path, expected);
  assert.ok('rows' in archive, JSON.stringify(archive));
  return archive;
}

async function refusalOf(path: string): Promise<string> {
  const archive = await openArchive(path, expected);
  assert.ok('refused' in archive);
  const [{ code, message }] = archive.refused as [{ code: string; message: string }];
  return `${code}: ${message}`;
}

test('every value of a table comes back as it was stored, with the files', async () => {
  const archive = await opened(await written());
  for (const table of ['notes', 'files']) {
    const rows: Value[][] = [];
    for await (const batch of archive.rows(table)) rows.push(...batch);
    assert.deepEqual(rows, stored[table]);
  }
  assert.deepEqual(await archive.file(hash(pdf), 'application/pdf'), pdf);
  assert.equal((await archive.plain('plain/1-accounts.csv'))!.toString(), 'code\r\n100\r\n');
  assert.equal(await archive.plain('plain/8-trial-balances.csv'), undefined);
  await archive.close();
});

test('an export without a commit is read, and only one that looks like a commit is repeated', async () => {
  const commits = [];
  for (const commit of [undefined, 'a1b2c3-dirty', 'two\nlines', 7]) {
    const archive = await opened(await written((manifest) => Object.assign(manifest, { commit })));
    commits.push(archive.commit);
    await archive.close();
  }
  assert.deepEqual(commits, [undefined, 'a1b2c3-dirty', undefined, undefined]);
  const older = await written((manifest) => Object.assign(manifest, { migration: '0001_books.sql', commit: 'a1b2c3' }));
  assert.match(await refusalOf(older), /0001_books.sql, written by commit a1b2c3, and the database is at 0002_last.sql/);
});

function replace(manifest: Manifest, kept: Map<string, Buffer>, text: string): void {
  const file = manifest.tables[0].files[0];
  const data = Buffer.from(text);
  Object.assign(file, { sha256: hash(data), bytes: data.length });
  kept.set(file.name, data);
}

test('what does not fit is refused by name', async () => {
  const first = (manifest: Manifest) => manifest.tables[0];
  const cases: [RegExp, Parameters<typeof written>[0]][] = [
    [/^format: .*format 3/, (manifest) => (manifest.format = 3)],
    [/^manifest: /, (manifest) => (manifest.began = 'soon')],
    [/^migration: .*0001_books.sql.*0002_last.sql/, (manifest) => (manifest.migration = '0001_books.sql')],
    [/^manifest: /, (manifest) => delete manifest.plain],
    [/^unknown_table: .*ghosts/, (manifest) => manifest.tables.push({ ...first(manifest), table: 'ghosts' })],
    [/^manifest: .*notes twice/, (manifest) => manifest.tables.push(first(manifest))],
    [/^missing_table: .*files/, (manifest) => manifest.tables.pop()],
    [/^columns: .*notes/, (manifest) => (first(manifest).columns[1].type = 'bigint')],
    [/^rows: notes has 6 rows.*says 7/, (manifest) => (first(manifest).rows = 7)],
    [/^checksum: /, (manifest, kept) => kept.set(first(manifest).files[0].name, Buffer.from('id,a,b\r\n'))],
    [/^checksum: plain/, (_, kept) => kept.set('plain/1-accounts.csv', Buffer.from('code\r\n999\r\n'))],
    [/^missing_file: .*\.csv/, (manifest, kept) => kept.delete(first(manifest).files[0].name)],
    [/^missing_file: .*table files/, (manifest) => (manifest.files = [])],
    [/^manifest: /, (manifest) => (manifest.tables = [null])],
    [/^manifest: /, (manifest) => (first(manifest).files[0].literal = { a: 1 })],
    [/^manifest: /, (manifest) => (manifest.files[0].name = 'files/other.pdf')],
    [/^csv: /, (manifest, kept) => replace(manifest, kept, 'id,a,c\r\n')],
    [/^csv: /, (manifest, kept) => replace(manifest, kept, 'id,a,b\r\n1,2\r\n')],
    [/^csv: /, (manifest, kept) => replace(manifest, kept, `id,a,b\r\n${'1,2,3\r\n'.repeat(1001)}`)],
  ];
  for (const [refusal, change] of cases) assert.match(await refusalOf(await written(change)), refusal);
});

test('a file that is not a zip, and a zip with a damaged byte, are refused', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'restore-')), 'other.zip');
  await writeFile(path, 'code,name\r\n100,Bank\r\n100,Bank\r\n');
  assert.match(await refusalOf(path), /^not_an_archive: /);
  await writeFile(path, '');
  assert.match(await refusalOf(path), /^not_an_archive: .*short/);
  const damaged = await readFile(await written());
  damaged[damaged.indexOf('manifest.json') + 'manifest.json'.length + 5]! ^= 0xff;
  await writeFile(path, damaged);
  assert.match(await refusalOf(path), /^not_an_archive: .*manifest.json (is damaged|does not unpack)/);
});
