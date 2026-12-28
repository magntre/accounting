export function rowInHand(key: string, held: number, rows: number): number | undefined {
  const to: Record<string, number> = { ArrowUp: held - 1, ArrowDown: held + 1, Home: 0, End: rows - 1 };
  if (!Object.hasOwn(to, key) || rows === 0) return undefined;
  return Math.min(Math.max(to[key], 0), rows - 1);
}

export function focusRows(body: EventTarget | null): HTMLTableRowElement[] {
  return Array.from((body as HTMLTableSectionElement).querySelectorAll<HTMLTableRowElement>('tr[tabindex]'));
}

export function moveInRows(event: KeyboardEvent, held: number): void {
  const rows = focusRows(event.currentTarget);
  const next = rowInHand(event.key, held, rows.length);
  if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  rows[next]?.focus();
}
