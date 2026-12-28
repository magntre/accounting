import type { Stored as Employment } from '../employments/plan.ts';
import type { Terms } from './file.ts';

export type Stored = Omit<Terms, 'row'>;

export type Write = { readonly terms: Terms; readonly employmentId: string };

export type Plan = { writes: readonly Write[]; unchanged: number; held: readonly string[] } | { refused: readonly string[] };

export function planTerms(file: readonly Terms[], stored: readonly Stored[], employments: readonly Employment[], includeNotHourly = false): Plan {
  const nameOf = ({ employee, role, starts }: Pick<Terms, 'employee' | 'role' | 'starts'>) =>
    JSON.stringify([employee, role, starts]);
  const key = (terms: Stored) => JSON.stringify([nameOf(terms), terms.dated]);
  const employed = new Map(employments.map((employment) => [nameOf(employment), employment]));
  const known = new Map(stored.map((terms) => [key(terms), terms]));
  const listed = new Map<string, number>();
  const refused: string[] = [];
  const writes: Write[] = [];
  let unchanged = 0;
  for (const terms of file) {
    const { row, dated } = terms;
    const bad = (column: string, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
    const employment = employed.get(nameOf(terms));
    if (!employment) {
      bad('start', 'with employee and role, written as on record, names no employment: import the employments first');
      continue;
    }
    const before = listed.get(key(terms));
    if (before) {
      bad('dated', `is the date of the terms in row ${before} for this employment`);
      continue;
    }
    listed.set(key(terms), row);
    const recorded = known.get(key(terms));
    if (!recorded) {
      if (dated < employment.starts) bad('dated', 'is before the employment starts');
      if (employment.ends && dated > employment.ends) bad('dated', 'is after the employment ends');
      writes.push({ terms, employmentId: employment.id });
    } else if (Object.entries(recorded).some(([field, value]) => terms[field as keyof Stored] !== value)) {
      bad('dated', 'is the date of terms on record that say otherwise: correcting them is not built yet');
    } else unchanged += 1;
  }
  if (refused.length) return { refused };
  const byTheHour = new Set([...stored, ...file.filter((terms) => terms.ratePer === 'hour')].map(nameOf));
  const hold = (terms: Terms) => !includeNotHourly && terms.ratePer !== 'hour' && !byTheHour.has(nameOf(terms));
  return {
    writes: writes.filter(({ terms }) => !hold(terms)),
    unchanged,
    held: writes.filter(({ terms }) => hold(terms)).map(({ terms }) =>
      `row ${terms.row}: ${terms.employee} as ${terms.role} is not paid by the hour and cannot be paid here yet, so these terms were not imported`,
    ),
  };
}
