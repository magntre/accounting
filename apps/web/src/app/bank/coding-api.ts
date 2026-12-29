import { routes, type CodingChoices, type CodingPlan, type CodingSaved, type CodingState, type CodingSupplyInfoRequest, type CodingSupplyInfoWithdrawRequest, type CodingUndone, type ConversionPlan, type ConversionSaved, type ConversionSides, type LineCoding, type Moved, type WaitingProposal, type WaitingProposals, type WaitingTransfer, type WaitingTransfers } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { isMoved, onDay } from '../moved-words.ts';

export type { CodingChoices, CodingPlan, ConversionPlan, ConversionSides, Moved, WaitingProposal, WaitingTransfer };
export type Coding = NonNullable<LineCoding['coding']>;

const badAnswer = () => new ApiError(502, 'bad_answer', '');

const texts = (value: object | undefined, keys: readonly string[]) =>
  keys.every((key) => typeof (value as Record<string, unknown> | undefined)?.[key] === 'string');

const isMoney = (value: { amount?: unknown; currency?: unknown } | undefined) =>
  typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && typeof value.currency === 'string';

const isMoneyIfSaid = (value: Parameters<typeof isMoney>[0]) => value === undefined || isMoney(value);

const all = <T>(list: readonly T[] | undefined, is: (each: T) => boolean) => Array.isArray(list) && list.every(is);

export const linePath = (route: string, line: string) => `/${route.replace(':line', encodeURIComponent(line))}`;

const textOrNull = (value: unknown) => value === null || typeof value === 'string';

const contactOrNull = (value: { name?: unknown } | null | undefined) => value === null || typeof value?.name === 'string';

export type Annotation = { readonly contact?: { readonly name: string }; readonly note?: string };

const isDocument = (document: CodingChoices['documents'][number]) => texts(document, ['id', 'kind', 'number', 'party']) && isMoney(document.outstanding);

const isBilled = (invoice: NonNullable<CodingChoices['billed']>[number]) =>
  texts(invoice, ['id', 'number', 'party']) && isMoney(invoice.total) && (invoice.account === undefined || typeof invoice.account === 'string') && (invoice.usedBefore === undefined || invoice.usedBefore === true) && (invoice.refundedFrom === undefined || typeof invoice.refundedFrom === 'string');

type Suggestions = NonNullable<CodingChoices['transfers']>;

const isSuggestions = ({ accounts, waiting, coded }: Suggestions) =>
  all(accounts, (each) => texts(each, ['code', 'name', 'currency'])) &&
  all(waiting, (each) => texts(each, ['line', 'account', 'date'])) &&
  all(coded, (each) => texts(each, ['line', 'account', 'date']) && texts(each.coded, ['code', 'name']));

const isEarlier = ({ refused, parts, payee, note }: NonNullable<CodingChoices['earlier']>) =>
  textOrNull(payee) &&
  textOrNull(note) &&
  (refused === undefined || (texts(refused, ['at']) && textOrNull(refused.refusal))) &&
  (parts === undefined || all(parts, (part) => texts(part, ['amount', ...('document' in part ? ['document', 'kind', 'number'] : ['transfer' in part ? 'transfer' : 'account', 'name'])])));

export async function codingChoices(api: Api, line: string): Promise<CodingChoices> {
  const body = (await api.get(linePath(routes.codingChoices, line))) as CodingChoices | undefined;
  const whole =
    typeof body?.registered === 'boolean' &&
    all(body.taxCodes, (code) => texts(code, ['code', 'label']) && typeof code.supplyInfo === 'boolean' && all(code.reasons, (reason) => texts(reason, ['code', 'label']))) &&
    all(body.accounts, (account) => texts(account, ['code', 'name']) && (account.last === undefined || texts(account.last, ['tax', 'date', 'text'])) && (account.usual === undefined || texts(account.usual, ['tax', 'of'])) && (account.holds === undefined || (Array.isArray(account.holds) && account.holds.every((each) => typeof each === 'string')))) &&
    [body.again, body.alike].every((earlier) => earlier === undefined || texts(earlier, ['account', 'date', 'text'])) &&
    (body.split === undefined || (texts(body.split, ['date', 'text']) && all(body.split.parts, (part) => texts(part, ['account', 'amount'])))) &&
    all(body.documents, isDocument) &&
    (body.foreignDocuments === undefined || all(body.foreignDocuments, isDocument)) &&
    (body.billed === undefined || all(body.billed, isBilled)) &&
    (body.transfers === undefined || isSuggestions(body.transfers)) &&
    (body.earlier === undefined || isEarlier(body.earlier));
  if (!whole) throw badAnswer();
  return body;
}

