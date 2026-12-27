import { status } from '@grpc/grpc-js';
import type { CodingSupplyInfoRequest, CodingSupplyInfoWithdrawRequest, TaxReturnItem, TaxAmendmentAsked, TaxLateChoice, TaxReturnAsked, TaxReturnDecision, TaxReturnFiling } from '../../../../libs/api/src/routes.ts';
import { isTenant as isUuid } from '../database/database.ts';
import { isDate } from '../dates.ts';
import { ApiError } from './errors.ts';

export type Params = Record<string, unknown>;

const longestYears = 10;
export const maxExportLines = 10_000;

export function text(value: unknown, optional = false): string {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || !value || value.length > 2000) throw new ApiError('bad_request');
  return value;
}

export function asDate(value: unknown): string {
  if (typeof value !== 'string' || !isDate(value)) throw new ApiError('bad_request', { details: [{ code: 'date' }] });
  return value;
}

export function asRange(query: Params): { from: string; to: string } {
  const from = asDate(query.from);
  const to = asDate(query.to);
  const years = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (to < from || years > longestYears || (years === longestYears && to.slice(4) >= from.slice(4))) throw new ApiError('bad_request', { details: [{ code: 'range' }] });
  return { from, to };
}

function fields(body: unknown, allowed: string[]): Params {
  if (body !== undefined && (typeof body !== 'object' || body === null || Array.isArray(body))) {
    throw new ApiError('bad_request');
  }
  const given = (body ?? {}) as Params;
  if (Object.keys(given).some((key) => !allowed.includes(key))) {
    throw new ApiError('bad_request', { details: [{ code: 'field' }] });
  }
  return given;
}

function asChoice(value: unknown): TaxLateChoice {
  const { periodEnd, include, reason } = fields(value, ['periodEnd', 'include', 'reason']);
  if (typeof include !== 'boolean') throw new ApiError('bad_request');
  return { periodEnd: asDate(periodEnd), include, ...(reason === undefined ? {} : { reason: text(reason) }) };
}

export function asHeldOn(body: unknown): string {
  return asDate(fields(body, ['heldOn']).heldOn);
}

export function asCodingSupplyInfo(body: unknown): CodingSupplyInfoRequest {
  const { key, heldOn } = fields(body, ['key', 'heldOn']);
  return { key: text(key), heldOn: asDate(heldOn) };
}

export function asCodingKey(body: unknown): CodingSupplyInfoWithdrawRequest {
  const { key } = fields(body, ['key']);
  return { key: text(key) };
}

export const wantingSupply = (item: TaxReturnItem): TaxReturnItem =>
  item.document?.kind === 'bill' || (!item.document && item.bankLineId) ? { ...item, supplyWanted: true } : item;

export function asReturnAsked(body: unknown): TaxReturnAsked {
  const { periodEnd, late } = fields(body, ['periodEnd', 'late']);
  if (late !== undefined && (!Array.isArray(late) || late.length > 100)) throw new ApiError('bad_request');
  const choices = late?.map(asChoice);
  if (choices && new Set(choices.map((choice) => choice.periodEnd)).size < choices.length) {
    throw new ApiError('bad_request');
  }
  return {
    ...(periodEnd === undefined ? {} : { periodEnd: asDate(periodEnd) }),
    ...(choices === undefined ? {} : { late: choices }),
  };
}

export function asReturnId(id: string): string {
  if (!isUuid(id)) throw new ApiError('not_found');
  return id;
}

function written(value: unknown, longest: number): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = text(value).trim();
  if (!trimmed || trimmed.length > longest) throw new ApiError('bad_request', { details: [{ code: 'length' }] });
  return trimmed;
}

export function asAmendment(body: unknown): TaxAmendmentAsked {
  const { dueIds, requestedOn, reference, note } = fields(body, ['dueIds', 'requestedOn', 'reference', 'note']);
  if (!Array.isArray(dueIds) || !dueIds.length || dueIds.length > 1000) throw new ApiError('bad_request');
  const ids = dueIds.map((id) => text(id));
  if (!ids.every(isUuid) || new Set(ids).size < ids.length) throw new ApiError('bad_request');
  return { dueIds: ids, requestedOn: asDate(requestedOn), reference: written(reference, 100), note: written(note, 500) };
}

export function asDecision(body: unknown): TaxReturnDecision {
  const { outcome, decidedOn, bookOn } = fields(body, ['outcome', 'decidedOn', 'bookOn']);
  if (outcome !== 'accepted' && outcome !== 'declined') throw new ApiError('bad_request');
  return { outcome, decidedOn: asDate(decidedOn), ...(bookOn === undefined ? {} : { bookOn: asDate(bookOn) }) };
}

export function asFiling(body: unknown): TaxReturnFiling {
  const { previewId, filedOn, reference, note, bookOn } = fields(body, ['previewId', 'filedOn', 'reference', 'note', 'bookOn']);
  const id = text(previewId);
  if (!isUuid(id)) throw new ApiError('bad_request');
  const late = bookOn === undefined ? {} : { bookOn: asDate(bookOn) };
  return { previewId: id, filedOn: asDate(filedOn), reference: written(reference, 100), note: written(note, 500), ...late };
}

export function ledgerFailure(error: unknown): unknown {
  const { code, metadata } = error as { code?: unknown; metadata?: { get: (name: string) => unknown[] } };
  if (typeof code !== 'number') return error;
  const refusal = metadata?.get('magntre-refusal')[0];
  if (refusal === 'PAGE_TOKEN_REFUSED') return new ApiError('bad_request', { details: [{ code: 'page_token' }], cause: error });
  const passing: number[] = [status.DEADLINE_EXCEEDED, status.UNAVAILABLE, status.ABORTED, status.RESOURCE_EXHAUSTED];
  return passing.includes(code) ? new ApiError('unavailable', { cause: error }) : error;
}

export async function everyPage<Page extends { lines: unknown[]; next: string | null }>(
  read: (page: string | undefined) => Promise<Page>,
): Promise<Page[]> {
  const pages: Page[] = [];
  let held = 0;
  let next: string | undefined;
  do {
    const page = await read(next);
    pages.push(page);
    held += page.lines.length;
    next = page.next ?? undefined;
    if (held > maxExportLines) throw new ApiError('too_large', { details: [{ code: 'too_many_lines' }] });
    if (next && !page.lines.length) throw new ApiError('unavailable');
  } while (next);
  return pages;
}
