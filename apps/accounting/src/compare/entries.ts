export type Entry = { code: string; day: string; net: bigint };
export type Theirs = Entry & { row: number; reference: string; description: string };
export type Ours = Entry & { entryId: string; description: string; documents: { id: string; kind: 'invoice' | 'bill'; number: string }[] };
export type PairKind = 'other_day' | 'other_account' | 'other_amount' | 'not_here' | 'not_there';
export type Item = { kind: PairKind; theirs?: Theirs; ours?: Ours };
export type Paired = { items: Item[]; daysSummed: number };

type Pair = [Theirs, Ours];
type Candidates = (theirs: Theirs[], ours: Ours[]) => Pair[];

const oneDay = 24 * 60 * 60 * 1000;
const total = (entries: Entry[]) => entries.reduce((sum, { net }) => sum + net, 0n);

const referenced = ({ reference }: Theirs) => reference.toLowerCase();
const numbered = (ours: Ours) => [...new Set(ours.documents.map(({ number }) => number.toLowerCase()).filter(Boolean))];

function byNumber(ours: Ours[]): Map<string, Ours[]> {
  const found = new Map<string, Ours[]>();
  for (const one of ours) {
    for (const number of numbered(one)) {
      const listed = found.get(number);
      if (listed) listed.push(one);
      else found.set(number, [one]);
    }
  }
  return found;
}

const inTurn: Candidates = (theirs, ours) => {
  const named = byNumber(ours);
  const taken = new Set<Ours>();
  const pairs: Pair[] = [];
  const unnamed = theirs.filter((one) => {
    const listed = named.get(referenced(one));
    let found = listed?.pop();
    while (found && taken.has(found)) found = listed!.pop();
    if (!found) return true;
    taken.add(found);
    pairs.push([one, found]);
    return false;
  });
  const free = ours.filter((other) => !taken.has(other));
  return [...pairs, ...unnamed.slice(0, free.length).map((one, at): Pair => [one, free[at]])];
};

const nearestFirst: Candidates = (theirs, ours) => {
  const free = new Map([...Map.groupBy(ours, ({ day }) => Date.parse(day))].map(([at, listed]) => [at, listed.reverse()]));
  const pairs: Pair[] = [];
  let waiting = theirs;
  for (let gap = 0; waiting.length && pairs.length < ours.length; gap += oneDay) {
    waiting = waiting.filter((one) => {
      const at = Date.parse(one.day);
      const other = free.get(at - gap)?.pop() ?? free.get(at + gap)?.pop();
      if (other) pairs.push([one, other]);
      return !other;
    });
  }
  return pairs;
};

const inDayOrder: Candidates = (theirs, ours) => (theirs.length === ours.length ? theirs.map((one, at): Pair => [one, ours[at]]) : nearestFirst(theirs, ours));

const byReference: Candidates = (theirs, ours) => {
  const named = byNumber(ours);
  const asked = new Map<string, number>();
  for (const one of theirs) asked.set(referenced(one), (asked.get(referenced(one)) ?? 0) + 1);
  return theirs.flatMap((one): Pair[] => {
    const [found, other] = named.get(referenced(one)) ?? [];
    if (!found || other) return [];
    const claims = numbered(found).reduce((sum, number) => sum + (asked.get(number) ?? 0), 0);
    return claims === 1 ? [[one, found]] : [];
  });
};

const onlyOne: Candidates = (theirs, ours) => (theirs.length === 1 && ours.length === 1 ? [[theirs[0], ours[0]]] : []);

function cancelled<Kind extends Entry>(entries: Set<Kind>, key: (entry: Kind) => string | undefined): void {
  for (const [name, group] of Map.groupBy(entries, key)) {
    if (name !== undefined && total(group) === 0n) for (const entry of group) entries.delete(entry);
  }
}

const dayAndNet = ({ code, day, net }: Entry) => `${code} ${day} ${net}`;

function withoutMoves(theirs: Set<Theirs>, ours: Set<Ours>): void {
  const moves = [...Map.groupBy(ours, ({ entryId, code }) => `${entryId} ${code}`).values()].filter((lines) => lines.length > 1 && total(lines) === 0n);
  const moving = new Set(moves.flat());
  const spare = new Map<string, number>();
  const count = (entry: Entry, by: number) => spare.set(dayAndNet(entry), (spare.get(dayAndNet(entry)) ?? 0) + by);
  for (const entry of theirs) count(entry, 1);
  for (const entry of ours) if (!moving.has(entry)) count(entry, -1);
  for (const lines of moves) {
    const theyShowIt = [...Map.groupBy(lines, dayAndNet)].every(([name, same]) => (spare.get(name) ?? 0) >= same.length);
    for (const line of lines) {
      if (theyShowIt) count(line, -1);
      else ours.delete(line);
    }
  }
}

