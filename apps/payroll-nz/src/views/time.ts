const day = 86_400n;

export function decimalOf(hundredths: bigint): string {
  const fraction = String(hundredths % 100n).padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${hundredths / 100n}.${fraction}` : `${hundredths / 100n}`;
}

const clock = (minutes: bigint) => `${minutes / 60n}:${String(minutes % 60n).padStart(2, '0')}`;

export function showTime(seconds: bigint): string {
  return seconds % 60n === 0n && seconds % 180n !== 0n ? clock(seconds / 60n) : decimalOf(seconds / 36n);
}

export type ReadTime = { readonly seconds: bigint } | { readonly near: readonly [string, string] } | undefined;

export function readTime(typed: string): ReadTime {
  const text = typed.trim();
  const timed = /^(\d{1,2}):([0-5]\d)$/.exec(text);
  if (timed) {
    const seconds = BigInt(timed[1]!) * 3600n + BigInt(timed[2]!) * 60n;
    return seconds <= day ? { seconds } : undefined;
  }
  const found = /^(\d{0,2})(?:\.(\d{0,2}))?$/.exec(text);
  if (!found || text === '.') return undefined;
  const hundredths = BigInt(found[1] || '0') * 100n + BigInt((found[2] ?? '').padEnd(2, '0'));
  if (hundredths * 36n > day) return undefined;
  if (hundredths % 5n === 0n) return { seconds: hundredths * 36n };
  const before = (hundredths * 3n) / 5n;
  return { near: [clock(before), clock(before + 1n)] };
}
