import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zipper } from '../../../../libs/database/src/export/zip.ts';
import { exportedTables } from './export.ts';
import { opened } from './restore.ts';

const text = 'tenant_id\r\n';
const sha256 = createHash('sha256').update(text).digest('hex');
const tables = exportedTables.map((table) => ({ table, rows: 0, columns: [], files: [{ name: `${sha256}.csv`, sha256, bytes: text.length }] }));
const manifest = { format: 2, application: 'payroll-nz', migration: 'x', tables };

async function archive(changed: object = {}, held = text): Promise<Buffer> {
  const zip = zipper(new Date('2026-12-26T00:00:00Z'));
  const parts = [
    await zip.entry(`${sha256}.csv`, Buffer.from(held)),
    await zip.entry('manifest.json', Buffer.from(JSON.stringify({ ...manifest, ...changed }))),
  ];
  return Buffer.concat([...parts, zip.end()]);
}

test('a file that is not an export of this version is refused', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'restore-'));
  const path = join(folder, 'export.zip');
  const given = async (bytes: Buffer) => {
    await writeFile(path, bytes);
    return opened(path);
  };
  try {
    assert.equal((await given(await archive())).of('users').files[0]!.text, text);
    await assert.rejects(given(Buffer.from('employee,name')), /not a payroll export/);
    for (const other of [{ application: 'books' }, { format: 1 }, { tables: undefined }]) {
      await assert.rejects(given(await archive(other)), /not a payroll export/);
    }
    await assert.rejects(given(await archive({ tables: tables.slice(1) })), /tables of this version/);
    await assert.rejects(given(await archive({}, 'tenant_id\r\nother\r\n')), /missing or changed/);
  } finally {
    await rm(folder, { recursive: true });
  }
});
