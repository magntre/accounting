import type { Held, PersonRow } from '../people/read.ts';

export type Missing = 'employment' | 'declaration' | 'terms';

const employmentsOf = ({ employments }: Held, { code }: PersonRow) =>
  employments
    .filter(({ employee }) => employee === code)
    .map(({ id, role, starts, ends, endReason }) => ({ id, role, start: starts, end: ends, endReason }));

export function peoplePage(held: Held) {
  return {
    people: held.people.map((person) => ({
      code: person.code,
      name: person.name,
      employments: employmentsOf(held, person).map(({ role, start, end }) => ({ role, start, end })),
    })),
  };
}

type Period = { readonly from: string; readonly to: string; readonly run: string; readonly correction: string | null; readonly kept?: string };

export function personPage(
  held: Held,
  code: string,
  today: string,
  paidAfter: ReadonlyMap<string, readonly Period[]>,
  bornSince: readonly Period[] = [],
) {
  const person = held.people.find((one) => one.code === code);
  if (!person) return undefined;
  const employments = employmentsOf(held, person);
  const running = employments.filter(({ end }) => end === null || end >= today);
  const missing: Missing[] = [
    ...(employments.length ? [] : ['employment' as const]),
    ...(person.declared ? [] : ['declaration' as const]),
    ...(!employments.length || running.some(({ id }) => !held.withTerms.has(id)) ? ['terms' as const] : []),
  ];
  return {
    code: person.code,
    name: person.name,
    born: person.born,
    ird: { state: person.ird, lastDigits: person.irdLastDigits, reference: person.irdReference },
    bank: { state: person.bank, lastDigits: person.bankLastDigits, reference: person.bankReference },
    employments: employments.map(({ id, role, start, end, endReason }) => ({ role, start, end, endReason, paidAfter: paidAfter.get(id) ?? [] })),
    missing,
    bornSince: [...new Map(bornSince.map(({ run, from, to, correction }) => [run, { run, from, to, correction }])).values()],
  };
}
