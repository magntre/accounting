import { routes, type BooksClosePlan, type BooksCloses } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { BooksClosePlan, BooksCloses };

const badAnswer = () => new ApiError(502, 'bad_answer', '');

export async function closes(api: Api): Promise<BooksCloses> {
  const body = (await api.get(`/${routes.closes}`)) as Partial<BooksCloses> | undefined;
  if (!Array.isArray(body?.history) || body.closedThrough === undefined || body.offer === undefined) throw badAnswer();
  return body as BooksCloses;
}

export async function closePlan(api: Api, through: string): Promise<BooksClosePlan> {
  const body = (await api.post(`/${routes.closePlan}`, { through })) as Partial<BooksClosePlan> | undefined;
  if (typeof body?.pending !== 'number' || !Array.isArray(body.lines) || !Array.isArray(body.drafts) || !Array.isArray(body.unfiled)) throw badAnswer();
  return body as BooksClosePlan;
}

export async function closeThrough(api: Api, through: string, code: string): Promise<void> {
  await api.post(`/${routes.closes}`, { through, code });
}

export async function reopen(api: Api, through: string | null, code: string): Promise<void> {
  await api.post(`/${routes.closeReopen}`, { through, code });
}

export async function offeredDay(api: Api, permissions: readonly string[] = []): Promise<string | null> {
  if (!permissions.includes('books.close')) return null;
  try {
    return (await closes(api)).offer;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return null;
  }
}
