export const foreignDecimals = 2;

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

const percent = /^(\d+)(?:\.(\d{0,4}))?\s*%$/;

const roundedUp = (value: bigint, by: bigint) => (value * 2n + by) / (by * 2n);

const within = (part: bigint, line: bigint) => (part === 0n || part >= (line < 0n ? -line : line) ? 'refused' : part);

export function sharedAmount(line: bigint, text: string): bigint | 'refused' | undefined {
  const [, whole, fraction = ''] = percent.exec(text.trim()) ?? [];
  if (whole === undefined) return undefined;
  const share = BigInt(`${whole}${fraction}`);
  const full = 100n * 10n ** BigInt(fraction.length);
  return within(roundedUp((line < 0n ? -line : line) * share, full), line);
}

export function sameShare(part: bigint, total: bigint) {
  const written = (decimals: number) => {
    const full = 100n * 10n ** BigInt(decimals);
    const share = roundedUp(part * full, total);
    return { share: `${wireAmount(share, decimals)}%`, rest: `${wireAmount(full - share, decimals)}%` };
  };
  const typed = [0, 1, 2, 3, 4].map(written).find(({ share }) => sharedAmount(total, share) === part);
  const of = (line: bigint) => (typed ? sharedAmount(line, typed.share)! : within(roundedUp((line < 0n ? -line : line) * part, total), line));
  return { ...(typed ?? written(2)), exact: typed !== undefined, of };
}

export function signedAs(line: bigint, typed: bigint): bigint {
  return line < 0n ? -typed : typed;
}

export const comesBack = (line: bigint, typed: string, decimals: number) => signedAs(line, typedAmount(typed, decimals) ?? 0n) > 0n;

export function remaining(line: bigint, amounts: readonly (bigint | undefined)[]): bigint | undefined {
  return amounts.reduce<bigint | undefined>((left, amount) => (left === undefined || amount === undefined ? undefined : left - amount), line);
}

export type SupplyInfo = 'held' | 'not_held';

export type FilledFrom = { readonly date: string; readonly text: string } | { readonly usual: string };

export type Filled = { readonly tax: string; readonly reason?: string } & FilledFrom;

export type Entered = {
  readonly filled?: FilledFrom | undefined;
  readonly again?: { readonly date: string; readonly text: string } | undefined;
  readonly find: string;
  readonly pays: { readonly account: string } | { readonly document: string; readonly currency?: string } | { readonly transfer: string; readonly other?: string } | undefined;
  readonly tax: string;
  readonly reason: string;
  readonly supplyInfo: SupplyInfo | '';
  readonly amount: string;
  readonly typed?: boolean;
  readonly share?: string | undefined;
  readonly settles: string;
  readonly payout: string;
  readonly taken: string;
  readonly fee: string;
  readonly feeAccount: string;
};

export function lastUsed(part: Entered, last: Filled | undefined): Partial<Entered> {
  if (part.tax && !part.filled) return {};
  const tax = last?.tax ?? '';
  return { tax, reason: last?.reason ?? '', supplyInfo: tax === part.tax ? part.supplyInfo : '', filled: last && ('usual' in last ? { usual: last.usual } : { date: last.date, text: last.text }) };
}

export type SentPart =
  | { account: string; amount: string; tax?: string; reason?: string; supplyInfo?: SupplyInfo }
  | { account: string; amount: string; currency: string; taken: string; fee?: string; feeAccount?: string; tax?: string; reason?: string; supplyInfo?: SupplyInfo }
  | { document: string; amount: string; settles?: string }
  | { account: string; amount: string; other?: string };

export type Unfinished = { readonly row: number; readonly field: 'pays' | 'amount' | 'settles' | 'tax' | 'payout' | 'taken' | 'fee' | 'feeAccount' } | { readonly left: bigint };

export const mostParts = 50;

export const homePayout = 'home';

export function paidOutChange(before: string, payout: string): Partial<Entered> {
  const home = payout === homePayout && (before === '' || before === homePayout);
  return { payout, ...(!home && { tax: '', reason: '', supplyInfo: '' }) };
}