export async function codingPlan(api: Api, line: string, parts: readonly object[], about: Annotation): Promise<CodingPlan> {
  const body = (await api.post(linePath(routes.codingPlan, line), { parts, ...about })) as CodingPlan | undefined;
  if (!isPlan(body)) throw badAnswer();
  return body!;
}

function isPlan(body: CodingPlan | undefined): boolean {
  return (
    texts(body, ['plan', 'date']) &&
    isMoney(body!.amount) &&
    all(body!.entry, (each) => texts(each, ['code', 'name']) && (each.side === 'debit' || each.side === 'credit') && isMoney(each.amount)) &&
    all(body!.tax, (each) => texts(each, ['code']) && isMoney(each.net) && isMoney(each.tax) && isMoney(each.gross)) &&
    all(body!.paid, (each) => texts(each, ['kind', 'number']) && isMoney(each.amount) && isMoney(each.tax) && isMoneyIfSaid(each.exchange)) &&
    isMoneyIfSaid(body!.exchange) &&
    (body!.transfer === undefined || (texts(body!.transfer, ['code', 'name']) && ['string', 'undefined'].includes(typeof body!.transfer.otherSide))) &&
    all(body!.warnings, (each) => typeof each === 'string') &&
    all(body!.hints, (each) => typeof each === 'string') &&
    isMoved(body!.moved) &&
    contactOrNull(body!.contact) &&
    textOrNull(body!.note) &&
    (body!.rate === null || texts(body!.rate, ['quoted', 'quote', 'date', 'source']))
  );
}

export async function conversionSides(api: Api, line: string, account: string): Promise<ConversionSides> {
  const body = (await api.get(`${linePath(routes.conversionSides, line)}?account=${encodeURIComponent(account)}`)) as Partial<ConversionSides> | undefined;
  if (!all(body?.sides, (side) => texts(side, ['line', 'date', 'text']) && isMoney(side.amount)) || typeof body!.more !== 'boolean') throw badAnswer();
  return body as ConversionSides;
}

function isConversion(body: ConversionPlan | undefined): boolean {
  return (
    texts(body, ['plan', 'date', 'home']) &&
    isMoney(body!.sold) &&
    isMoney(body!.bought) &&
    all(body!.entry, (each) => texts(each, ['code', 'name']) && (each.side === 'debit' || each.side === 'credit') && isMoney(each.amount)) &&
    (body!.rate === null || texts(body!.rate, ['quoted', 'quote', 'date', 'source'])) &&
    isMoved(body!.moved)
  );
}

const isProposedConversion = ({ other, plan }: NonNullable<WaitingProposal['conversion']>) =>
  texts(other, ['id', 'account', 'date', 'description']) && isMoney(other.amount) && (plan === null || isConversion(plan));

export async function conversionPlan(api: Api, line: string, other: string): Promise<ConversionPlan> {
  const body = (await api.post(linePath(routes.conversionPlan, line), { other })) as ConversionPlan | undefined;
  if (!isConversion(body)) throw badAnswer();
  return body!;
}

export async function saveConversion(api: Api, line: string, other: string, plan: string, bookOn?: string): Promise<'pending' | 'booked'> {
  const body = (await api.post(`${linePath(routes.conversion, line)}${onDay(bookOn)}`, { other, plan })) as Partial<ConversionSaved> | undefined;
  const state = body?.coding?.state;
  if (state !== 'pending' && state !== 'booked') throw badAnswer();
  return state;
}

export async function saveCoding(api: Api, line: string, parts: readonly object[], about: Annotation, plan: string, bookOn?: string): Promise<'pending' | 'booked'> {
  const body = (await api.post(`${linePath(routes.coding, line)}${onDay(bookOn)}`, { parts, ...about, plan })) as Partial<CodingSaved> | undefined;
  const state = body?.coding?.state;
  if (state !== 'pending' && state !== 'booked') throw badAnswer();
  return state;
}

const states: readonly unknown[] = ['pending', 'booked', 'refused', 'conflicted'] satisfies CodingState[];

const settled = (value: { state?: unknown; refusal?: unknown }) => states.includes(value.state) && (value.refusal === null || typeof value.refusal === 'string');

