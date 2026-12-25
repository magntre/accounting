import type { Line } from './statement.ts';

export type Source = 'file' | 'feed';
export type Stored = { date: string; amount: bigint; description: string; source: Source; fileRow: number | null };
export type Verdict = 'new' | 'known' | 'possible' | 'stored';

const folded = (description: string) => description.normalize('NFC').toLowerCase();

const money = ({ date, amount }: Line | Stored) => `${date} ${amount}`;

export function classify(lines: Line[], stored: Stored[], source: Source): Verdict[] {
  const unmatched = Map.groupBy(stored, money);
  const verdicts: Verdict[] = lines.map(() => 'new');
  const match = (verdict: Verdict, same: (line: Line, other: Stored) => boolean) => {
    for (const [index, line] of lines.entries()) {
      if (verdicts[index] !== 'new') continue;
      const others = unmatched.get(money(line)) ?? [];
      const found = others.findIndex((other) => same(line, other));
      if (found < 0) continue;
      others.splice(found, 1);
      verdicts[index] = verdict;
    }
  };
  match('stored', (line, other) => line.row === other.fileRow);
  match('known', (line, other) => other.source === source && folded(line.description) === folded(other.description));
  match('possible', () => true);
  return verdicts;
}