export function pairEntries(theirs: Theirs[], ours: Ours[], end: string): Paired {
  const byDay = (a: Entry & { row?: number }, b: Entry & { row?: number }) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || (a.row ?? 0) - (b.row ?? 0);
  const left = { theirs: new Set([...theirs].sort(byDay)), ours: new Set([...ours].sort(byDay)) };
  withoutMoves(left.theirs, left.ours);
  const items: Item[] = [];
  let daysSummed = 0;
  const groups = (key: (entry: Entry) => string | undefined, among: Ours[]) => {
    const found = new Map<string, { theirs: Theirs[]; ours: Ours[] }>();
    const at = (name: string) => found.get(name) ?? found.set(name, { theirs: [], ours: [] }).get(name)!;
    for (const entry of left.theirs) {
      const name = key(entry);
      if (name !== undefined) at(name).theirs.push(entry);
    }
    for (const entry of among) {
      const name = key(entry);
      if (name !== undefined) at(name).ours.push(entry);
    }
    return [...found.values()];
  };
  const take = (one: Theirs, other: Ours, kind?: PairKind) => {
    if (!left.theirs.has(one) || !left.ours.has(other)) return;
    left.theirs.delete(one);
    left.ours.delete(other);
    if (kind) items.push({ kind, theirs: one, ours: other });
  };
  const pass = (key: (entry: Entry) => string, candidates: Candidates, kind?: PairKind, among = [...left.ours]) => {
    for (const group of groups(key, among)) {
      for (const [one, other] of candidates(group.theirs, group.ours)) take(one, other, kind);
    }
  };
  const summed = (key: (entry: Entry) => string | undefined) => {
    for (const group of groups(key, [...left.ours])) {
      const [fewer, more] = group.theirs.length < group.ours.length ? [group.theirs, group.ours] : [group.ours, group.theirs];
      if (fewer.length !== 1 || more.length < 2) continue;
      if (more.some(({ net }) => net < 0n !== fewer[0].net < 0n) || total(more) !== fewer[0].net) continue;
      for (const entry of group.theirs) left.theirs.delete(entry);
      for (const entry of group.ours) left.ours.delete(entry);
      daysSummed += 1;
    }
  };
  const numbers = new Set(ours.flatMap(({ documents }) => documents.map(({ number }) => number.toLowerCase())));
  const referenceOf = (entry: Entry) => {
    const given = ('documents' in entry ? (entry as Ours).documents[0]?.number : (entry as Theirs).reference)?.toLowerCase();
    return given && numbers.has(given) ? given : undefined;
  };

  pass(dayAndNet, inTurn);
  summed((entry) => {
    const reference = referenceOf(entry);
    return reference === undefined ? undefined : `${entry.code} ${entry.day} ${reference}`;
  });
  summed(({ code, day }) => `${code} ${day}`);
  const inPeriod = () => [...left.ours].filter(({ day }) => day <= end);
  pass(({ code, net }) => `${code} ${net}`, inDayOrder, 'other_day', inPeriod());
  pass(({ code, net }) => `${code} ${net}`, inDayOrder, 'other_day');

  const crossed: Candidates = (some, others) => onlyOne(some, others).filter(([one, other]) => one.code !== other.code);
  pass(({ net }) => String(net), byReference, 'other_account', inPeriod());
  pass(({ net }) => String(net), crossed, 'other_account', inPeriod());
  const way = ({ code, net }: Entry) => `${code} ${net < 0n}`;
  pass(way, byReference, 'other_amount', inPeriod());
  pass((entry) => `${way(entry)} ${entry.day}`, onlyOne, 'other_amount', inPeriod());

  cancelled(left.ours, ({ code, day, documents }) => (day <= end && documents[0] ? `${code} ${documents[0].id}` : undefined));
  cancelled(left.theirs, ({ code, reference }) => (reference ? `${code} ${reference}` : undefined));

  for (const one of left.theirs) items.push({ kind: 'not_here', theirs: one });
  for (const other of left.ours) if (other.day <= end) items.push({ kind: 'not_there', ours: other });
  return { items, daysSummed };
}

export function explainedBy(items: Item[], code: string, end: string): bigint {
  return items.reduce((sum, { theirs, ours }) => {
    const here = ours && ours.code === code && ours.day <= end ? ours.net : 0n;
    const there = theirs && theirs.code === code ? theirs.net : 0n;
    return sum + here - there;
  }, 0n);
}
