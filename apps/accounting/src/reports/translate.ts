import type { Converted } from '../../../../libs/api/src/routes.ts';
import { toHome, type Rate } from '../fx/rate.ts';
import { decimalsOf } from '../money.ts';
import type { Net, PlacedAccount } from './profit-and-loss.ts';

export type Translated = { at: Net; difference: bigint; converted: Omit<Converted, 'yearEarlier'>[] };

export type Rates = ReadonlyMap<string, Rate>;

const onTheSheet = new Set(['asset', 'liability', 'equity']);

export function foreignHeld(chart: PlacedAccount[], currency: string, net: Net) {
  const byAccount = new Map(chart.map((account) => [account.ledgerAccount, account]));
  return [...net].flatMap(([key, amount]) => {
    const [ledgerAccount, held] = key.split(' ');
    const account = byAccount.get(ledgerAccount);
    if (!account || held === currency || !amount || account.role === 'fx_clearing') return [];
    return [{ key, account, currency: held, amount }];
  });
}

export function translate(chart: PlacedAccount[], currency: string, net: Net, rates: Rates): Translated | undefined {
  const at = new Map(net);
  const converted: Translated['converted'] = [];
  let difference = 0n;
  for (const { key, account, currency: held, amount } of foreignHeld(chart, currency, net)) {
    const rate = rates.get(held);
    const value = rate && toHome({ minor: amount, currency: held }, rate, currency);
    if (!value || !onTheSheet.has(account.type)) return undefined;
    const home = `${account.ledgerAccount} ${currency}`;
    at.set(home, (at.get(home) ?? 0n) + value.minor);
    at.delete(key);
    difference += value.minor;
    const side = (minor: bigint, of: string) => ({ amount: String(minor < 0n ? -minor : minor), currency: of });
    converted.push({
      code: account.code,
      name: account.name,
      currency: held,
      decimals: decimalsOf(held) ?? null,
      debit: amount > 0n ? side(amount, held) : null,
      credit: amount < 0n ? side(amount, held) : null,
      value: side(value.minor, currency),
      rate: rate.quoted,
      quote: rate.quote,
      rateDate: rate.date,
    });
  }
  const clearing = chart.filter(({ role, ledgerAccount }) => role === 'fx_clearing' && ledgerAccount);
  for (const { ledgerAccount } of clearing) {
    difference -= at.get(`${ledgerAccount} ${currency}`) ?? 0n;
    for (const key of at.keys()) if (key.startsWith(`${ledgerAccount} `)) at.delete(key);
  }
  converted.sort((left, right) => left.code.localeCompare(right.code) || left.currency.localeCompare(right.currency));
  return { at, difference, converted };
}
