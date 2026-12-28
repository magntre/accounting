import { createHash } from 'node:crypto';
import { splitCsv } from '../../../../libs/api/src/csv.ts';
import type { Column } from '../../../../libs/database/src/export/tables.ts';
import { NotAZip, openZip, type Zip } from '../../../../libs/database/src/export/unzip.ts';
import { refused, type Refused } from '../refusal.ts';

const format = 2;
const rowLimit = 1000;
const build = /^[\w.-]{1,100}$/;
const guarded = /^'[=+\-@\t\r]/;
const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

export type Expected = { migration: string; tables: Record<string, Column[]> };
export type Value = string | null;

type Listed = Record<string, number[]> | undefined;
type Hashed = { name: string; sha256: string; bytes: number };
type Table = { table: string; rows: number; columns: Column[]; files: (Hashed & { empty?: Listed; literal?: Listed })[] };
type Manifest = {
  format: number;
  migration: string;
  commit?: unknown;
  began: string;
  ledger: { included: boolean; postingsNotBooked: number };
  tables: Table[];
  files: Hashed[];
  plain: Hashed[];
};

export type Archive = {
  migration: string;
  commit: string | undefined;
  began: Date;
  ledger: Manifest['ledger'];
  rows: (table: string) => AsyncGenerator<Value[][]>;
  file: (sha256: string, mediaType: string) => Promise<Buffer>;
  plain: (name: string) => Promise<Buffer | undefined>;
  close: () => Promise<void>;
};

class Unfit extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;
const listOf = (value: unknown, one: (item: unknown) => boolean) => Array.isArray(value) && value.every(one);

function hashed(value: unknown): value is Hashed {
  if (!isObject(value)) return false;
  const { name, sha256, bytes } = value as Hashed;
  return typeof name === 'string' && typeof sha256 === 'string' && Number.isSafeInteger(bytes);
}

const numbered = (value: unknown) => value === undefined || (isObject(value) && Object.values(value).every(Array.isArray));

function tabled(value: unknown): boolean {
  if (!isObject(value)) return false;
  const { table, rows, columns, files } = value as Table;
  const column = (item: unknown) => isObject(item) && typeof (item as Column).name === 'string' && typeof (item as Column).type === 'string';
  const file = (item: unknown) => hashed(item) && numbered((item as Table['files'][number]).empty) && numbered((item as Table['files'][number]).literal);
  return typeof table === 'string' && Number.isSafeInteger(rows) && listOf(columns, column) && listOf(files, file);
}

function manifestOf(bytes: Buffer): Manifest {
  let parsed: Partial<Manifest>;
  try {
    parsed = JSON.parse(bytes.toString('utf8')) ?? {};
  } catch {
    throw new Unfit('manifest', 'manifest.json is not JSON');
  }
  if (parsed.format !== format) throw new Unfit('format', `the archive has format ${parsed.format}, and only ${format} is read`);
  const whole =
    typeof parsed.migration === 'string' &&
    !Number.isNaN(Date.parse(String(parsed.began))) &&
    typeof parsed.ledger?.included === 'boolean' &&
    listOf(parsed.tables, tabled) &&
    listOf(parsed.plain, hashed) &&
    listOf(parsed.files, (file) => hashed(file) && file.name.startsWith(`files/${file.sha256}.`));
  if (!whole) throw new Unfit('manifest', 'manifest.json lacks a part of format 2');
  return parsed as Manifest;
}

const commitOf = ({ commit }: Manifest) => (typeof commit === 'string' && build.test(commit) ? commit : undefined);

const written = (columns: Column[]) => columns.map(({ name, type }) => `${name} ${type}`).join(', ');

function judge(manifest: Manifest, expected: Expected): void {
  const { migration, tables } = manifest;
  if (migration !== expected.migration) {
    const commit = commitOf(manifest);
    const by = commit ? `, written by commit ${commit}` : '';
    throw new Unfit('migration', `the archive is of migration ${migration}${by}, and the database is at ${expected.migration}`);
  }
  const held = new Set<string>();
  for (const { table, columns } of tables) {
    const wanted = Object.hasOwn(expected.tables, table) ? expected.tables[table] : undefined;
    if (!wanted) throw new Unfit('unknown_table', `the archive holds the table ${table}, which is not restored here`);
    if (held.has(table)) throw new Unfit('manifest', `manifest.json lists the table ${table} twice`);
    held.add(table);
    if (written(columns) !== written(wanted)) {
      throw new Unfit('columns', `the columns of ${table} are not those of the database`);
    }
  }
  const missing = Object.keys(expected.tables).find((table) => !held.has(table));
  if (missing) throw new Unfit('missing_table', `the archive lacks the table ${missing}`);
}

