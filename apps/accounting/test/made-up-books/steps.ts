export const contacts = ['c1', 'c2', 'c3'];
export const firstDay = '2026-04-01';
export const lastDay = '2026-07-20';

export type Size = 'all' | 'part' | 'over';
export type Amount = { size: Size; hundredths: number };
export type Payment = { day: number; amount: Amount };

export const foreign = ['USD', 'EUR'] as const;
export type Foreign = (typeof foreign)[number];

export type Step =
  | { kind: 'invoice'; contact: number; day: number; nets: string[]; currency?: Foreign; paid?: Payment[]; refused?: true }
  | { kind: 'release'; of: number; refused?: true }
  | { kind: 'pay'; of: number; payments: Payment[] }
  | { kind: 'repeat'; of: number }
  | { kind: 'late'; of: number; which: number }
  | { kind: 'payout'; currency: Foreign; amount: Amount; received: string; fee: number }
  | { kind: 'credit'; of: number; day: number; line: number; amount: Amount };

function numbers(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

export function madeUp(seed: number, count: number): Step[] {
  const next = numbers(seed);
  const amount = (): Amount => ({ size: (['all', 'part', 'part', 'over'] as const)[next(next(3) ? 3 : 4)]!, hundredths: 1 + next(99) });
  const payment = (): Payment => ({ day: next(1000), amount: amount() });
  const payments = () => Array.from({ length: next(5) ? 1 : 2 + next(2) }, payment);
  const net = () => String(next(4) ? 100 + next(500_000) : 4 + next(100));
  const refused = (oneIn = 4) => (next(oneIn) ? {} : { refused: true as const });
  const currency = () => (next(3) ? {} : { currency: foreign[next(foreign.length)]! });
  const step = (): Step => {
    const of = next(1000);
    const chosen = next(100);
    if (chosen < 24) {
      const nets = Array.from({ length: 1 + next(3) }, net);
      const [contact, day, abroad] = [next(contacts.length), next(1000), currency()];
      const paid = !next(abroad.currency ? 2 : 3) && { paid: payments() };
      return { kind: 'invoice', contact, day, nets, ...abroad, ...paid, ...refused(abroad.currency ? 8 : 4) };
    }
    if (chosen < 32) return { kind: 'release', of, ...refused() };
    if (chosen < 60) return { kind: 'pay', of, payments: payments() };
    if (chosen < 66) return { kind: 'repeat', of };
    if (chosen < 71) return { kind: 'late', of, which: next(1000) };
    if (chosen < 83) {
      const [taken, received, fee] = [amount(), String(1 + next(500_000)), next(3) ? 0 : 1 + next(20)];
      return { kind: 'payout', currency: foreign[next(foreign.length)]!, amount: taken, received, fee };
    }
    return { kind: 'credit', of, day: next(1000), line: next(1000), amount: amount() };
  };
  return Array.from({ length: count }, step);
}
