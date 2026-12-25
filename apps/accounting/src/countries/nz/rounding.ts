export function share(amount: bigint, part: bigint, whole: bigint): bigint {
  const size = amount < 0n ? -amount : amount;
  const rounded = (2n * size * part + whole - 1n) / (2n * whole);
  return amount < 0n ? -rounded : rounded;
}
