import type { PoolClient } from 'pg';
import { writeCsv, type Cell } from './csv.ts';

export type Row = Record<string, string | string[] | null>;

export type Described = { name: string; about: string; columns: [name: string, meaning: string][] };

export type PlainFile = Described & {
  values: unknown[];
  query: string;
  row: (row: Row) => Cell[];
};

export type PlainPart = { name: string; rows: number; data: Buffer };

export const partRows = 5000;

export function part({ name, columns }: Pick<Described, 'name' | 'columns'>, number: number, rows: Cell[][]): PlainPart {
  const data = writeCsv(columns.map(([column]) => column), rows);
  const named = number === 1 ? name : name.replace('.csv', `-part-${number}.csv`);
  return { name: named, rows: rows.length, data: Buffer.from(data) };
}

export async function* plainParts(client: PoolClient, tenant: string, files: readonly PlainFile[]): AsyncGenerator<PlainPart> {
  await client.query("SET LOCAL statement_timeout = '5min'");
  for (const file of files) {
    await client.query(`DECLARE readable NO SCROLL CURSOR FOR ${file.query}`, [tenant, ...file.values]);
    for (let number = 1; ; number += 1) {
      const { rows } = await client.query<Row>(`FETCH ${partRows} FROM readable`);
      if (number > 1 && !rows.length) break;
      yield part(file, number, rows.map(file.row));
      if (rows.length < partRows) break;
    }
    await client.query('CLOSE readable');
  }
}

export function readMe(about: readonly string[], files: readonly Described[]): string {
  const described = files.map(({ name, about, columns }) =>
    [name, about, ...columns.map(([column, meaning]) => `  ${column}: ${meaning}`)].join('\n'),
  );
  const first = [
    'These files can be opened in a spreadsheet. Dates are year-month-day.',
    `A file of more than ${partRows} rows goes on in files whose names end in -part-2, -part-3 and so on.`,
    'The other files of this archive hold every record as the database keeps it.',
    ...about,
  ].join('\n');
  return `${[first, ...described].join('\n\n')}\n`;
}
