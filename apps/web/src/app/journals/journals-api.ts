import { routes, type JournalChoices, type JournalDetail, type JournalList, type JournalPlan, type JournalRequest, type JournalSaved, type JournalUndoPlan, type Moved } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';

import { onDay } from '../moved-words.ts';

export type { JournalChoices, JournalDetail, JournalPlan, JournalRequest, Moved };
export type Journal = JournalDetail['journal'];

const at = (route: string, id: string) => `/${route.replace(':id', encodeURIComponent(id))}`;

const isJournal = (value: Partial<Journal> | undefined): value is Journal => typeof value?.id === 'string' && typeof value.date === 'string' && Array.isArray(value.lines);

export async function journals(api: Api, before: string | null): Promise<JournalList> {
  const body = (await api.get(`/${routes.journals}${before ? `?before=${encodeURIComponent(before)}` : ''}`)) as Partial<JournalList> | undefined;
  if (!Array.isArray(body?.journals) || !body.journals.every(isJournal) || (body.next !== null && typeof body.next !== 'string')) throw badAnswer();
  return body as JournalList;
}

export async function journal(api: Api, id: string): Promise<JournalDetail> {
  const body = (await api.get(at(routes.journal, id))) as Partial<JournalDetail> | undefined;
  if (!isJournal(body?.journal) || !Array.isArray(body?.written)) throw badAnswer();
  return body as JournalDetail;
}

export async function choices(api: Api, date: string): Promise<JournalChoices> {
  const body = (await api.get(`/${routes.journalChoices}${date ? `?date=${encodeURIComponent(date)}` : ''}`)) as Partial<JournalChoices> | undefined;
  if (typeof body?.registered !== 'boolean' || !Array.isArray(body.accounts) || !Array.isArray(body.taxCodes)) throw badAnswer();
  return body as JournalChoices;
}

const asking = (query: Record<string, string | undefined>) => {
  const given = Object.entries(query).flatMap(([name, value]) => (value ? [`${name}=${encodeURIComponent(value)}`] : []));
  return given.length ? `?${given.join('&')}` : '';
};

export async function checkJournal(api: Api, request: JournalRequest, replaces?: string): Promise<JournalPlan> {
  const body = (await api.post(`/${routes.journals}${asking({ dryRun: 'true', replaces })}`, request)) as Partial<JournalPlan> | undefined;
  if (!Array.isArray(body?.tax)) throw badAnswer();
  return body as JournalPlan;
}

async function saved(body: unknown): Promise<Journal> {
  const { journal } = (body ?? {}) as Partial<JournalSaved>;
  if (!isJournal(journal)) throw badAnswer();
  return journal;
}

export async function writeJournal(api: Api, request: JournalRequest, bookOn?: string, replaces?: string): Promise<Journal> {
  return saved(await api.post(`/${routes.journals}${asking({ bookOn, replaces })}`, request));
}

export async function checkUndo(api: Api, id: string): Promise<Moved | undefined> {
  const body = (await api.post(`${at(routes.journalUndo, id)}?dryRun=true`, {})) as JournalUndoPlan | undefined;
  if (!body || (body.moved && typeof body.moved.bookedOn !== 'string')) throw badAnswer();
  return body.moved;
}

export async function undoJournal(api: Api, id: string, bookOn?: string): Promise<Journal> {
  return saved(await api.post(`${at(routes.journalUndo, id)}${onDay(bookOn)}`, {}));
}
