import { createHash } from 'node:crypto';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { Dumped } from '../../../../libs/database/src/export/tables.ts';
import { NotAZip, openZip, type Zip } from '../../../../libs/database/src/export/unzip.ts';
import { record } from '../../../../libs/signin/src/events.ts';
import { exportedTables } from './export.ts';
import { loadTable, NotThisExport } from './load.ts';

type Manifest = { format: number; application: string; migration: string; tables: Dumped[] };
type Held = { rows: number; files: { file: Dumped['files'][number]; text: string }[] };

export async function opened(path: string) {
  let zip: Zip | undefined;
  try {
    zip = await openZip(path);
    const manifest = JSON.parse((await zip.read('manifest.json')).toString()) as Manifest | null;
    if (manifest?.application !== 'payroll-nz' || manifest.format !== 2) throw new NotThisExport('this is not a payroll export');
    const tables = new Map(manifest.tables.map((dumped) => [dumped.table, dumped]));
    if (tables.size !== exportedTables.length || !exportedTables.every((table) => tables.has(table)))
      throw new NotThisExport('the export does not hold the tables of this version');
    const held = new Map<string, Held>();
    for (const [table, { rows, files }] of tables) {
      const read: Held['files'] = [];
      for (const file of files) {
        const data = zip.has(file.name) ? await zip.read(file.name) : undefined;
        if (!data || createHash('sha256').update(data).digest('hex') !== file.sha256)
          throw new NotThisExport('a file of the export is missing or changed');
        read.push({ file, text: data.toString() });
      }
      held.set(table, { rows, files: read });
    }
    return { migration: manifest.migration, of: (table: string) => held.get(table)! };
  } catch (error) {
    if (error instanceof NotAZip || error instanceof SyntaxError || error instanceof TypeError)
      throw new NotThisExport('this is not a payroll export');
    throw error;
  } finally {
    await zip?.close();
  }
}

export async function restore(
  database: Database,
  { tenant, archive, operator, at }: { tenant: string; archive: string; operator: string; at: Date },
): Promise<number> {
  const held = await opened(archive);
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL statement_timeout = '10min'");
    const applied = await client.query<{ name: string }>('SELECT name FROM public.schema_migrations ORDER BY name DESC LIMIT 1');
    if (applied.rows[0]!.name !== held.migration)
      throw new NotThisExport(`the export is of a database at ${held.migration}, and this one is at ${applied.rows[0]!.name}`);
    const there = await client.query('SELECT FROM employers WHERE tenant_id = $1', [tenant]);
    if (there.rows.length) throw new NotThisExport('there is already an employer with this tenant id');
    let total = 0;
    for (const table of exportedTables) {
      const rows = await loadTable(client, tenant, table, held.of(table).files);
      if (rows !== held.of(table).rows) throw new NotThisExport('a table has another number of rows than the export says');
      total += rows;
    }
    await record<'restored'>(client, { tenant, at, by: { operator }, action: 'restored' });
    return total;
  });
}
