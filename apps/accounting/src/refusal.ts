export type Refusal = { code: string; message: string; row?: number; column?: string; value?: string; on?: string };
export type Refused<Code extends string = string> = { refused: (Refusal & { code: Code })[]; more: number };

export const shown = 20;

export function refusedAll<Code extends string>(problems: (Refusal & { code: Code })[]): Refused<Code> {
  return { refused: problems.slice(0, shown), more: Math.max(problems.length - shown, 0) };
}

export function refused<Code extends string>(...problems: (Refusal & { code: Code })[]): Refused<Code> {
  return refusedAll(problems);
}

export function describe({ message, row, column }: Refusal): string {
  const where = [row && `row ${row}`, column && `column ${column}`].filter(Boolean).join(', ');
  return where ? `${where}: ${message}` : message;
}
