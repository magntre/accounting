import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { employeeColumns, readEmployees, type Employee, type HeldElsewhere } from './file.ts';

export type Imported = { added: number; changed: number; unchanged: number } | { refused: readonly string[] };

type Row = {
  id: string;
  code: string;
  name: string;
  born: string;
  ird_state: HeldElsewhere['state'];
  ird_last_digits: string | null;
  ird_reference: string | null;
  bank_state: HeldElsewhere['state'];
  bank_last_digits: string | null;
  bank_reference: string | null;
};

const changeable = [
  'name',
  'ird_state',
  'ird_last_digits',
  'ird_reference',
  'bank_state',
  'bank_last_digits',
  'bank_reference',
] as const;

const select = `SELECT id, code, name, born::text AS born, ${changeable.slice(1).join(', ')} FROM employees
  WHERE tenant_id = $1 ORDER BY code`;

function valuesOf({ name, ird, bank }: Employee): (string | null)[] {
  return [name, ird.state, ird.lastDigits, ird.reference, bank.state, bank.lastDigits, bank.reference];
}

async function todayFor(client: PoolClient, tenant: string): Promise<CalendarDate | undefined> {
  const { rows } = await client.query<{ today: string }>(
    'SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM employers WHERE tenant_id = $1',
    [tenant],
  );
  return rows[0] && parseDate(rows[0].today);
}

export async function importEmployees(database: Database, tenant: string, by: string, text: string): Promise<Imported> {
  if (!/^[^\p{Cc}]{1,100}$/u.test(by)) return { refused: ['say who is importing, in at most 100 characters'] };
  return database.withTenant(tenant, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant]);
    const today = await todayFor(client, tenant);
    if (!today) return { refused: ['set up the employer first'] };
    const file = readEmployees(text, today);
    if ('refused' in file) return file;
    const stored = new Map((await client.query<Row>(select, [tenant])).rows.map((row) => [row.code, row]));
    const moved = file.employees.flatMap((employee, index) => {
      const row = stored.get(employee.code);
      return row && row.born !== employee.born ? [`row ${index + 2}, born: differs from the date of birth on record`] : [];
    });
    if (moved.length) return { refused: moved };

    const found = file.employees.map((employee) => {
      const row = stored.get(employee.code);
      const values = valuesOf(employee);
      const changed = row ? changeable.filter((column, index) => row[column] !== values[index]) : [...changeable];
      return { employee, row, values, changed };
    });
    const written = found.filter(({ row, changed }) => !row || changed.length);
    const counts = {
      added: written.filter(({ row }) => !row).length,
      changed: written.filter(({ row }) => row).length,
      unchanged: found.length - written.length,
    };
    if (!written.length) return counts;

    const importId = randomUUID();
    await client.query('INSERT INTO imports (tenant_id, id, kind, sha256, imported_by) VALUES ($1, $2, $3, $4, $5)', [
      tenant,
      importId,
      'employees',
      createHash('sha256').update(text).digest('hex'),
      by,
    ]);
    for (const { employee, row, values, changed } of written) {
      const id = row?.id ?? randomUUID();
      if (row) {
        const set = changeable.map((column, index) => `${column} = $${index + 3}`).join(', ');
        await client.query(`UPDATE employees SET ${set} WHERE tenant_id = $1 AND id = $2`, [tenant, id, ...values]);
      } else {
        const columns = ['tenant_id', 'id', 'code', 'born', ...changeable];
        await client.query(
          `INSERT INTO employees (${columns.join(', ')}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
          [tenant, id, employee.code, employee.born, ...values],
        );
      }
      await client.query('INSERT INTO events (tenant_id, import_id, employee_id, kind, changed) VALUES ($1, $2, $3, $4, $5)', [
        tenant,
        importId,
        id,
        row ? 'employee-changed' : 'employee-added',
        changed,
      ]);
    }
    return counts;
  });
}

export async function listEmployees(database: Database, tenant: string): Promise<readonly string[]> {
  const rows = await database.withTenant(tenant, async (client) => (await client.query<Row>(select, [tenant])).rows);
  return [
    employeeColumns.join(),
    ...rows.map((row) =>
      [
        row.code,
        row.name,
        row.born,
        row.ird_state,
        row.ird_last_digits,
        row.ird_reference,
        row.bank_state,
        row.bank_last_digits,
        row.bank_reference,
      ]
        .map((value) => csvCell(value ?? 'none'))
        .join(),
    ),
  ];
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}
