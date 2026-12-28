import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { foreignDecimals } from './parts-draft.ts';
import type { ConversionPlan, ConversionSides } from './coding-api.ts';

const scale = 10_000n;

type Money = ConversionPlan['sold'];

const figure = ({ amount, currency }: Money) => `${formatFigure(amount.replace('-', ''), foreignDecimals)} ${currency}`;

function per(one: bigint, other: bigint): string {
  const scaled = (other * scale + one / 2n) / one;
  const fraction = String(scaled % scale).padStart(4, '0').replace(/0{1,2}$/, '');
  return `${scaled / scale}.${fraction}`;
}

export function madeRate({ sold, bought, home }: Pick<ConversionPlan, 'sold' | 'bought' | 'home'>): string {
  const [one, other] = bought.currency === home ? [sold, bought] : sold.currency === home ? [bought, sold] : [sold, bought];
  return `The two lines make 1 ${one.currency} = ${per(BigInt(one.amount), BigInt(other.amount))} ${other.currency}.`;
}

export function movedText({ sold, bought }: Pick<ConversionPlan, 'sold' | 'bought'>, out: boolean, other: string): string {
  const [from, to] = out ? ['this account', other] : [other, 'this account'];
  return `${figure(sold)} left ${from} and ${figure(bought)} arrived in ${to}.`;
}

export function sideText({ date, amount, text, apart }: ConversionSides['sides'][number], thisYear: number): string {
  const away = apart ? `, ${apart} days away` : '';
  return `${formatDay(date, thisYear)}${away}: ${figure(amount)}${text && `, ${text}`}`;
}

export function apartText(days: number): string {
  return `These two lines are ${days} days apart. Book it only if it is the same money.`;
}

export function convertedText({ name, date, amount }: { name: string; date: string; amount: Money }, thisYear: number): string {
  return `One booking for this line and the line of ${formatDay(date, thisYear)} in ${name}, ${figure(amount)}. Taking it back frees both.`;
}
