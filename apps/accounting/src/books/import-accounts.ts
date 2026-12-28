import { randomUUID } from 'node:crypto';
import { readCsv, type CsvRow } from '../csv.ts';
import { isTenant, type Database } from '../database/database.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { lockPostings } from './opening-balances.ts';
import { chartRows, type ChartMapping, type Read } from './own-columns.ts';

export const chartFile = { header: ['code', 'name', 'type'], maxBytes: 256 * 1024, maxRows: 500 };

export type Imported = { added: number; renamed: number; unchanged: number; left?: number[]; unused?: string[]; stopped?: number };

type Account = { code: string; name: string; type: string; stopped: boolean };

const types = ['asset', 'liability', 'equity', 'income', 'expense'];

export async function importAccounts(
  database: Database,
  tenant: string,
  bytes: Uint8Array,
  { by, dryRun = false, mapping }: { by: Actor; dryRun?: boolean; mapping?: ChartMapping },
): Promise<Imported | Refused> {
  if (!isTenant(tenant)) return refused({ code: 'tenant', message: 'the tenant is not a tenant id' });
  const file: Read | Refused = mapping ? chartRows(bytes, mapping, chartFile) : readCsv(bytes, chartFile);
  if ('refused' in file) return file;
  const problems = judgeChart(file.rows);
  return database.withTenant(tenant, async (client) => {
    if (!dryRun) await lockPostings(client, tenant);
    const books = await client.query('SELECT 1 FROM books WHERE tenant_id = $1', [tenant]);
    if (!books.rows.length) return refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
    const { rows } = await client.query<Account>('SELECT code, name, type, stopped_at IS NOT NULL AS stopped FROM accounts WHERE tenant_id = $1', [tenant]);
    const known = new Map(rows.map((account) => [account.code, account]));
    for (const { row, fields } of file.rows) {
      const type = known.get(fields.code)?.type;
      if (type && type !== fields.type && types.includes(fields.type)) {
        problems.push({ code: 'type_changed', row, column: 'type', message: 'the account has another type already' });
      }
    }
    if (problems.length) return refused(...problems.sort((a, b) => a.row! - b.row!));
    const done: Imported = { added: 0, renamed: 0, unchanged: 0 };
    if (mapping) Object.assign(done, { left: file.left, unused: file.unused });
    const stopped = file.rows.filter(({ fields }) => known.get(fields.code)?.stopped).length;
    if (stopped) done.stopped = stopped;
    for (const { fields } of file.rows) {
      const { code, name, type } = fields;
      const current = known.get(code);
      if (!current) {
        if (!dryRun) await client.query('INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, $3, $4, $5)', [
          tenant,
          randomUUID(),
          code,
          name,
          type,
        ]);
        done.added += 1;
      } else if (current.name !== name) {
        if (!dryRun) await client.query('UPDATE accounts SET name = $3 WHERE tenant_id = $1 AND code = $2', [tenant, code, name]);
        done.renamed += 1;
      } else done.unchanged += 1;
    }
    if (!dryRun) await record(client, { tenant, at: new Date(), by, action: 'chart_imported' });
    return done;
  });
}

export function judgeChart(rows: CsvRow[]): Refusal[] {
  const problems: Refusal[] = [];
  const seen = new Set<string>();
  for (const { row, fields } of rows) {
    const bad = (column: string, code: string, message: string) => problems.push({ code, row, column, message });
    if (!/^[A-Za-z0-9.-]{1,20}$/.test(fields.code)) {
      bad('code', 'bad_code', 'a code is 1 to 20 letters, digits, points or hyphens');
    } else if (seen.has(fields.code)) {
      const message = `the code ${fields.code} is in the file twice`;
      problems.push({ code: 'repeated_code', row, column: 'code', message, value: fields.code });
    }
    seen.add(fields.code);
    const length = [...fields.name].length;
    if (length < 1 || length > 100 || /\p{Cc}/u.test(fields.name)) {
      bad('name', 'bad_name', 'a name is 1 to 100 characters without control characters');
    }
    if (!types.includes(fields.type)) bad('type', 'bad_type', `a type is one of ${types.join(', ')}`);
  }
  return problems;
}