export async function lineCoding(api: Api, line: string): Promise<Coding | null> {
  const coding = ((await api.get(linePath(routes.coding, line))) as Partial<LineCoding> | undefined)?.coding;
  if (coding === null) return null;
  const whole =
    typeof coding?.key === 'string' &&
    settled(coding) &&
    contactOrNull(coding.contact) &&
    textOrNull(coding.note) &&
    all(coding.entry, (each) => texts(each, ['code', 'name']) && (each.side === 'debit' || each.side === 'credit') && isMoney(each.amount)) &&
    (coding.undo === null || (typeof coding.undo === 'object' && settled(coding.undo))) &&
    (coding.converted === undefined || (texts(coding.converted, ['name', 'date']) && isMoney(coding.converted.amount)));
  if (!whole) throw badAnswer();
  return coding!;
}

export async function recordCodingSupplyInfo(api: Api, line: string, key: string, heldOn: string): Promise<void> {
  const asked: CodingSupplyInfoRequest = { key, heldOn };
  await api.post(linePath(routes.codingSupplyInfo, line), asked);
}

export async function withdrawCodingSupplyInfo(api: Api, line: string, key: string): Promise<void> {
  const asked: CodingSupplyInfoWithdrawRequest = { key };
  await api.post(linePath(routes.codingSupplyInfoWithdraw, line), asked);
}

export async function checkCodingUndo(api: Api, line: string, key: string): Promise<Moved | undefined> {
  const body = (await api.post(`${linePath(routes.codingUndo, line)}?dryRun=true`, { key })) as { moved?: Moved } | undefined;
  if (!body || !isMoved(body.moved)) throw badAnswer();
  return body.moved;
}

export async function undoCoding(api: Api, line: string, key: string, bookOn?: string): Promise<void> {
  const body = (await api.post(`${linePath(routes.codingUndo, line)}${onDay(bookOn)}`, { key })) as Partial<CodingUndone> | undefined;
  if (!states.includes(body?.undo?.state)) throw badAnswer();
}

export async function waitingProposals(api: Api): Promise<WaitingProposal[]> {
  const body = (await api.get(`/${routes.proposals}`)) as Partial<WaitingProposals> | undefined;
  const whole = all(
    body?.proposals,
    (each) =>
      texts(each, ['id', 'plan', 'assistant', 'expires']) &&
      texts(each.line, ['id', 'account', 'date', 'description']) &&
      isMoney(each.line.amount) &&
      Number.isInteger(each.line.decimals) &&
      (each.coding === null || isPlan(each.coding)) &&
      (each.conversion === undefined || isProposedConversion(each.conversion)) &&
      all(each.problems, (problem) => texts(problem, ['code'])),
  );
  if (!whole) throw badAnswer();
  return body!.proposals!;
}

const proposalPath = (route: string, proposal: string) => `/${route.replace(':proposal', encodeURIComponent(proposal))}`;

export async function confirmProposal(api: Api, proposal: string, plan: string, bookOn?: string): Promise<void> {
  const body = (await api.post(`${proposalPath(routes.proposalConfirm, proposal)}${onDay(bookOn)}`, { plan })) as Partial<CodingSaved> | undefined;
  const state = body?.coding?.state;
  if (state !== 'pending' && state !== 'booked') throw badAnswer();
}

export async function rejectProposal(api: Api, proposal: string): Promise<void> {
  await api.post(proposalPath(routes.proposalReject, proposal), {});
}

const missingKinds: Record<WaitingTransfer['missing']['kind'], readonly string[]> = { uncoded: ['date'], coded: ['date'], not_taken_in: [], not_found: [] };

export async function waitingTransfers(api: Api): Promise<WaitingTransfer[]> {
  const body = (await api.get(`/${routes.waitingTransfers}`)) as Partial<WaitingTransfers> | undefined;
  const whole = all(
    body?.transfers,
    (each) =>
      texts(each, ['line', 'date']) &&
      isMoney(each.amount) &&
      [each.from, each.to, each.other].every((account) => texts(account, ['code', 'name'])) &&
      Object.hasOwn(missingKinds, String(each.missing?.kind)) &&
      texts(each.missing, missingKinds[each.missing.kind]) &&
      (each.missing.kind !== 'coded' || texts(each.missing.coded, ['code', 'name'])),
  );
  if (!whole) throw badAnswer();
  return body!.transfers!;
}
