export function rowInHand(key: string, held: number, rows: number): number | undefined {
  const to: Record<string, number> = { ArrowUp: held - 1, ArrowDown: held + 1, Home: 0, End: rows - 1 };
  if (!Object.hasOwn(to, key) || rows === 0) return undefined;
  return Math.min(Math.max(to[key], 0), rows - 1);
}
