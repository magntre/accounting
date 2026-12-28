import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { WaitingTransfer } from './coding-api.ts';

export function movingText({ date, amount, from, to }: WaitingTransfer, decimals: number, thisYear: number): string {
  return `${formatDay(date, thisYear)}: ${formatFigure(amount.amount, decimals)} from ${from.name} to ${to.name}`;
}

export function todoText({ other, missing }: WaitingTransfer, thisYear: number): string {
  const { name } = other;
  switch (missing.kind) {
    case 'uncoded':
      return `The other side is in ${name} on ${formatDay(missing.date, thisYear)} and is not coded yet. Code it there as a transfer.`;
    case 'coded':
      return `A line of the same amount on ${formatDay(missing.date, thisYear)} in ${name} is coded to ${missing.coded.code} ${missing.coded.name}. If that was this transfer, code it again as one.`;
    case 'not_taken_in':
      return missing.upTo === undefined
        ? `Nothing is taken in for ${name} yet. Take in a bank file for it.`
        : `${name} is taken in up to ${formatDay(missing.upTo, thisYear)}. Take in a newer bank file for it.`;
    case 'not_found':
      return `${name} has no line of this amount near that date. If this was not a transfer, take the coding back and code the line again.`;
  }
}
