import { routes, type InvoiceSettings } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { InvoiceSettings };

const path = `/${routes.salesInvoiceSettings}`;

function settings(answer: unknown): InvoiceSettings {
  const body = answer as Partial<InvoiceSettings> | undefined;
  const texts = [body?.email, body?.phone, body?.website, body?.prefix];
  if (!Array.isArray(body?.addressLines) || !texts.every((each) => typeof each === 'string') || typeof body.dueDays !== 'number') {
    throw new ApiError(502, 'bad_answer', '');
  }
  return body as InvoiceSettings;
}

export const readInvoiceSettings = async (api: Api): Promise<InvoiceSettings> => settings(await api.get(path));

export const saveInvoiceSettings = async (api: Api, given: InvoiceSettings): Promise<InvoiceSettings> => settings(await api.post(path, given));
