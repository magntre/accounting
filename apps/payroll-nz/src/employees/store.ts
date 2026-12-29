import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { csvLine } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { touchedByBirth } from '../records/born.ts';
import { employeeColumns, readEmployees, type Employee, type HeldElsewhere } from './file.ts';

export type Imported = { added: number; changed: number; unchanged: number } | Refused;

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

async function bornRefused(client: PoolClient, tenant: string, { id, born }: Row, now: string, seen: readonly string[]) {
  const { rows } = await client.query('SELECT FROM employments WHERE tenant_id = $1 AND employee_id = $2 AND starts < $3', [tenant, id, now]);
  if (rows.length) return 'is after the start of an employment on record';
  const touched = await touchedByBirth(client, tenant, id, parseDate(born), parseDate(now));
  return touched.some(({ run }) => !seen.includes(run))
    ? 'gives a different age for a check on approved pay: correct it on the person\u2019s page, which shows those pay runs first'
    : undefined;
}

export function importEmployees(database: Database, tenant: string, by: string, text: string, { correct = false, expect, seen = [] }: { correct?: boolean; expect?: 'new' | 'known'; seen?: readonly string[] } = {}): Promise<Imported> {
  return importing(database, { tenant, by, kind: 'employees', text }, async ({ client, today, record }) => {
    const file = readEmployees(text, today);
    if ('refused' in file) return file;
    const stored = new Map((await client.query<Row>(select, [tenant])).rows.map((row) => [row.code, row]));
    const moved: string[] = [];
    for (const [index, employee] of file.employees.entries()) {
      const row = stored.get(employee.code);
      if (expect === 'new' && row) moved.push(`row ${index + 2}, employee: is already used`);
      if (expect === 'known' && !row) moved.push(`row ${index + 2}, employee: is not on record`);
      if (expect === 'new' || !row || row.born === employee.born) continue;
      const problem = correct ? await bornRefused(client, tenant, row, employee.born, seen) : 'differs from the date of birth on record';
      if (problem) moved.push(`row ${index + 2}, born: ${problem}`);
    }
    if (moved.length) return { refused: moved };

    const found = file.employees.map((employee) => {
      const row = stored.get(employee.code);
      const values = valuesOf(employee);
      const born = row && row.born !== employee.born ? row.born : undefined;
      const changed = row ? changeable.filter((column, index) => row[column] !== values[index]) : [...changeable];
      return { employee, row, values, born, changed: born ? ['born', ...changed] : changed };
    });
    const written = found.filter(({ row, changed }) => !row || changed.length);
    const counts = {
      added: written.filter(({ row }) => !row).length,
      changed: written.filter(({ row }) => row).length,
      unchanged: found.length - written.length,
    };
    const ids = written.map(({ row }) => row?.id ?? randomUUID());
    for (const [index, { employee, row, values }] of written.entries()) {
      const id = ids[index]!;
      if (row) {
        const set = changeable.map((column, at) => `${column} = $${at + 3}`).join(', ');
        await client.query(`UPDATE employees SET ${set}, born = $${values.length + 3} WHERE tenant_id = $1 AND id = $2`, [
          tenant,
          id,
          ...values,
          employee.born,
        ]);
      } else {
        const columns = ['tenant_id', 'id', 'code', 'born', ...changeable];
        await client.query(
          `INSERT INTO employees (${columns.join(', ')}) VALUES (${columns.map((_, at) => `$${at + 1}`).join(', ')})`,
          [tenant, id, employee.code, employee.born, ...values],
        );
      }
    }
    await record(
      written.map(({ row, changed }, index) => ({
        employee: ids[index]!,
        kind: row ? 'employee-changed' : 'employee-added',
        changed,
      })),
      written.flatMap(({ born }, index) => (born ? [{ employee: ids[index]!, born }] : [])),
    );
    return counts;
  });
}

export async function listEmployees(database: Database, tenant: string): Promise<readonly string[]> {
  const rows = await database.withTenant(tenant, async (client) => (await client.query<Row>(select, [tenant])).rows);
  return [
    employeeColumns.join(),
    ...rows.map((row) =>
      csvLine([
        row.code,
        row.name,
        row.born,
        row.ird_state,
        row.ird_last_digits,
        row.ird_reference,
        row.bank_state,
        row.bank_last_digits,
        row.bank_reference,
      ]),
    ),
  ];
}
