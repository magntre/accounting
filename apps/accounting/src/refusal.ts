export type Refusal = { code: string; message: string; row?: number; column?: string; value?: string };
export type Refused = { refused: Refusal[]; more: number };

export const shown = 20;

export function refusedAll(problems: Refusal[]): Refused {
  return { refused: problems.slice(0, shown), more: Math.max(problems.length - shown, 0) };
}

export function refused(...problems: Refusal[]): Refused {
  return refusedAll(problems);
}

export function describe({ message, row, column }: Refusal): string {
  const where = [row && `row ${row}`, column && `column ${column}`].filter(Boolean).join(', ');
  return where ? `${where}: ${message}` : message;
}
