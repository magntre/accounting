export interface Row {
  readonly at: number;
  readonly width: number;
  readonly total: number;
}

export function shownAt({ at, width, total }: Row, left: number, size: number, edge: number): number {
  if (left - edge >= at && left + size + edge <= at + width) return at;
  const centred = left - (width - size) / 2;
  return Math.max(0, Math.min(centred, total - width));
}

export function faded({ at, width, total }: Row, edge: number): readonly [before: number, after: number] {
  return [at > 1 ? edge : 0, at + width < total - 1 ? edge : 0];
}
