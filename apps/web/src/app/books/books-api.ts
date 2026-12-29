import { isAccountRole } from '../../../../../libs/api/src/account-roles.ts';
import { routes, type GstSource, type Account, type AccountAdded, type AccountChanged, type AccountOffer, type AccountUsed, type AccountRoleChosen, type AccountRoles, type Imported, type Opening, type OpeningEntry, type OpeningGstMoved, type StarterAdded, type StarterKind, type OpeningGstView, type OpeningItemList, type OpeningItemRemoved, type OpeningItems, type OpeningLine, type OpeningPlan } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';

export type { Account, Imported, OpeningEntry, OpeningGstMoved, OpeningGstView, OpeningItemList, OpeningItemRemoved, OpeningItems, OpeningLine, OpeningPlan };

export const largestFile = 256 * 1024;

export const badAnswer = () => new ApiError(502, 'bad_answer', '');

const isAccount = (value: Partial<Account>) => typeof value?.code === 'string' && typeof value.name === 'string' && typeof value.type === 'string';

export const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

export async function chart(api: Api): Promise<readonly Account[]> {
  const body = (await api.get(`/${routes.accounts}`)) as { accounts?: Account[] } | undefined;
  if (!Array.isArray(body?.accounts) || !body.accounts.every(isAccount)) throw badAnswer();
  return body.accounts;
}

export async function useAccount(api: Api, code: string, inUse: boolean, dryRun = false): Promise<AccountUsed> {
  const body = (await api.post(`/${routes.accountsUse}${dryRun ? '?dryRun=true' : ''}`, { code, inUse })) as Partial<AccountUsed> | undefined;
  if (typeof body?.changed !== 'boolean' || !Array.isArray(body.balances)) throw badAnswer();
  return body as AccountUsed;
}

export async function offerAccount(api: Api, name: string, type: string): Promise<AccountOffer> {
  const body = (await api.post(`/${routes.accountsOffer}`, { name, type })) as Partial<AccountOffer> | undefined;
  if (!Array.isArray(body?.lines) || typeof body.usual !== 'string') throw badAnswer();
  return body as AccountOffer;
}

export async function addAccount(api: Api, account: { code: string; name: string; type: string; reportLine: string | null }): Promise<AccountAdded> {
  const body = (await api.post(`/${routes.accountsAdd}`, account)) as Partial<AccountAdded> | undefined;
  if (!isAccount(body ?? {})) throw badAnswer();
  return body as AccountAdded;
}

export async function changeAccount(api: Api, account: { code: string; name: string; type: string }): Promise<AccountChanged> {
  const body = (await api.post(`/${routes.accountsChange}`, account)) as Partial<AccountChanged> | undefined;
  if (typeof body?.changed !== 'boolean') throw badAnswer();
  return body as AccountChanged;
}

export async function starterChart(api: Api, kind: StarterKind, dryRun: boolean): Promise<StarterAdded> {
  const body = (await api.post(`/${routes.accountsStarter}${dryRun ? '?dryRun=true' : ''}`, { kind })) as Partial<StarterAdded> | undefined;
  if (!Array.isArray(body?.accounts) || !body.accounts.every(isAccount)) throw badAnswer();
  return body as StarterAdded;
}

export async function importChart(api: Api, file: Blob, dryRun: boolean): Promise<Imported> {
  const body = (await api.postCsv(`/${routes.accountsImport}${dryRun ? '?dryRun=true' : ''}`, file)) as Partial<Imported> | undefined;
  if (!isCount(body?.added) || !isCount(body?.renamed) || !isCount(body?.unchanged)) throw badAnswer();
  return body as Imported;
}

export async function readFile(chosen: Blob, largest = largestFile): Promise<Blob> {
  if (chosen.size > largest) throw new ApiError(413, 'too_large', '');
  const bytes = await chosen.arrayBuffer().catch(() => {
    throw new ApiError(0, 'unreadable', '');
  });
  return new Blob([bytes]);
}

export function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export const isMoney = (value: OpeningLine['amount'] | undefined) => typeof value?.currency === 'string' && typeof value.amount === 'string' && /^-?\d+$/.test(value.amount);

const states: Record<OpeningEntry['state'], true> = { pending: true, booked: true, refused: true, conflicted: true };

const areLines = (lines: OpeningLine[] | undefined) => Array.isArray(lines) && lines.every((line) => typeof line?.code === 'string' && (line.side === 'debit' || line.side === 'credit') && isMoney(line.amount));

const isGst = (gst: Partial<Extract<OpeningGstView, { date: string }> & { needs: string }>) =>
  typeof gst.needs === 'string' ||
  ([gst.date, gst.unpaid, gst.tax?.code, gst.opening?.code].every((text) => typeof text === 'string') &&
    [gst.carried, gst.held, gst.difference, gst.tax?.balance, gst.opening?.balance].every(isMoney));

const isMoved = (moved: Partial<OpeningGstMoved>) => [moved.key, moved.date, moved.from, moved.to].every((text) => typeof text === 'string') && isMoney(moved.amount);

