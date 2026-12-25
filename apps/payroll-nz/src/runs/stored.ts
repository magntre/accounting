export const written = (value: unknown): string =>
  JSON.stringify(value, (_, one: unknown) => (typeof one === 'bigint' ? { $bigint: one.toString() } : one));

export const readBack = <T>(text: string): T =>
  JSON.parse(text, (_, one: unknown) =>
    one && typeof one === 'object' && '$bigint' in one && typeof one.$bigint === 'string' ? BigInt(one.$bigint) : one,
  ) as T;