async function checked(zip: Zip, { name, sha256, bytes }: Hashed): Promise<Buffer> {
  if (!zip.has(name)) throw new Unfit('missing_file', `${name} is listed and not in the archive`);
  const content = await zip.read(name);
  if (content.length !== bytes || createHash('sha256').update(content).digest('hex') !== sha256) {
    throw new Unfit('checksum', `${name} is not what manifest.json says: the archive was changed or damaged`);
  }
  return content;
}

function decode(data: Buffer, { columns }: Table, { name, empty, literal }: Table['files'][number]): Value[][] {
  const { records, broken } = splitCsv(data.toString('utf8'), 0, rowLimit);
  const [header, ...rows] = records;
  const names = columns.map((column) => column.name);
  if (broken || rows.length > rowLimit || header?.fields.join() !== names.join()) throw new Unfit('csv', `${name} is not a file of its table`);
  const sets = (listed: Listed) => names.map((column) => new Set(listed?.[column]));
  const [emptied, kept] = [sets(empty), sets(literal)];
  return rows.map(({ fields }, index) => {
    if (fields.length !== names.length) throw new Unfit('csv', `row ${index + 1} of ${name} has the wrong number of fields`);
    return fields.map((value, at) => {
      if (value === '') return emptied[at]!.has(index + 1) ? '' : null;
      return guarded.test(value) && !kept[at]!.has(index + 1) ? value.slice(1) : value;
    });
  });
}

async function* rowsOf(zip: Zip, table: Table): AsyncGenerator<Value[][]> {
  let count = 0;
  for (const file of table.files) {
    const rows = decode(await checked(zip, file), table, file);
    count += rows.length;
    yield rows;
  }
  if (count !== table.rows) throw new Unfit('rows', `${table.table} has ${count} rows, and manifest.json says ${table.rows}`);
}

const keptName = (sha256: string, mediaType: string) => `files/${sha256}.${extensions[mediaType]}`;

async function verify(zip: Zip, manifest: Manifest): Promise<void> {
  const kept = new Set(manifest.files.map(({ name }) => name));
  for (const table of manifest.tables) {
    const names = table.columns.map((column) => column.name);
    for await (const rows of rowsOf(zip, table)) {
      if (table.table !== 'files') continue;
      for (const row of rows) {
        const sha256 = String(row[names.indexOf('sha256')]).replace('\\x', '');
        const name = keptName(sha256, String(row[names.indexOf('media_type')]));
        if (!kept.has(name)) throw new Unfit('missing_file', `${name} is in the table files and not listed in the archive`);
      }
    }
  }
  for (const listed of [...manifest.files, ...manifest.plain]) await checked(zip, listed);
}

function refusalOf(error: unknown): Refused {
  if (error instanceof Unfit) return refused({ code: error.code, message: error.message });
  if (error instanceof NotAZip) return refused({ code: 'not_an_archive', message: `this is not a books archive: ${error.message}` });
  throw error;
}

export async function openArchive(path: string, expected: Expected): Promise<Archive | Refused> {
  let zip: Zip | undefined;
  try {
    zip = await openZip(path);
    const manifest = manifestOf(await zip.read('manifest.json'));
    judge(manifest, expected);
    await verify(zip, manifest);
    return archiveOf(zip, manifest);
  } catch (error) {
    await zip?.close();
    return refusalOf(error);
  }
}

function archiveOf(zip: Zip, manifest: Manifest): Archive {
  const { migration, began, ledger, tables, files, plain } = manifest;
  return {
    migration,
    commit: commitOf(manifest),
    began: new Date(began),
    ledger,
    rows: (table) => rowsOf(zip, tables.find((held) => held.table === table)!),
    file: (sha256, mediaType) => {
      const name = keptName(sha256, mediaType);
      return checked(zip, files.find((listed) => listed.name === name)!);
    },
    plain: async (name) => {
      const listed = plain.find((file) => file.name === name);
      return listed && checked(zip, listed);
    },
    close: () => zip.close(),
  };
}
