import type { Person } from '../employments/plan.ts';
import type { Declaration } from './file.ts';

export type Stored = Omit<Declaration, 'row'>;

export type Write = { readonly declaration: Declaration; readonly personId: string };

export type Plan = { writes: readonly Write[]; unchanged: number } | { refused: readonly string[] };

const compared = ['dated', 'taxCode', 'kiwisaver', 'rate', 'esctCents'] as const;

export function planDeclarations(
  file: readonly Declaration[],
  stored: readonly Stored[],
  people: ReadonlyMap<string, Person>,
  electable: readonly string[],
): Plan {
  const key = ({ employee, received }: Stored) => JSON.stringify([employee, received]);
  const known = new Map(stored.map((declaration) => [key(declaration), declaration]));
  const listed = new Map<string, number>();
  const refused: string[] = [];
  const writes: Write[] = [];
  let unchanged = 0;
  for (const declaration of file) {
    const { row, employee, dated } = declaration;
    const bad = (column: string, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
    const person = people.get(employee);
    if (!person) {
      bad('employee', 'is not an employee on record: import the employees first');
      continue;
    }
    const before = listed.get(key(declaration));
    if (before) {
      bad('received', `is the day of the declaration in row ${before} for this employee`);
      continue;
    }
    listed.set(key(declaration), row);
    if (dated < person.born) bad('dated', 'is before the date of birth on record');
    const recorded = known.get(key(declaration));
    if (!recorded) {
      if (declaration.rate !== null && !electable.includes(declaration.rate)) {
        bad('kiwisaver_rate', `is one of ${electable.join(', ')}`);
      }
      writes.push({ declaration, personId: person.id });
    } else if (compared.some((field) => recorded[field] !== declaration[field])) {
      bad('received', 'is the day of a declaration on record that says otherwise: correcting one is not built yet');
    } else unchanged += 1;
  }
  return refused.length ? { refused } : { writes, unchanged };
}
