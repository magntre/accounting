const written = /^([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d*))?$/;

export function typedAmount(text: string, decimals: number): bigint | undefined {
  const [, sign, whole, fraction = ''] = written.exec(text.trim()) ?? [];
  if (whole === undefined || fraction.length > decimals) return undefined;
  const value = BigInt(`${whole.replaceAll(',', '')}${fraction.padEnd(decimals, '0')}`);
  return sign === '-' || sign === '−' ? -value : value;
}

export function wireAmount(minor: bigint, decimals: number): string {
  const digits = String(minor < 0n ? -minor : minor).padStart(decimals + 1, '0');
  const fraction = decimals > 0 ? `.${digits.slice(-decimals)}` : '';
  return `${minor < 0n ? '-' : ''}${digits.slice(0, digits.length - decimals)}${fraction}`;
}

export function signedAs(line: bigint, typed: bigint): bigint {
  return line < 0n && typed > 0n ? -typed : typed;
}

export function remaining(line: bigint, amounts: readonly (bigint | undefined)[]): bigint | undefined {
  return amounts.reduce<bigint | undefined>((left, amount) => (left === undefined || amount === undefined ? undefined : left - amount), line);
}

function leftOf(line: bigint, read: readonly (bigint | undefined)[]): bigint | undefined {
  const left = remaining(line, read);
  return left === undefined || line >= 0n ? left : -left;
}

export type SupplyInfo = 'held' | 'not_held';

export type Entered = {
  readonly pays: { readonly account: string } | { readonly document: string } | undefined;
  readonly tax: string;
  readonly reason: string;
  readonly supplyInfo: SupplyInfo | '';
  readonly amount: string;
};

export type SentPart =
  | { account: string; amount: string; tax?: string; reason?: string; supplyInfo?: SupplyInfo }
  | { document: string; amount: string };

export type Unfinished = { readonly row: number; readonly field: 'pays' | 'amount' | 'tax' } | { readonly left: bigint };

export const mostParts = 50;

export function entered(amount: bigint, decimals: number): Entered {
  return { pays: undefined, tax: '', reason: '', supplyInfo: '', amount: wireAmount(amount, decimals) };
}

function amounts(line: bigint, parts: readonly Entered[], decimals: number): (bigint | undefined)[] {
  return parts.map((part) => {
    const typed = typedAmount(part.amount, decimals);
    return typed === undefined ? undefined : signedAs(line, typed);
  });
}

export function split(line: bigint, parts: readonly Entered[], decimals: number): readonly Entered[] {
  if (parts.length >= mostParts) return parts;
  const left = leftOf(line, amounts(line, parts, decimals)) ?? 0n;
  return [...parts, entered(line < 0n ? (left > 0n ? left : 0n) : left, decimals)];
}

export function sent(line: bigint, parts: readonly Entered[], decimals: number, registered: boolean): SentPart[] | Unfinished {
  const read = amounts(line, parts, decimals);
  const out: SentPart[] = [];
  for (const [index, { pays, tax, reason, supplyInfo }] of parts.entries()) {
    const row = index + 1;
    const amount = read[index];
    if (pays === undefined) return { row, field: 'pays' };
    if (amount === undefined || amount === 0n) return { row, field: 'amount' };
    if ('document' in pays) {
      out.push({ document: pays.document, amount: wireAmount(amount, decimals) });
      continue;
    }
    if (registered && tax === '') return { row, field: 'tax' };
    out.push({
      account: pays.account,
      amount: wireAmount(amount, decimals),
      ...(registered && { tax }),
      ...(registered && reason !== '' && { reason }),
      ...(registered && supplyInfo !== '' && { supplyInfo }),
    });
  }
  const left = leftOf(line, read)!;
  return left === 0n ? out : { left };
}
