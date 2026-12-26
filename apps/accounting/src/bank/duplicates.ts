import type { Line } from './statement.ts';

export type Source = 'file' | 'feed';
export type Stored = {
  line: string;
  date: string;
  amount: bigint;
  description: string;
  source: Source;
  fileRow: number | null;
  twin: boolean;
};
export type Verdict = 'new' | 'known' | 'possible' | 'stored';

const folded = (description: string) => description.normalize('NFC').toLowerCase();

const money = ({ date, amount }: Line | Stored) => `${date} ${amount}`;

export const heldDays = 3;

type Dated = { date: string; amount: bigint };

export const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

export const near = (wanted: Dated) => (line: Dated) =>
  line.amount === wanted.amount && daysApart(line.date, wanted.date) <= heldDays;

const day = ({ date }: Dated) => Date.parse(date) / 86_400_000;

const around = Array.from({ length: 2 * heldDays + 1 }, (_, index) => index - heldDays);

export function pairing<Wanted extends Dated, Kept extends Dated>(
  lines: Kept[],
  lineOf: (kept: Kept) => unknown = (kept) => kept,
): (wanted: Wanted) => boolean {
  const onDay = Map.groupBy(lines, (line) => `${day(line)} ${line.amount}`);
  const holder = new Map<unknown, Wanted>();
  const held = new Map<Wanted, unknown>();
  const seenFree = new Map<Kept[], number>();
  const spent = new Set<unknown>();
  const within = (wanted: Wanted) => around.flatMap((off) => [onDay.get(`${day(wanted) + off} ${wanted.amount}`) ?? []]);
  const free = (wanted: Wanted) => {
    for (const bucket of within(wanted)) {
      let at = seenFree.get(bucket) ?? 0;
      while (at < bucket.length && holder.has(lineOf(bucket[at]))) at++;
      seenFree.set(bucket, at);
      if (at < bucket.length) return { id: lineOf(bucket[at]) };
    }
  };
  return (first) => {
    const reached = new Map<unknown, Wanted>();
    const read = new Set<Kept[]>();
    const queue = [first];
    for (const wanted of queue) {
      const open = free(wanted);
      if (open) {
        let id = open.id;
        let next = wanted;
        for (;;) {
          const before = held.get(next);
          holder.set(id, next);
          held.set(next, id);
          if (next === first) return true;
          id = before;
          next = reached.get(id)!;
        }
      }
      for (const bucket of within(wanted)) {
        if (read.has(bucket)) continue;
        read.add(bucket);
        for (const id of bucket.map(lineOf)) {
          if (spent.has(id) || reached.has(id)) continue;
          reached.set(id, wanted);
          queue.push(holder.get(id)!);
        }
      }
    }
    for (const id of reached.keys()) spent.add(id);
    return false;
  };
}

export function classify(lines: Line[], stored: Stored[], source: Source): Verdict[] {
  const unmatched = Map.groupBy(stored, money);
  const verdicts: Verdict[] = lines.map(() => 'new');
  const used = new Set<string>();
  const match = (verdict: Verdict, same: (line: Line, other: Stored) => boolean) => {
    for (const [index, line] of lines.entries()) {
      if (verdicts[index] !== 'new') continue;
      const others = unmatched.get(money(line)) ?? [];
      const found = others.findIndex((other) => !used.has(other.line) && same(line, other));
      if (found < 0) continue;
      used.add(others.splice(found, 1)[0].line);
      verdicts[index] = verdict;
    }
  };
  match('stored', (line, other) => line.row === other.fileRow);
  match('known', (line, other) => other.source === source && folded(line.description) === folded(other.description));
  match('possible', () => true);
  const spare = stored.filter((other) => other.twin && !used.has(other.line));
  const nearby = pairing<Line, Stored>(spare, (other) => other.line);
  for (const [index, line] of lines.entries()) {
    if (verdicts[index] === 'new' && nearby(line)) verdicts[index] = 'possible';
  }
  return verdicts;
}
