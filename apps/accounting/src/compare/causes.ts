import type { Seen, What } from './reasons.ts';

export const cents = 5n;
export const size = (amount: bigint) => (amount < 0n ? -amount : amount);
const mostLookedAt = 100_000;

export type Part = { line: string; amount: bigint; earlier?: true };
export type Candidate = { what: What; key?: string; of: string; parts: Part[] };
export type Cause = { what: What; found: { key?: string; of: string }[]; parts: Part[]; likely?: Part; perhaps?: true };

export function candidatesOf(seen: Seen[], lineOf: (reason: Seen) => string | undefined, moved: (reason: Seen) => boolean): Candidate[] {
  const candidates = new Map<string, Candidate>();
  for (const reason of seen) {
    const line = lineOf(reason);
    if (line === undefined) continue;
    const id = `${reason.what} ${reason.key ?? (reason.what === 'held' ? '' : reason.code)}`;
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

const rest = (left: ReadonlyMap<string, bigint>, { line, amount }: Part) => (left.get(line) ?? 0n) - amount;

function gain(what: What, parts: Part[], left: ReadonlyMap<string, bigint>, controls: ReadonlySet<string>): bigint {
  let total = 0n;
  for (const part of parts) {
    const before = left.get(part.line) ?? 0n;
    const after = rest(left, part);
    const rounding = size(after) <= cents;
    if (size(after) >= size(before) || (after * before < 0n && !rounding)) return 0n;
    if (what === 'missing' && controls.has(part.line) && !rounding) return 0n;
    total += size(before) - size(after);
  }
  return total;
}

const settles = (parts: Part[], left: ReadonlyMap<string, bigint>) => parts.every((part) => size(rest(left, part)) <= cents);

const shapes = new WeakMap<Candidate, string>();

function shape(candidate: Candidate): string {
  const known = shapes.get(candidate);
  if (known !== undefined) return known;
  const parts = candidate.parts.map(({ line, amount, earlier }) => `${line}:${amount}:${earlier ?? ''}`);
  const made = `${candidate.what} ${parts.toSorted().join(' ')}`;
  shapes.set(candidate, made);
  return made;
}

const holds = (line: string, amount: bigint) => `${line} ${amount}`;
const near = Array.from({ length: Number(cents) * 2 + 1 }, (_, step) => BigInt(step) - cents);

function mostGained(candidates: Candidate[], left: ReadonlyMap<string, bigint>, controls: ReadonlySet<string>): Candidate | undefined {
  let best = 0n;
  let chosen: Candidate | undefined;
  for (const candidate of candidates) {
    const found = gain(candidate.what, candidate.parts, left, controls);
    if (found > best) [best, chosen] = [found, candidate];
  }
  return chosen;
}

function together(one: Candidate, other: Candidate): Part[] {
  const sums = new Map(one.parts.map((part) => [part.line, part.amount]));
  for (const { line, amount } of other.parts) sums.set(line, (sums.get(line) ?? 0n) + amount);
  return [...sums].map(([line, amount]) => ({ line, amount }));
}

function pairsThatSettle(candidates: Candidate[], left: ReadonlyMap<string, bigint>, controls: ReadonlySet<string>, budget: { looks: number }): Candidate[][] {
  budget.looks -= candidates.length;
  if (budget.looks < 0) return [];
  const alike = Map.groupBy(candidates, shape);
  const twoOfEach = [...alike.values()].flatMap((same) => same.slice(0, 2));
  const holding = Map.groupBy(
    twoOfEach.flatMap((candidate) => candidate.parts.map(({ line, amount }) => ({ at: holds(line, amount), candidate }))),
    ({ at }) => at,
  );
  const pairs = new Map<string, Candidate[]>();
  for (const [key, [one]] of alike) {
    const off = one.what === 'missing' ? undefined : one.parts.find((part) => size(rest(left, part)) > cents);
    if (!off) continue;
    const wanted = rest(left, off);
    const partners = near.flatMap((step) => holding.get(holds(off.line, wanted + step)) ?? []);
    budget.looks -= partners.length;
    if (budget.looks < 0) return [];
    for (const { candidate: other } of partners) {
      const parts = together(one, other);
      const moving = parts.filter(({ amount }) => amount);
      if (other !== one && settles(parts, left) && gain(other.what, moving, left, controls)) pairs.set([key, shape(other)].toSorted().join(' and '), [one, other]);
    }
  }
  return [...pairs.values()];
}

function standingAlone(pairs: Candidate[][]): Candidate[] | undefined {
  const reached = pairs.map((pair) => new Set(pair.flatMap(({ parts }) => parts.map(({ line }) => line))));
  const times = Map.groupBy(reached.flatMap((lines) => [...lines]), (line) => line);
  return pairs.find((_, index) => [...reached[index]!].every((line) => times.get(line)!.length === 1));
}

function takeOff(candidates: Candidate[], left: Map<string, bigint>, controls: ReadonlySet<string>): Candidate[] {
  const known = new Set(candidates.filter(({ what }) => what !== 'missing'));
  const missing = new Set(candidates.filter(({ what }) => what === 'missing'));
  const byFirst = Map.groupBy(
    [...missing].filter(({ parts }) => parts.length),
    ({ parts: [{ line, amount }] }) => holds(line, amount),
  );
  const missingNear = () =>
    [...left]
      .flatMap(([line, owed]) => near.flatMap((step) => byFirst.get(holds(line, owed + step)) ?? []))
      .filter((candidate) => missing.has(candidate) && settles(candidate.parts, left));
  const taken: Candidate[] = [];
  const budget = { looks: mostLookedAt };
  const drop = (candidate: Candidate) => {
    known.delete(candidate);
    missing.delete(candidate);
  };
  const take = (candidate: Candidate) => {
    drop(candidate);
    taken.push(candidate);
    for (const part of candidate.parts) left.set(part.line, rest(left, part));
  };
  for (;;) {
    const open = [...known];
    const settling = open.filter(({ parts }) => settles(parts, left));
    const whole = mostGained(settling, left, controls) ?? mostGained(missingNear(), left, controls);
    const pairs = whole || budget.looks < 0 ? [] : pairsThatSettle([...known, ...missing], left, controls, budget);
    const pair = standingAlone(pairs);
    if (!pair && pairs.length) {
      const either = new Set(pairs.flat().map(shape));
      for (const candidate of [...known, ...missing]) if (either.has(shape(candidate))) drop(candidate);
      continue;
    }
    const single = whole ?? (pair ? undefined : (mostGained(open, left, controls) ?? mostGained([...missing], left, controls)));
    const next = single ? [single] : pair;
    if (!next) return taken;
    next.forEach(take);
  }
}

const descending = (one: bigint, other: bigint) => (one < other ? 1 : one > other ? -1 : 0);

function named(candidates: Candidate[], taken: Candidate[]): Cause[] {
  const used = new Set(taken);
  const spare = Map.groupBy(candidates.filter((candidate) => !used.has(candidate)), shape);
  const moves = ({ parts }: Candidate) => parts.reduce((sum, { amount }) => sum + size(amount), 0n);
  const listed = taken.toSorted((one, other) => Number(one.what === 'missing') - Number(other.what === 'missing') || descending(moves(one), moves(other)));
  return listed.map((chosen) => {
    const also = spare.get(shape(chosen))?.splice(0) ?? [];
    return { what: chosen.what, found: [chosen, ...also].map(({ key, of }) => ({ key, of })), parts: chosen.parts };
  });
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
  const already = new Set(causes.flatMap(({ found }) => found.map(({ key }) => key)));
  const spare = candidates.filter(({ what, key }) => what === 'missing' && !already.has(key));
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

function attempt(candidates: Candidate[], start: ReadonlyMap<string, bigint>, controls: ReadonlySet<string>, earning: ReadonlySet<string>, first?: Candidate) {
  const left = new Map(start);
  for (const part of first?.parts ?? []) left.set(part.line, rest(left, part));
  const others = first ? candidates.filter(({ what }) => what !== 'held') : candidates;
  const taken = takeOff(others, left, controls);
  const causes = first ? named([first, ...others], [first, ...taken]) : named(others, taken);
  likelyPlaces(causes, left);
  causes.push(...perhapsMissing(others, causes, left, controls, earning));
  return { causes, left, over: [...left.values()].reduce((sum, amount) => sum + size(amount), 0n) };
}

export function explain(candidates: Candidate[], left: Map<string, bigint>, controls: ReadonlySet<string>, earning: ReadonlySet<string>): Cause[] {
  const held = candidates.find(({ what }) => what === 'held');
  const owed = held?.parts.filter(({ line }) => controls.has(line)) ?? [];
  const booked = held?.parts.filter(({ line }) => !controls.has(line)) ?? [];
  let best = attempt(candidates.map((one) => (one === held ? { ...one, parts: owed } : one)), left, controls, earning);
  if (held && gain(held.what, owed, left, controls)) {
    const some = booked.reduce<Part[][]>((made, part) => [...made, ...made.map((parts) => [...parts, part])], [[]]);
    for (const parts of some.toSorted((one, other) => one.length - other.length)) {
      const found = attempt(candidates, left, controls, earning, { ...held, parts: [...owed, ...parts] });
      if (found.over < best.over - cents) best = found;
    }
  }
  for (const [line, amount] of best.left) left.set(line, amount);
  return best.causes;
}
