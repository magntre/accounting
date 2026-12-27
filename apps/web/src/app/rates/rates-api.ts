import { routes, type Rates, type RatesImported, type RateView } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { Rates, RateView };

export type NewRate = Pick<RateView, 'currency' | 'date' | 'quote' | 'rate' | 'source'>;

export async function ratesPage(api: Api, currency: string, before: string | null): Promise<Rates> {
  const asked = new URLSearchParams({ currency, ...(before && { before }) });
  const body = (await api.get(`/${routes.rates}?${asked}`)) as Partial<Rates> | undefined;
  if (!Array.isArray(body?.rates)) throw badAnswer();
  return { rates: body.rates, next: body.next ?? null };
}

const quoted = (field: string) => `"${field.replaceAll('"', '""')}"`;

export async function addRate(api: Api, { date, currency, quote, rate, source }: NewRate, anyway: boolean): Promise<RatesImported> {
  const file = `date,currency,quote,rate,source\n${[date, currency, quote, rate, source].map(quoted).join()}\n`;
  const body = (await api.postCsv(`/${routes.ratesImport}${anyway ? '?confirm=true' : ''}`, new Blob([file]))) as Partial<RatesImported> | undefined;
  if (typeof body?.added !== 'number' || typeof body.corrected !== 'number') throw badAnswer();
  return body as RatesImported;
}
