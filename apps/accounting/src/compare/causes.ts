import type { Seen, What } from './reasons.ts';

export const cents = 5n;
export const size = (amount: bigint) => (amount < 0n ? -amount : amount);

export type Part = { line: string; amount: bigint; earlier?: true };
export type Candidate = { what: What; key?: string; of: string; parts: Part[] };
export type Cause = { what: What; found: { key?: string; of: string }[]; parts: Part[]; likely?: Part; perhaps?: true };

export function candidatesOf(seen: Seen[], lineOf: (reason: Seen) => string | undefined, moved: (reason: Seen) => boolean): Candidate[] {
  const candidates = new Map<string, Candidate>();
  for (const reason of seen) {
    const line = lineOf(reason);
    if (line === undefined) continue;
    const id = `${reason.what} ${reason.key ?? reason.code}`;
    const candidate = candidates.get(id) ?? { what: reason.what, key: reason.key, of: reason.of ?? '', parts: [] };
    candidates.set(id, candidate);
    const part = candidate.parts.find((found) => found.line === line);
    if (!part) candidate.parts.push({ line, amount: reason.amount, ...(moved(reason) && { earlier: true as const }) });
    else {
      part.amount += reason.amount;
      if (!moved(reason)) delete part.earlier;
    }
  }
  return [...candidates.values()].map((candidate) => ({ ...candidate, parts: candidate.parts.filter(({ amount }) => amount !== 0n) }));
}

function gain({ what, parts }: Candidate, left: ReadonlyMap<string, bigint>, controls: ReadonlySet<string>): bigint {
  let total = 0n;
  for (const { line, amount } of parts) {
    const before = left.get(line) ?? 0n;
    const after = before - amount;
    const rounding = size(after) <= cents;
    if (size(after) >= size(before) || (after * before < 0n && !rounding)) return 0n;
    if (what === 'missing' && controls.has(line) && !rounding) return 0n;
    total += size(before) - size(after);
  }
  return total;
}

const sameParts = (one: Candidate, other: Candidate) =>
  one.what === other.what &&
  one.parts.length === other.parts.length &&
  one.parts.every(({ line, amount }) => other.parts.some((part) => part.line === line && part.amount === amount));

function takeOff(candidates: Candidate[], left: Map<string, bigint>, controls: ReadonlySet<string>): Cause[] {
  const causes: Cause[] = [];
  let unused = candidates;
  for (;;) {
    let best: Candidate | undefined;
    let most = 0n;
    for (const candidate of unused) {
      const found = gain(candidate, left, controls);
      if (found > most) [best, most] = [candidate, found];
    }
    if (!best) return causes;
    const chosen = best;
    for (const { line, amount } of chosen.parts) left.set(line, left.get(line)! - amount);
    const alike = unused.filter((other) => other === chosen || (sameParts(chosen, other) && gain(other, left, controls) === 0n));
    unused = unused.filter((candidate) => candidate !== chosen);
    causes.push({ what: chosen.what, found: alike.map(({ key, of }) => ({ key, of })), parts: chosen.parts });
  }
}

function likelyPlaces(causes: Cause[], left: Map<string, bigint>) {
  for (const cause of causes) {
    if (cause.what !== 'uncoded' || cause.parts.length !== 1) continue;
    const [{ amount }] = cause.parts;
    const places = [...left].filter(([, rest]) => rest === -amount);
    if (places.length !== 1) continue;
    const [line] = places[0];
    cause.likely = { line, amount: -amount };
    left.set(line, 0n);
  }
}

function perhapsMissing(candidates: Candidate[], causes: Cause[], left: Map<string, bigint>, controls: ReadonlySet<string>, earning: ReadonlySet<string>): Cause[] {
  const named = new Set(causes.flatMap(({ found }) => found.map(({ key }) => key)));
  const spare = candidates.filter(({ what, key }) => what === 'missing' && !named.has(key));
  const perhaps: Cause[] = [];
  for (const line of earning) {
    const rest = left.get(line) ?? 0n;
    if (size(rest) <= cents) continue;
    const [only, other] = spare.filter(({ parts }) => parts.some((part) => part.line === line && part.amount === rest));
    if (!only || other || !only.parts.some(({ line: on }) => controls.has(on) && size(left.get(on) ?? 0n) > cents)) continue;
    spare.splice(spare.indexOf(only), 1);
    for (const part of only.parts) left.set(part.line, (left.get(part.line) ?? 0n) - part.amount);
    perhaps.push({ what: 'missing', found: [{ key: only.key, of: only.of }], parts: only.parts, perhaps: true });
  }
  return perhaps;
}

export function explain(candidates: Candidate[], left: Map<string, bigint>, controls: ReadonlySet<string>, earning: ReadonlySet<string>): Cause[] {
  const known = takeOff(
    candidates.filter(({ what }) => what !== 'missing'),
    left,
    controls,
  );
  const missing = takeOff(
    candidates.filter(({ what }) => what === 'missing'),
    left,
    controls,
  );
  const causes = [...known, ...missing];
  likelyPlaces(causes, left);
  return [...causes, ...perhapsMissing(candidates, causes, left, controls, earning)];
}
