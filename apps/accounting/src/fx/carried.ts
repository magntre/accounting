import { halfDown } from './rate.ts';

export type Held = { foreign: bigint; home: bigint };
export type Movement = { after: Held; foreign: bigint; home: bigint; remainder: bigint };

const moved = (held: Held, foreign: bigint, value: bigint): Movement => {
  const total = { foreign: held.foreign + foreign, home: held.home + value };
  const repaid = held.foreign < 0n && total.foreign >= 0n;
  const home = repaid ? halfDown(value * total.foreign, foreign) : total.home;
  return { after: { foreign: total.foreign, home }, foreign, home: home - held.home, remainder: total.home - home };
};

function checked(amount: bigint, value = 0n): void {
  if (amount <= 0n || value < 0n) throw new RangeError('money moves as an amount above zero with a value of zero or more');
}

const share = (home: bigint, amount: bigint, foreign: bigint) =>
  home < 0n ? -halfDown(-home * amount, foreign) : halfDown(home * amount, foreign);

export function moneyIn(held: Held, amount: bigint, value: bigint): Movement {
  checked(amount, value);
  return moved(held, amount, value);
}

export function moneyOut(held: Held, amount: bigint, valueExcess?: (excess: bigint) => bigint): Movement | 'overdrawn' {
  checked(amount);
  if (amount < held.foreign) return moved(held, -amount, -share(held.home, amount, held.foreign));
  if (amount === held.foreign) return moved(held, -amount, -held.home);
  if (!valueExcess) return 'overdrawn';
  const [covered, coveredValue] = held.foreign > 0n ? [held.foreign, held.home] : [0n, 0n];
  return moved(held, -amount, -(coveredValue + valueExcess(amount - covered)));
}
