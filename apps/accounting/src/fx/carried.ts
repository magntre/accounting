import { halfDown } from './rate.ts';

export type Held = { foreign: bigint; home: bigint };
export type Movement = { after: Held; foreign: bigint; home: bigint; remainder: bigint };

const moved = (held: Held, foreign: bigint, value: bigint): Movement => {
  const total = { foreign: held.foreign + foreign, home: held.home + value };
  const repaid = held.foreign <= 0n && total.foreign >= 0n;
  const home = repaid ? halfDown(value * total.foreign, foreign) : total.home;
  return { after: { foreign: total.foreign, home }, foreign, home: home - held.home, remainder: total.home - home };
};

function checked(amount: bigint, value = 0n): void {
  if (amount <= 0n || value < 0n) throw new RangeError('money moves as an amount above zero with a value of zero or more');
}

export const share = (home: bigint, amount: bigint, foreign: bigint) =>
  home < 0n ? -halfDown(-home * amount, foreign) : halfDown(home * amount, foreign);

export function moneyIn(held: Held, amount: bigint, value: bigint): Movement {
  checked(amount, value);
  return moved(held, amount, value);
}

export function putInto(balances: Held[], amount: bigint, value: bigint): bigint | 'unvalued' {
  return value < 0n ? 'unvalued' : moneyIn(balances[balances.length - 1]!, amount, value).home;
}

export function moneyOut(held: Held, amount: bigint, valueExcess?: (excess: bigint) => bigint): Movement | 'overdrawn' {
  checked(amount);
  if (amount < held.foreign) return moved(held, -amount, -share(held.home, amount, held.foreign));
  if (amount === held.foreign) return moved(held, -amount, -held.home);
  if (!valueExcess) return 'overdrawn';
  const [covered, coveredValue] = held.foreign > 0n ? [held.foreign, held.home] : [0n, 0n];
  return moved(held, -amount, -(coveredValue + valueExcess(amount - covered)));
}

export function paidIn(balances: Held[], amount: bigint, value: bigint): Movement {
  checked(amount, value);
  const [dated, now] = [balances[0]!, balances[balances.length - 1]!];
  if (now.foreign >= 0n) return moved(now, amount, value);
  const settled = amount < -now.foreign ? amount : -now.foreign;
  const average = ({ foreign, home }: Held) => share(home, settled, -foreign);
  const late = -dated.foreign >= settled ? average(dated) : undefined;
  const fits = late !== undefined && late < 0n && late > now.home;
  const released = settled === -now.foreign ? now.home : fits ? late : average(now);
  const over = value - share(value, settled, amount);
  const after = { foreign: now.foreign + amount, home: now.home - released + over };
  return { after, foreign: amount, home: after.home - now.home, remainder: now.home + value - after.home };
}

export function balancesFrom(days: (Held & { day: string })[], date: string): Held[] {
  let running: Held = { foreign: 0n, home: 0n };
  let byDate = running;
  const later: Held[] = [];
  for (const { day, foreign, home } of days) {
    running = { foreign: running.foreign + foreign, home: running.home + home };
    if (day <= date) byDate = running;
    else later.push(running);
  }
  return [byDate, ...later];
}

export function released(balances: Held[], amount: bigint): bigint | 'overdrawn' {
  if (balances.some(({ foreign }) => amount > foreign)) return 'overdrawn';
  const now = balances[balances.length - 1];
  if (amount === now.foreign) return now.home;
  const dated = moneyOut(balances[0], amount);
  if (dated === 'overdrawn') return 'overdrawn';
  if (-dated.home < now.home) return -dated.home;
  const latest = moneyOut(now, amount);
  return latest === 'overdrawn' ? 'overdrawn' : -latest.home;
}

export type Covered = { value: bigint; short: bigint; now: Held };

export function drawnFrom({ value, now }: Covered, amount: bigint, excess: bigint): { value: bigint; below: boolean } {
  const whole = value + excess;
  const all = amount < now.foreign && whole >= now.home;
  return { value: all ? share(now.home, amount, now.foreign) : whole, below: amount > now.foreign };
}

export function coveredBy(balances: Held[], amount: bigint): Covered {
  const now = balances[balances.length - 1]!;
  if (now.foreign > 0n && amount >= now.foreign) return { value: now.home, short: amount - now.foreign, now };
  const least = balances.reduce((lowest, { foreign }) => (foreign < lowest ? foreign : lowest), amount);
  const covered = least > 0n ? least : 0n;
  const value = covered ? released(balances, covered) : 0n;
  if (value === 'overdrawn') throw new RangeError('a covered amount is held on every day');
  return { value, short: amount - covered, now };
}

export function reversible(balances: Held[], undone: Held): boolean {
  return balances.every((held) => {
    const foreign = held.foreign - undone.foreign;
    const home = held.home - undone.home;
    return foreign > 0n ? home > 0n : foreign === 0n && home === 0n;
  });
}
