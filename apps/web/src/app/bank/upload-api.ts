import { routes, type BankUpload, type UploadedLine } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { isCount } from '../books/books-api.ts';
import { isDay, type BankAccount } from './bank-api.ts';

export type { BankUpload, UploadedLine };

const verdicts: Record<UploadedLine['verdict'], true> = { new: true, known: true, possible: true, stored: true };

const isUploaded = (line: Partial<UploadedLine>, currency: string) =>
  isCount(line?.row) && isDay(line.date) && typeof line.amount?.amount === 'string' && /^-?\d{1,30}$/.test(line.amount.amount) && line.amount.currency === currency && typeof line.description === 'string' && Object.hasOwn(verdicts, line.verdict ?? '') && typeof line.chosen === 'boolean';

export async function bankUpload(api: Api, account: BankAccount, file: Blob, add: readonly number[], dryRun: boolean): Promise<BankUpload> {
  const asked = new URLSearchParams({ ...(dryRun && { dryRun: 'true' }), ...(add.length && { add: add.join(',') }) });
  const query = asked.size ? `?${asked}` : '';
  const body = (await api.postCsv(`/${routes.bankUploads.replace(':id', encodeURIComponent(account.id))}${query}`, file)) as Partial<BankUpload> | undefined;
  if (!Array.isArray(body?.lines) || !body.lines.every((line) => isUploaded(line, account.currency)) || !isCount(body.zero) || !isCount(body.early) || (body.upload !== null && typeof body.upload !== 'string')) throw new ApiError(502, 'bad_answer', '');
  return body as BankUpload;
}
