import { fullYear, writtenDay } from '../../../../../libs/api/src/bank-text.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';

export type DateOrder = 'DD/MM/YYYY' | 'MM/DD/YYYY';

const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{4}$/;

export function orderExample(written: readonly string[]): string | undefined {
  const dates = written.map(fullYear).flatMap((date) => {
    const [, first, second] = numeric.exec(date) ?? [];
    return first ? [{ date, first: Number(first), second: Number(second) }] : [];
  });
  if (dates.some(({ first, second }) => first > 12 || second > 12)) return undefined;
  return dates.find(({ first, second }) => first && second && first !== second)?.date;
}

export const orderWays = (example: string): readonly { order: DateOrder; day: string }[] =>
  (['DD/MM/YYYY', 'MM/DD/YYYY'] as const).map((order) => ({ order, day: formatDay(writtenDay(example, order)!, 0) }));
