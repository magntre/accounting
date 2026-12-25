export const triesPerSession = 5;

export function waitMinutes(wrongInARow: number): number {
  return wrongInARow < 5 ? 0 : ([1, 5, 15][wrongInARow - 5] ?? 60);
}