export const typedFields = ['amount', 'settles', 'taken', 'fee'] as const;

export function entered(amount: bigint, decimals: number): Entered {
  return { find: '', pays: undefined, tax: '', reason: '', supplyInfo: '', amount: wireAmount(amount, decimals), settles: '', payout: '', taken: '', fee: '', feeAccount: '' };
}

function amounts(line: bigint, parts: readonly Entered[], decimals: number): (bigint | undefined)[] {
  return parts.map((part) => {
    const typed = typedAmount(part.amount, decimals);
    return typed === undefined ? undefined : signedAs(line, typed);
  });
}

export function split(line: bigint, parts: readonly Entered[], decimals: number): readonly Entered[] {
  if (parts.length >= mostParts) return parts;
  return restInLast(line, [...parts, entered(0n, decimals)], decimals);
}

export function restInLast(line: bigint, parts: readonly Entered[], decimals: number): readonly Entered[] {
  const last = parts.at(-1);
  if (!last || last.typed) return parts;
  const others = parts.slice(0, -1);
  const left = remaining(line, amounts(line, others, decimals));
  if (left === undefined) return parts;
  const rest = signedAs(line, left);
  return [...others, { ...last, amount: wireAmount(rest < 0n ? 0n : rest, decimals) }];
}

export function sent(line: bigint, parts: readonly Entered[], decimals: number, registered: boolean, holding: ReadonlySet<string> = new Set()): SentPart[] | Unfinished {
  const read = amounts(line, parts, decimals);
  const rest = remaining(line, read);
  const left = rest === undefined ? undefined : signedAs(line, rest);
  if (parts.length > 1 && !parts.at(-1)?.typed && left !== undefined && left < 0n) return { left };
  const out: SentPart[] = [];
  for (const [index, { pays, tax, reason, supplyInfo, settles, payout, taken, fee, feeAccount }] of parts.entries()) {
    const row = index + 1;
    const amount = read[index];
    if (pays === undefined) return { row, field: 'pays' };
    if (amount === undefined || amount === 0n) return { row, field: 'amount' };
    if ('document' in pays) {
      const paying = { document: pays.document, amount: wireAmount(amount, decimals) };
      if (pays.currency === undefined) {
        out.push(paying);
        continue;
      }
      const abroad = typedAmount(settles, foreignDecimals);
      if (abroad === undefined || abroad === 0n) return { row, field: 'settles' };
      out.push({ ...paying, settles: wireAmount(signedAs(amount, abroad < 0n ? -abroad : abroad), foreignDecimals) });
      continue;
    }
    if ('transfer' in pays) {
      const { transfer, other } = pays;
      out.push({ account: transfer, amount: wireAmount(amount, decimals), ...(other && { other }) });
      continue;
    }
    const taxed = {
      ...(registered && { tax }),
      ...(registered && reason !== '' && { reason }),
      ...(registered && supplyInfo !== '' && { supplyInfo }),
    };
    const base = { account: pays.account, amount: wireAmount(amount, decimals) };
    const held = holding.has(pays.account) ? payout : homePayout;
    if (held === '') return { row, field: 'payout' };
    if (held !== homePayout) {
      const gross = typedAmount(taken, foreignDecimals);
      if (gross === undefined || gross <= 0n) return { row, field: 'taken' };
      const kept = fee.trim() === '' ? 0n : typedAmount(fee, foreignDecimals);
      if (kept === undefined || kept < 0n) return { row, field: 'fee' };
      const abroad = { ...base, currency: held, taken: wireAmount(gross, foreignDecimals) };
      if (kept === 0n) {
        out.push(abroad);
        continue;
      }
      if (feeAccount === '') return { row, field: 'feeAccount' };
      if (registered && tax === '') return { row, field: 'tax' };
      out.push({ ...abroad, fee: wireAmount(kept, foreignDecimals), feeAccount, ...taxed });
      continue;
    }
    if (registered && tax === '') return { row, field: 'tax' };
    out.push({ ...base, ...taxed });
  }
  return left === 0n ? out : { left: left! };
}
