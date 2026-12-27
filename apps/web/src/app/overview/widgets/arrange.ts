import type { SummaryWidget } from '../../../../../../libs/api/src/routes.ts';
import type { Widget } from './registry.ts';

export type Arranged = Widget & { readonly hidden: boolean };

const most = 50;

export function arranged(saved: readonly SummaryWidget[] | null, known: readonly Widget[]): Arranged[] {
  const kept = (saved ?? []).flatMap(({ id, column, hidden }) => known.filter((widget) => widget.id === id).map((widget) => ({ ...widget, column, hidden })));
  const rest = known.filter((widget) => !kept.some(({ id }) => id === widget.id)).map((widget) => ({ ...widget, hidden: false }));
  return [...kept, ...rest];
}

export function moved(list: readonly Arranged[], id: string, by: -1 | 1): Arranged[] {
  const from = list.findIndex((widget) => widget.id === id);
  const next = [...list];
  if (from < 0 || !list[from + by]) return next;
  [next[from], next[from + by]] = [list[from + by]!, list[from]!];
  return next;
}

export type Shown = Arranged & { readonly at: number };

export function banded(list: readonly Arranged[]): Shown[][][] {
  const bands: Shown[][][] = [];
  let halves: [Shown[], Shown[]] | undefined;
  list
    .filter((widget) => !widget.hidden)
    .forEach((widget, at) => {
      if (widget.size === 'full') {
        bands.push([[{ ...widget, at }]]);
        halves = undefined;
        return;
      }
      if (!halves) bands.push((halves = [[], []]));
      halves[widget.column - 1]!.push({ ...widget, at });
    });
  return bands;
}

export function toSave(list: readonly Arranged[], saved: readonly SummaryWidget[] | null): SummaryWidget[] {
  const others = (saved ?? []).filter(({ id }) => !list.some((widget) => widget.id === id));
  return [...list.map(({ id, column, hidden }) => ({ id, column, hidden })), ...others].slice(0, most);
}
