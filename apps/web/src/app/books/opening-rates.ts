import { effect, inject, signal, type Signal } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { ratesPage, type RateView } from '../rates/rates-api.ts';
import { API } from '../services.ts';
import { farFrom, impliedRate, knownRate, rateWords, type Money } from './opening-file.ts';

export type Rates = ReadonlyMap<string, RateView>;
export type RateSaid = { readonly rate: string; readonly far: string; readonly unchecked: boolean };

export function ratesAt(date: () => string, currencies: () => readonly string[]): Signal<Rates> {
  const api = inject(API);
  const rates = signal<Rates>(new Map());
  effect((cleanup) => {
    const day = date();
    const wanted = currencies();
    let stale = false;
    cleanup(() => (stale = true));
    rates.set(new Map());
    if (!day) return;
    const after = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
    void Promise.all(wanted.map((currency) => ratesPage(api, currency, after))).then(
      (pages) => {
        if (!stale) rates.set(new Map(pages.flatMap(({ rates: [latest] }) => (latest ? [[latest.currency, latest] as const] : []))));
      },
      () => undefined,
    );
  });
  return rates;
}

export function rateSaid(home: bigint, amount: bigint, currency: string, rates: Rates, money: Money, from = ''): RateSaid {
  const rate = impliedRate(home, amount, money);
  const known = rates.get(currency);
  const said = `1 ${currency} = ${rateWords(rate)} ${money.currency}${from && `, from ${formatFigure(String(home), money.decimals)} ${money.currency} ${from}`}.`;
  if (!known || !farFrom(rate, knownRate(known))) return { rate: said, far: '', unchecked: !known };
  return { rate: said, unchecked: false, far: `That is more than 10% from ${rateWords(knownRate(known))}, the rate of ${formatDay(known.date, 0)} in Exchange rates. Check the two amounts.` };
}