function answered(body: unknown): Opening {
  const { opening, sends, gst = null, moved, corrected = [] } = (body ?? {}) as Partial<Opening>;
  if (typeof sends !== 'boolean' || (gst && !isGst(gst)) || (moved && !isMoved(moved)) || !Array.isArray(corrected)) throw badAnswer();
  if (opening === null) return { opening, sends, gst, moved, corrected };
  if (typeof opening?.date !== 'string' || !Object.hasOwn(states, String(opening.state)) || !areLines(opening.lines)) throw badAnswer();
  return { opening, sends, gst, moved, corrected };
}

export async function settleOpeningGst(api: Api, difference: string, from: GstSource): Promise<void> {
  await api.post(`/${routes.openingGst}`, { difference, from });
}

export async function takeBackOpeningGst(api: Api, key: string): Promise<void> {
  await api.post(`/${routes.openingGstBack}`, { key });
}

export async function readOpening(api: Api): Promise<Opening> {
  return answered(await api.get(`/${routes.opening}`));
}

export async function checkOpening(api: Api, file: Blob, date: string): Promise<OpeningPlan> {
  const query = new URLSearchParams({ date, dryRun: 'true' });
  const body = (await api.postCsv(`/${routes.opening}?${query}`, file)) as Partial<OpeningPlan> | undefined;
  if (typeof body?.date !== 'string' || !areLines(body.lines) || !isMoney(body?.debits) || !isMoney(body?.credits) || !isMoney(body?.difference)) throw badAnswer();
  return body as OpeningPlan;
}

export async function bookOpening(api: Api, file: Blob, plan: OpeningPlan): Promise<Opening> {
  const query = new URLSearchParams({ date: plan.date, difference: plan.difference.amount });
  return answered(await api.postCsv(`/${routes.opening}?${query}`, file));
}

const isItemSide = (row: Partial<OpeningItems['sides'][number]> | undefined) =>
  (row?.side === 'receivable' || row?.side === 'payable') &&
  [row.file, row.opening, row.difference].every(isMoney) &&
  (!row.atHome || [row.atHome.file, row.atHome.opening, row.atHome.difference].every(isMoney));

export async function openingItems(api: Api, file: Blob, dryRun: boolean): Promise<OpeningItems> {
  const body = (await api.postCsv(`/${routes.openingItems}${dryRun ? '?dryRun=true' : ''}`, file)) as Partial<OpeningItems> | undefined;
  if (![body?.added, body?.known, body?.contacts].every(isCount) || !Array.isArray(body!.sides) || !body!.sides.every(isItemSide)) throw badAnswer();
  if (typeof body!.gstDiffers !== 'boolean' || typeof body!.gstToMove !== 'boolean') throw badAnswer();
  return body as OpeningItems;
}

export async function openingItemList(api: Api): Promise<OpeningItemList> {
  const body = (await api.get(`/${routes.openingItems}`)) as Partial<OpeningItemList> | undefined;
  const saved = (item: Partial<OpeningItemList['items'][number]> | undefined) =>
    [item?.id, item?.number, item?.party, item?.date].every((value) => typeof value === 'string') &&
    (item!.kind === 'invoice' || item!.kind === 'bill') &&
    isMoney(item!.gross) &&
    [null, 'paid', 'credited', 'sent'].includes(item!.kept!);
  if (!Array.isArray(body?.items) || !body.items.every(saved)) throw badAnswer();
  const beside = body.compared;
  if (beside && !(Array.isArray(beside.sides) && beside.sides.every(isItemSide) && typeof beside.gstDiffers === 'boolean' && typeof beside.gstToMove === 'boolean')) {
    throw badAnswer();
  }
  return body as OpeningItemList;
}

export async function removeOpeningItem(api: Api, id: string): Promise<OpeningItemRemoved | undefined> {
  const body = (await api.delete(`/${routes.openingItem.replace(':id', encodeURIComponent(id))}`)) as Partial<OpeningItemRemoved> | undefined;
  const line = (each: Partial<OpeningItemRemoved['lines'][number]> | undefined) =>
    typeof each?.account === 'string' && isMoney(each.gross) && isMoney(each.tax) && (each.worth === null || isMoney(each.worth));
  const whole =
    [body?.number, body?.party, body?.date].every((value) => typeof value === 'string') && Array.isArray(body!.lines) && !!body!.lines.length && body!.lines.every(line);
  return whole ? (body as OpeningItemRemoved) : undefined;
}

export type RoleChoice = AccountRoles['roles'][number];

export async function readRoles(api: Api): Promise<AccountRoles> {
  const body = (await api.get(`/${routes.accountRoles}`)) as Partial<AccountRoles> | undefined;
  const known = (each: Partial<RoleChoice> | undefined) => isAccountRole(String(each?.role)) && (each!.code === null || typeof each!.code === 'string');
  if (!Array.isArray(body?.roles) || !body.roles.every(known)) throw badAnswer();
  if (!Array.isArray(body.used) || !body.used.every((code) => typeof code === 'string')) throw badAnswer();
  return body as AccountRoles;
}

export async function saveRole(api: Api, role: string, code: string): Promise<void> {
  const body = (await api.post(`/${routes.accountRoles}`, { role, code })) as Partial<AccountRoleChosen> | undefined;
  if (typeof body?.changed !== 'boolean') throw badAnswer();
}
