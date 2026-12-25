import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compare } from './compare.ts';

function read(folder: string): { files: string[]; others: number } {
  const entries = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.name !== '.DS_Store');
  const csv = entries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.csv')).map((entry) => entry.name).sort();
  const files = csv.map((name, index) => {
    try {
      return readFileSync(join(folder, name), 'utf8');
    } catch (error) {
      throw new Error(`File ${index + 1} could not be read: ${(error as NodeJS.ErrnoException).code}.`);
    }
  });
  return { files, others: entries.length - csv.length };
}

function run(folder: string): number {
  let found: ReturnType<typeof read>;
  try {
    found = read(folder);
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    console.error(code === undefined ? message : `The folder could not be read: ${code}.`);
    return 2;
  }
  const { files, others } = found;
  if (files.length === 0) {
    console.error('No CSV files to compare.');
    return 2;
  }
  const { lines, rows, values, differences, notCompared } = compare(files);
  for (const line of lines) console.log(line);
  if (others > 0) console.log(`${others} entries that are not .csv files are not read.`);
  console.log(`rows ${rows}, values compared ${values}, differences ${differences}, not compared ${notCompared}`);
  return differences > 0 || notCompared > 0 || others > 0 || values === 0 ? 1 : 0;
}

process.exitCode = run(process.argv[2] ?? '');
