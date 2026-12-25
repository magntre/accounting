import { routes, type BankUploadEntry, type BankUploadRemoved, type BankUploads } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { isDay } from './bank-api.ts';

export type { BankUploadEntry, BankUploads };

const badAnswer = () => new ApiError(502, 'bad_answer', '');

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isTime = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

const isEntry = (value: Partial<BankUploadEntry>) =>
  typeof value?.id === 'string' &&
  value.id !== '' &&
  (value.source === 'file' || value.source === 'feed') &&
  isTime(value.at) &&
  (value.removedAt === null || isTime(value.removedAt)) &&
  isCount(value.lines) &&
  isCount(value.excluded) &&
  isCount(value.coded) &&
  (value.from === null || isDay(value.from)) &&
  (value.to === null || isDay(value.to));

export async function bankUploads(api: Api, account: string, before?: string): Promise<BankUploads> {
  const path = routes.bankUploads.replace(':id', encodeURIComponent(account));
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  const body = (await api.get(`/${path}${query}`)) as Partial<BankUploads> | undefined;
  if (!Array.isArray(body?.uploads) || !body.uploads.every(isEntry) || !(body.next === null || typeof body.next === 'string')) throw badAnswer();
  return { uploads: body.uploads, next: body.next };
}

export async function removeUpload(api: Api, upload: string): Promise<number> {
  const body = (await api.post(`/${routes.bankUploadRemove.replace(':upload', encodeURIComponent(upload))}`, {})) as Partial<BankUploadRemoved> | undefined;
  const removed = body?.removed;
  if (!isCount(removed)) throw badAnswer();
  return removed;
}
