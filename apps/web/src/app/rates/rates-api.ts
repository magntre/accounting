import { routes, type Rates, type RatesImported, type RateView } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

export type { Rates, RatesImported, RateView };

export type NewRate = Pick<RateView, 'currency' | 'date' | 'quote' | 'rate' | 'source'>;

export async function ratesPage(api: Api, currency: string, before: string | null): Promise<Rates> {
  const asked = new URLSearchParams({ currency, ...(before && { before }) });
  const body = (await api.get(`/${routes.rates}?${asked}`)) as Partial<Rates> | undefined;
  if (!Array.isArray(body?.rates)) throw badAnswer();
  return { rates: body.rates, next: body.next ?? null };
}

export const rateHeader = 'date,currency,quote,rate,source';

const quoted = (field: string) => `"${field.replaceAll('"', '""')}"`;

type Written = Pick<NewRate, 'currency' | 'date' | 'rate' | 'source'> & { readonly quote: string };

export const ourFile = (rates: readonly Written[]): Blob =>
  new Blob([[rateHeader, ...rates.map(({ date, currency, quote, rate, source }) => [date, currency, quote, rate, source].map(quoted).join())].join('\n') + '\n']);

export async function loadRates(api: Api, file: Blob, { dryRun, confirmed }: { dryRun: boolean; confirmed: boolean }): Promise<RatesImported> {
  const asked = new URLSearchParams({ ...(dryRun && { dryRun: 'true' }), ...(confirmed && { confirm: 'true' }) }).toString();
  const body = (await api.postCsv(`/${routes.ratesImport}${asked && `?${asked}`}`, file)) as Partial<RatesImported> | undefined;
  if (typeof body?.added !== 'number' || typeof body.corrected !== 'number' || typeof body.unchanged !== 'number' || !Array.isArray(body.replaces)) {
    throw badAnswer();
  }
  return { added: body.added, corrected: body.corrected, replaces: body.replaces, unchanged: body.unchanged };
}

export function addRate(api: Api, rate: NewRate, anyway: boolean): Promise<RatesImported> {
  return loadRates(api, ourFile([rate]), { dryRun: false, confirmed: anyway });
}
