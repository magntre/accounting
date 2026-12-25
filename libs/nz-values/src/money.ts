import { InvalidInput } from './invalid-input.ts';

export type Money = { readonly minor: bigint; readonly currency: 'NZD' };

const amount = /^(0|[1-9][0-9]{0,12})(?:\.([0-9]{1,2}))?$/;

export function nzd(minor: bigint): Money {
  return { minor, currency: 'NZD' };
}

export function parseNzd(text: string): Money {
  const match = amount.exec(text);
  if (!match) {
    throw new InvalidInput(
      'invalid-amount',
      'Not an amount: use digits with at most two decimals, such as 926.28, and no more than 9999999999999.99.',
    );
  }
  const [, dollars = '', cents = ''] = match;
  return nzd(BigInt(dollars) * 100n + BigInt(cents.padEnd(2, '0')));
}
