export type Numbering = { prefix: string; next: number };

export const usualNumbering: Numbering = { prefix: 'INV-', next: 1 };

export const isPrefix = (prefix: string) => /^[A-Za-z0-9./-]{0,20}$/.test(prefix);

export const invoiceNumber = ({ prefix, next }: Numbering) => `${prefix}${String(next).padStart(4, '0')}`;
