import type { Day, Due, EarlierReturn, LateAdvice, Period, ReturnFigures } from '../countries/tax.ts';
import { refused, type Refused } from '../refusal.ts';
import { settingsOn, type Registration } from './settings.ts';

export type TakeableDue = Due & {
  id: string;
  posting: string;
  reverses: string | null;
  awaits?: string | null;
  net: bigint;
  supplyInfo: string | null;
};

export type FiledPeriod = { end: Day; figures?: EarlierReturn };

export type Choice = { periodEnd: Day; include?: boolean; reason?: string; reasons?: Readonly<Record<string, string>> };

export type LatePeriod<T> = { period: Period; items: (LateAdvice<T> & { included: boolean })[] };

export type Preview<T> = {
  period: Period;
  figures: ReturnFigures;
  current: T[];
  late: LatePeriod<T>[];
  unclaimed: T[];
};

export function periodHolding(found: Registration, day: Day): Period | Refused {
  const dated = settingsOn(found, day);
  return 'refused' in dated ? dated : found.country.tax.periodOf(day, dated.settings, dated.since, dated.until);
}

function dayBefore(day: Day): Day {
  return new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
}

export function chosenPeriod(found: Registration, today: Day, end?: Day): Period | Refused {
  if (end !== undefined) {
    const period = periodHolding(found, end);
    if ('refused' in period || period.end === end) return period;
    return refused({ code: 'period', message: `no taxable period ends on ${end}` });
  }
  const running = periodHolding(found, today);
  if ('refused' in running || running.start <= found.history[0].startsOn) return running;
  return periodHolding(found, dayBefore(running.start));
}

export function standing<T extends TakeableDue>(dues: readonly T[]): T[] {
  const present = new Set(dues.map(({ posting }) => posting));
  const undone = new Set(dues.flatMap(({ reverses }) => (reverses && present.has(reverses) ? [reverses] : [])));
  return dues.filter(({ posting, reverses }) => !undone.has(posting) && !(reverses && undone.has(reverses)));
}

export function previewReturn<T extends TakeableDue>(
  found: Registration,
  period: Period,
  dues: readonly T[],
  filed: readonly FiledPeriod[],
  choices: readonly Choice[] = [],
): Preview<T> | Refused {
  const dated = settingsOn(found, period.end);
  if ('refused' in dated) return dated;
  const bought = new Set(
    found.country.tax.codes(dated.settings).flatMap(({ code, direction }) => (direction === 'purchase' ? [code] : [])),
  );
  const held = standing(dues);
  const current: T[] = [];
  const unclaimed: T[] = [];
  const earlier = new Map<Day, { period: Period; filed?: FiledPeriod; dues: T[] }>();
  const under = (original: Period, return_: FiledPeriod | undefined, due: T) => {
    const group = earlier.get(original.end) ?? { period: original, filed: return_, dues: [] };
    group.dues.push(due);
    earlier.set(original.end, group);
  };
  const tooOld = (due: T) => {
    const advised = found.country.tax.lateAdvice([due], undefined, period);
    return !('refused' in advised) && advised[0].ground === 'over_two_years';
  };
  for (const due of held) {
    if (due.date > period.end) continue;
    if (bought.has(due.code) && due.tax !== 0n && due.supplyInfo !== 'held') {
      unclaimed.push(due);
    } else if (due.date >= period.start) {
      if (!due.belongs || due.belongs >= period.start || !tooOld(due)) {
        current.push(due);
        continue;
      }
      const registered = found.history[0].startsOn;
      const original = periodHolding(found, due.belongs > registered ? due.belongs : registered);
      if ('refused' in original) return original;
      under(original, filed.find(({ end }) => end === original.end), due);
    } else {
      const original = periodHolding(found, due.date);
      if ('refused' in original) return original;
      const return_ = filed.find(({ end }) => end === original.end);
      if (!return_) continue;
      under(original, return_, due);
    }
  }
  const late: LatePeriod<T>[] = [];
  for (const [end, group] of [...earlier].sort(([a], [b]) => a.localeCompare(b))) {
    const choice = choices.find(({ periodEnd }) => periodEnd === end);
    const advised = found.country.tax.lateAdvice(group.dues, group.filed?.figures, period, ({ id }) => choice?.reasons?.[id] ?? choice?.reason);
    if ('refused' in advised) return advised;
    const items = advised.map((each) => ({
      ...each,
      included: each.advice !== 'reason_needed' && (choice?.include ?? each.advice === 'include'),
    }));
    late.push({ period: group.period, items });
  }
  const included = () => [...current, ...late.flatMap(({ items }) => items.filter((item) => item.included).map(({ due }) => due))];
  const taking = new Set(included().map(({ id }) => id));
  const left = new Set(held.flatMap(({ id }) => (taking.has(id) ? [] : [id])));
  const waits = ({ awaits }: T) => !!awaits && left.has(awaits);
  for (const { items } of late) for (const item of items) item.included &&= !waits(item.due);
  current.splice(0, current.length, ...current.filter((due) => !waits(due)));
  const figures = found.country.tax.returnFigures(included());
  if ('refused' in figures) return figures;
  return { period, figures, current, late, unclaimed };
}

export function defaultTake<T extends TakeableDue>(
  found: Registration,
  period: Period,
  dues: readonly T[],
  filed: readonly FiledPeriod[],
): T[] | Refused {
  const reached = dues.filter(({ date }) => date <= period.end);
  const preview = previewReturn(found, period, reached, filed);
  if ('refused' in preview) return preview;
  const left = leftOut(reached, preview);
  return reached.filter(({ id }) => !left.has(id));
}

export function takenThrough<T extends TakeableDue>(
  found: Registration,
  periods: readonly Period[],
  dues: readonly T[],
  filed: readonly FiledPeriod[],
): T[][] | Refused {
  const taken = new Set<string>();
  const each: T[][] = [];
  for (const [at, period] of periods.entries()) {
    const own = defaultTake(found, period, dues.filter(({ id }) => !taken.has(id)), [...filed, ...periods.slice(0, at)]);
    if ('refused' in own) return own;
    for (const { id } of own) taken.add(id);
    each.push(own);
  }
  return each;
}

export function lessened<T extends TakeableDue & { gross: bigint }>(dues: readonly T[]): T[] {
  const listed = new Set(dues.map(({ id }) => id));
  return dues.flatMap((due) => {
    if (due.awaits && listed.has(due.awaits)) return [];
    const less = dues.filter(({ awaits }) => awaits === due.id);
    if (!less.length) return [due];
    const sum = (amount: 'net' | 'tax' | 'gross') => less.reduce((total, other) => total + other[amount], due[amount]);
    const tax = sum('tax');
    return tax ? [{ ...due, net: sum('net'), tax, gross: sum('gross') }] : [];
  });
}

export function leftOut<T extends TakeableDue>(dues: readonly T[], { late, unclaimed }: Pick<Preview<T>, 'late' | 'unclaimed'>): Set<string> {
  const excluded = late.flatMap(({ items }) => items.filter(({ included }) => !included).map(({ due }) => due));
  const left = new Set([...excluded, ...unclaimed].map(({ id }) => id));
  for (const { id, awaits } of dues) if (awaits && left.has(awaits)) left.add(id);
  return left;
}
