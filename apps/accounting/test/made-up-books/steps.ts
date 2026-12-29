export const contacts = ['c1', 'c2', 'c3'];
export const firstDay = '2026-04-01';
export const lastDay = '2026-07-20';

export type Size = 'all' | 'part' | 'over';
export type Amount = { size: Size; hundredths: number };
export type Payment = { day: number; amount: Amount };

export const foreign = ['USD', 'EUR'] as const;
export type Foreign = (typeof foreign)[number];

export type Step =
  | { kind: 'invoice'; contact: number; day: number; nets: string[]; currency?: Foreign; paid?: Payment[]; refused?: true; old?: true }
  | { kind: 'release'; of: number; refused?: true }
  | { kind: 'leave'; of: number }
  | { kind: 'return'; of: number; refused?: true }
  | { kind: 'pay'; of: number; payments: Payment[]; refused?: true; old?: true }
  | { kind: 'repeat'; of: number }
  | { kind: 'late'; of: number; which: number }
  | { kind: 'bill'; contact: number; day: number; amounts: string[]; currency?: Foreign; refused?: true }
  | { kind: 'settle'; of: number; day: number; amount: Amount }
  | { kind: 'own'; of: number; day: number; amount: Amount; refused?: true }
  | { kind: 'refund'; of: number; day: number; amount: Amount; refused?: true }
  | { kind: 'takeback'; of: number }
  | { kind: 'typed'; contact: number; day: number; amount: string }
  | { kind: 'deposit'; of: number; day: number; amount: string }
  | { kind: 'use'; of: number; to: number; day: number; amount: Amount; refused?: true }
  | { kind: 'billcredit'; of: number; day: number; line: number; amount: Amount; refused?: true }
  | { kind: 'setoff'; of: number; to: number; day: number; amount: Amount; refused?: true }
  | { kind: 'close'; day: number }
  | { kind: 'file' }
  | { kind: 'payout'; currency: Foreign; amount: Amount; received: string; fee: number }
  | { kind: 'credit'; of: number; day: number; line: number; amount: Amount; refused?: true }
  | { kind: 'journal'; day: number; amount: string; refused?: true }
  | { kind: 'again'; of: number; dealt?: true; twice?: true; refused?: true }
  | { kind: 'money'; account: number; day: number; amount: string }
  | { kind: 'move'; from: number; day: number; gap: number; amount: string; half?: true }
  | { kind: 'undo'; of: number; again?: true };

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
    if (chosen < 20) {
      const nets = Array.from({ length: 1 + next(3) }, net);
      const [contact, day, abroad] = [next(contacts.length), next(1000), currency()];
      const paid = !next(abroad.currency ? 2 : 3) && { paid: payments() };
      const old = next(3) ? {} : { old: true as const };
      return { kind: 'invoice', contact, day, nets, ...abroad, ...paid, ...refused(abroad.currency ? 8 : 4), ...old };
    }
    if (chosen < 24) return { kind: 'release', of, ...refused() };
    if (chosen < 26) return { kind: 'leave', of };
    if (chosen < 28) return { kind: 'return', of, ...refused() };
    if (chosen < 36) {
      const amounts = Array.from({ length: 1 + next(3) }, net);
      return { kind: 'bill', contact: next(contacts.length), day: next(1000), amounts, ...currency(), ...refused(5) };
    }
    if (chosen < 42) return { kind: 'settle', of, day: next(1000), amount: amount() };
    if (chosen < 45) return { kind: 'billcredit', of, day: next(1000), line: next(1000), amount: amount(), ...refused(4) };
    if (chosen < 48) return { kind: 'own', of, day: next(1000), amount: amount(), ...refused(5) };
    if (chosen < 49) return { kind: 'takeback', of };
    if (chosen < 66) return { kind: 'pay', of, payments: payments(), ...refused(5), ...(next(3) ? {} : { old: true as const }) };
    if (chosen < 67) return { kind: 'repeat', of };
    if (chosen < 70) return { kind: 'setoff', of, to: next(1000), day: next(1000), amount: amount(), ...refused(5) };
    if (chosen < 73) return { kind: 'late', of, which: next(1000) };
    if (chosen < 76) return { kind: 'close', day: next(1000) };
    if (chosen < 79) return { kind: 'file' };
    if (chosen < 82) {
      const [taken, received, fee] = [amount(), String(1 + next(500_000)), next(3) ? 0 : 1 + next(20)];
      return { kind: 'payout', currency: foreign[next(foreign.length)]!, amount: taken, received, fee };
    }
    if (chosen < 85) return { kind: 'journal', day: next(1000), amount: net(), ...refused(2) };
    if (chosen < 92) {
      const how = next(5);
      return { kind: 'again', of, ...(how === 0 && { dealt: true as const }), ...(how === 1 && { twice: true as const }), ...refused(6) };
    }
    if (chosen < 96) return { kind: 'refund', of, day: next(1000), amount: amount(), ...refused(5) };
    return { kind: 'credit', of, day: next(1000), line: next(1000), amount: amount(), ...refused(3) };
  };
  return Array.from({ length: count }, step);
}

export function withHeldSteps(seed: number, steps: Step[]): Step[] {
  const next = numbers(seed ^ 0xd0e5);
  const heldStep = (): Step => {
    const chosen = next(6);
    if (chosen === 0) return { kind: 'typed', contact: next(contacts.length), day: next(1000), amount: String(100 + next(99_000)) };
    if (chosen < 3) return { kind: 'deposit', of: next(1000), day: next(1000), amount: String(1 + next(300_000)) };
    const amount = { size: (['all', 'part', 'part', 'over'] as const)[next(4)]!, hundredths: 1 + next(99) };
    return { kind: 'use', of: next(1000), to: next(1000), day: next(1000), amount, ...(next(5) ? {} : { refused: true as const }) };
  };
  return steps.flatMap((step) => (next(3) ? [step] : [step, heldStep()]));
}

export function withBankSteps(seed: number, steps: Step[]): Step[] {
  const next = numbers(seed ^ 0x5eed);
  const amount = () => String(1 + next(300_000));
  const bankStep = (): Step => {
    const chosen = next(10);
    if (chosen < 3) return { kind: 'money', account: next(2), day: next(1000), amount: `${next(2) ? '' : '-'}${amount()}` };
    if (chosen < 6) {
      return { kind: 'move', from: next(2), day: next(1000), gap: next(4), amount: amount(), ...(next(5) ? {} : { half: true as const }) };
    }
    return { kind: 'undo', of: next(1000), ...(next(2) ? {} : { again: true as const }) };
  };
  return steps.flatMap((step) => (next(4) ? [step] : [step, bankStep()]));
}
