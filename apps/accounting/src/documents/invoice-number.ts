export type Numbering = { prefix: string; next: number };

export const usualNumbering: Numbering = { prefix: 'INV-', next: 1 };

export const isPrefix = (prefix: string) => /^[A-Za-z0-9./-]{0,20}$/.test(prefix);

export const invoiceNumber = ({ prefix, next }: Numbering) => `${prefix}${String(next).padStart(4, '0')}`;

export function freeSequence(numbering: Numbering, used: ReadonlySet<string>): number {
  let next = numbering.next;
  while (used.has(invoiceNumber({ ...numbering, next }).toLowerCase())) next += 1;
  return next;
}
